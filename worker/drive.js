import config from '../public-config.json';

const prefix = '/api/google-drive/';
const defaultFolderId = '1WmV0q_u4AwQ0rk1Qtp_vq6-PUaa72sy7';
const callback = 'https://velmurugan-finance.flare8278.workers.dev/api/google-drive/callback';
const headers = {
  'Cache-Control': 'no-store',
  'Referrer-Policy': 'no-referrer',
  'X-Content-Type-Options': 'nosniff',
  'X-Frame-Options': 'DENY'
};
const reply = (message, status = 200) => Response.json({message}, {status, headers});

function getFolderId(env) {
  const candidate = typeof env?.GOOGLE_DRIVE_FOLDER_ID === 'string' ? env.GOOGLE_DRIVE_FOLDER_ID.trim() : '';
  return /^[a-zA-Z0-9_-]{10,120}$/.test(candidate) ? candidate : defaultFolderId;
}

async function storageKey(env) {
  const material = new TextEncoder().encode('drive-token-v1:' + env.GOOGLE_DRIVE_CLIENT_SECRET);
  return crypto.subtle.importKey('raw', await crypto.subtle.digest('SHA-256', material), 'AES-GCM', false, ['encrypt', 'decrypt']);
}

async function encryptSecret(env, value) {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const data = await crypto.subtle.encrypt({name: 'AES-GCM', iv}, await storageKey(env), new TextEncoder().encode(value));
  return JSON.stringify({iv: [...iv], data: [...new Uint8Array(data)]});
}

async function decryptSecret(env, entry) {
  if (!entry) return null;
  const data = await crypto.subtle.decrypt({name: 'AES-GCM', iv: Uint8Array.from(entry.iv)}, await storageKey(env), Uint8Array.from(entry.data));
  return new TextDecoder().decode(data);
}

async function saveRefreshToken(env, value) {
  await env.DRIVE_CONNECTION.put('refresh-token', await encryptSecret(env, value));
  await env.DRIVE_CONNECTION.delete('access-token');
}

async function readRefreshToken(env) {
  return decryptSecret(env, await env.DRIVE_CONNECTION.get('refresh-token', 'json'));
}

async function getDriveAccessToken(env, forceRefresh = false) {
  if (!forceRefresh) {
    try {
      const cached = await env.DRIVE_CONNECTION.get('access-token', 'json');
      if (cached && cached.expiresAt > Date.now() + 30_000) {
        const decrypted = await decryptSecret(env, cached.secret);
        if (decrypted) return decrypted;
      }
    } catch {}
  }
  const refresh = await readRefreshToken(env);
  if (!refresh) return null;
  const access = await token(env, {grant_type: 'refresh_token', refresh_token: refresh});
  if (access?.access_token) {
    const ttlSeconds = Math.max(300, Math.min(3300, Number(access.expires_in || 3600) - 180));
    const encrypted = JSON.parse(await encryptSecret(env, access.access_token));
    await env.DRIVE_CONNECTION.put(
      'access-token',
      JSON.stringify({expiresAt: Date.now() + ttlSeconds * 1000, secret: encrypted}),
      {expirationTtl: ttlSeconds}
    );
  }
  return access?.access_token || null;
}

async function token(env, grant) {
  const response = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    body: new URLSearchParams({
      client_id: env.GOOGLE_DRIVE_CLIENT_ID,
      client_secret: env.GOOGLE_DRIVE_CLIENT_SECRET,
      ...grant
    })
  });
  if (!response.ok) throw new Error('Google authorization failed');
  return response.json();
}

async function session(request) {
  const authorization = request.headers.get('Authorization');
  if (!authorization?.startsWith('Bearer ')) return null;
  const response = await fetch(config.supabaseUrl + '/rest/v1/rpc/finance_session_info', {
    method: 'POST',
    headers: {authorization, apikey: config.supabasePublishableKey, 'Content-Type': 'application/json'},
    body: '{}'
  });
  return response.ok ? response.json() : null;
}

async function resolveClientFolderName(request, profile) {
  const authorization = request.headers.get('Authorization');
  if (authorization && profile?.client_id) {
    const res = await fetch(
      config.supabaseUrl + '/rest/v1/finance_clients?id=eq.' + encodeURIComponent(profile.client_id) + '&select=customer_code&limit=1',
      {headers: {authorization, apikey: config.supabasePublishableKey}}
    );
    if (res.ok) {
      const rows = await res.json();
      const code = Array.isArray(rows) ? rows[0]?.customer_code : null;
      if (typeof code === 'string' && /^[A-Z0-9-]{3,30}$/.test(code)) {
        return code;
      }
    }
  }
  return profile.client_id;
}

async function findDriveSubfolder(accessToken, parentId, folderName) {
  const q = `'${parentId}' in parents and mimeType = 'application/vnd.google-apps.folder' and name = '${folderName}' and trashed = false`;
  const res = await fetch(
    'https://www.googleapis.com/drive/v3/files?q=' + encodeURIComponent(q) + '&fields=files(id,name)&pageSize=1',
    {headers: {Authorization: 'Bearer ' + accessToken}}
  );
  if (!res.ok) return null;
  const data = await res.json();
  return data.files?.[0]?.id || null;
}

async function ensureClientSubfolder(accessToken, parentId, folderName) {
  const existing = await findDriveSubfolder(accessToken, parentId, folderName);
  if (existing) return existing;
  const create = await fetch('https://www.googleapis.com/drive/v3/files?fields=id', {
    method: 'POST',
    headers: {
      Authorization: 'Bearer ' + accessToken,
      'Content-Type': 'application/json'
    },
    body: JSON.stringify({
      name: folderName,
      mimeType: 'application/vnd.google-apps.folder',
      parents: [parentId]
    })
  });
  if (!create.ok) throw new Error('Could not create client folder.');
  const created = await create.json();
  return created.id;
}

async function findLatestProfilePhoto(accessToken, parentFolderId, clientFolderId, clientUuid) {
  if (clientFolderId) {
    const q = `'${clientFolderId}' in parents and trashed = false and (name = 'profile-photo.jpg' or name = 'profile-photo.png' or name = '${clientUuid}.jpg' or name = '${clientUuid}.png')`;
    const res = await fetch(
      'https://www.googleapis.com/drive/v3/files?q=' + encodeURIComponent(q) + '&orderBy=modifiedTime desc&fields=files(id,name,mimeType)&pageSize=1',
      {headers: {Authorization: 'Bearer ' + accessToken}}
    );
    if (res.ok) {
      const data = await res.json();
      if (data.files?.[0]) return data.files[0];
    }
  }
  const legacyQ = `'${parentFolderId}' in parents and trashed = false and (name = '${clientUuid}.jpg' or name = '${clientUuid}.png')`;
  const legacyRes = await fetch(
    'https://www.googleapis.com/drive/v3/files?q=' + encodeURIComponent(legacyQ) + '&orderBy=modifiedTime desc&fields=files(id,name,mimeType)&pageSize=1',
    {headers: {Authorization: 'Bearer ' + accessToken}}
  );
  if (!legacyRes.ok) return null;
  const legacyData = await legacyRes.json();
  return legacyData.files?.[0] || null;
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (!url.pathname.startsWith(prefix)) return env.ASSETS.fetch(request);

    const route = url.pathname.slice(prefix.length);
    const folder = getFolderId(env);
    const folderUrl = 'https://drive.google.com/drive/folders/' + folder;

    if (route === 'status' && request.method === 'GET') {
      try {
        const profile = await session(request);
        if (profile?.role !== 'owner' || !profile.is_primary || !profile.verified || !profile.session_live) {
          return reply('Verified primary administrator required.', 403);
        }
        const configured = Boolean(env.DRIVE_CONNECTION && env.GOOGLE_DRIVE_CLIENT_ID && env.GOOGLE_DRIVE_CLIENT_SECRET);
        let hasStoredToken = false;
        if (env.DRIVE_CONNECTION) {
          try {
            hasStoredToken = Boolean(await env.DRIVE_CONNECTION.get('refresh-token', 'json'));
          } catch {
            hasStoredToken = false;
          }
        }
        let connected = false;
        if (configured && hasStoredToken) {
          try {
            connected = Boolean(await getDriveAccessToken(env));
          } catch {
            connected = false;
          }
        }
        return Response.json(
          {
            configured,
            hasStoredToken,
            connected,
            folderId: folder,
            folderUrl
          },
          {headers}
        );
      } catch {
        return reply('Could not verify Drive connection status.', 502);
      }
    }

    if (!env.DRIVE_CONNECTION || !env.GOOGLE_DRIVE_CLIENT_ID || !env.GOOGLE_DRIVE_CLIENT_SECRET) {
      return reply('Drive uploads are awaiting administrator setup.', 503);
    }

    try {
      if (route === 'callback' && request.method === 'GET') {
        const oauthError = url.searchParams.get('error');
        const state = url.searchParams.get('state');
        const code = url.searchParams.get('code');
        const cookie = request.headers.get('Cookie')?.match(/(?:^|; )__Host-drive-state=([^;]+)/)?.[1];
        const clearStateCookie = '__Host-drive-state=; Path=/; Secure; HttpOnly; SameSite=Lax; Max-Age=0';
        if (oauthError) {
          if (state && state === cookie) await env.DRIVE_CONNECTION.delete('state:' + state);
          return new Response(null, {status: 303, headers: {...headers,
            Location: '/?drive=declined',
            'Set-Cookie': clearStateCookie
          }});
        }
        if (!code || !state || state !== cookie || !(await env.DRIVE_CONNECTION.get('state:' + state))) {
          return new Response(null, {status: 303, headers: {...headers,
            Location: '/?drive=expired',
            'Set-Cookie': clearStateCookie
          }});
        }
        await env.DRIVE_CONNECTION.delete('state:' + state);
        const grant = await token(env, {grant_type: 'authorization_code', code, redirect_uri: callback});
        const check = await fetch('https://www.googleapis.com/drive/v3/files/' + encodeURIComponent(folder) + '?fields=mimeType,capabilities(canAddChildren)', {
          headers: {Authorization: 'Bearer ' + grant.access_token}
        });
        const destination = check.ok ? await check.json() : null;
        if (!grant.refresh_token || destination?.mimeType !== 'application/vnd.google-apps.folder' || !destination.capabilities?.canAddChildren) {
          return new Response(null, {status: 303, headers: {...headers,
            Location: '/?drive=folder_error',
            'Set-Cookie': clearStateCookie
          }});
        }
        await saveRefreshToken(env, grant.refresh_token);
        return new Response(null, {status: 303, headers: {...headers,
          Location: '/?drive=connected',
          'Set-Cookie': clearStateCookie
        }});
      }
      if (route === 'photo' && request.method === 'GET') {
        const profile = await session(request);
        if (profile?.role !== 'client' || !profile.session_live || !profile.active || !profile.client_active || !/^[a-f0-9-]{36}$/i.test(profile.client_id)) {
          return reply('Active client session required.', 403);
        }
        const photoCacheKey = 'photo:' + profile.client_id;
        let [accessToken, cachedFile] = await Promise.all([
          getDriveAccessToken(env),
          env.DRIVE_CONNECTION.get(photoCacheKey, 'json')
        ]);
        if (!accessToken) return reply('No profile photo uploaded yet.', 404);

        const fetchMedia = (tok, fileId) =>
          fetch('https://www.googleapis.com/drive/v3/files/' + encodeURIComponent(fileId) + '?alt=media', {
            headers: {Authorization: 'Bearer ' + tok}
          });

        if (cachedFile?.id) {
          let media = await fetchMedia(accessToken, cachedFile.id);
          if (media.status === 401) {
            accessToken = await getDriveAccessToken(env, true);
            if (accessToken) media = await fetchMedia(accessToken, cachedFile.id);
          }
          if (media.ok) {
            return new Response(media.body, {
              status: 200,
              headers: {
                ...headers,
                'Cache-Control': 'private, max-age=300',
                'Content-Type': cachedFile.mimeType === 'image/png' ? 'image/png' : 'image/jpeg'
              }
            });
          }
          if (media.status === 404) {
            await env.DRIVE_CONNECTION.delete(photoCacheKey);
          }
        }

        const folderName = await resolveClientFolderName(request, profile);
        const clientFolderId = await findDriveSubfolder(accessToken, folder, folderName);
        const file = await findLatestProfilePhoto(accessToken, folder, clientFolderId, profile.client_id);
        if (!file?.id) return reply('No profile photo uploaded yet.', 404);
        await env.DRIVE_CONNECTION.put(
          photoCacheKey,
          JSON.stringify({id: file.id, mimeType: file.mimeType || 'image/jpeg'}),
          {expirationTtl: 86400}
        );
        const media = await fetchMedia(accessToken, file.id);
        if (!media.ok) return reply('Could not load profile photo.', 502);
        return new Response(media.body, {
          status: 200,
          headers: {
            ...headers,
            'Cache-Control': 'private, max-age=300',
            'Content-Type': file.mimeType === 'image/png' ? 'image/png' : 'image/jpeg'
          }
        });
      }
      if (request.method !== 'POST') return reply('Method not allowed.', 405);
      const profile = await session(request);
      if (route === 'connect') {
        if (profile?.role !== 'owner' || !profile.is_primary || !profile.verified || !profile.session_live) return reply('Verified primary administrator required.', 403);
        const state = crypto.randomUUID();
        await env.DRIVE_CONNECTION.put('state:' + state, '1', {expirationTtl: 600});
        const params = new URLSearchParams({
          client_id: env.GOOGLE_DRIVE_CLIENT_ID, redirect_uri: callback,
          response_type: 'code', access_type: 'offline', prompt: 'consent',
          scope: 'https://www.googleapis.com/auth/drive', state
        });
        return Response.json({url: 'https://accounts.google.com/o/oauth2/v2/auth?' + params}, {headers: {...headers,
          'Set-Cookie': '__Host-drive-state=' + state + '; Path=/; Secure; HttpOnly; SameSite=Lax; Max-Age=600'
        }});
      }
      if (route !== 'photo' && route !== 'document') return reply('Not found.', 404);
      if (profile?.role !== 'client' || !profile.session_live || !profile.active || !profile.client_active || !/^[a-f0-9-]{36}$/i.test(profile.client_id)) {
        return reply('Active client session required.', 403);
      }
      const isDoc = route === 'document';
      const maxBytes = isDoc ? 10 * 1024 * 1024 : 5 * 1024 * 1024;
      const limitLabel = isDoc ? 'Choose a document under 10 MB.' : 'Choose a photo under 5 MB.';
      const length = Number(request.headers.get('Content-Length'));
      if (length > maxBytes) return reply(limitLabel, 413);
      const bytes = new Uint8Array(await request.arrayBuffer());
      if (bytes.length > maxBytes) return reply(limitLabel, 413);
      const jpeg = bytes[0] === 255 && bytes[1] === 216 && bytes[2] === 255;
      const png = [137,80,78,71,13,10,26,10].every((value, index) => bytes[index] === value);
      const pdf = isDoc && bytes[0] === 0x25 && bytes[1] === 0x50 && bytes[2] === 0x44 && bytes[3] === 0x46 && bytes[4] === 0x2d;
      if (!jpeg && !png && !pdf) {
        return reply(isDoc ? 'Choose a PDF, JPEG, or PNG document.' : 'Choose a JPEG or PNG photo.', 415);
      }
      const accessToken = await getDriveAccessToken(env);
      if (!accessToken) return reply('The administrator has not connected Drive yet.', 503);
      const folderName = await resolveClientFolderName(request, profile);
      const clientFolderId = await ensureClientSubfolder(accessToken, folder, folderName);
      const mime = pdf ? 'application/pdf' : jpeg ? 'image/jpeg' : 'image/png';
      const ext = pdf ? '.pdf' : jpeg ? '.jpg' : '.png';
      const rawLabel = (request.headers.get('X-Document-Name') || '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 32);
      const fileName = isDoc
        ? `${rawLabel || 'document'}-${Date.now()}${ext}`
        : `profile-photo${ext}`;
      if (!isDoc) {
        const prev = await findLatestProfilePhoto(accessToken, folder, clientFolderId, profile.client_id);
        if (prev?.id) {
          await fetch('https://www.googleapis.com/drive/v3/files/' + encodeURIComponent(prev.id), {
            method: 'DELETE',
            headers: {Authorization: 'Bearer ' + accessToken}
          });
        }
      }
      const boundary = crypto.randomUUID();
      const metadata = {name: fileName, parents: [clientFolderId]};
      const body = new Blob([
        '--' + boundary + '\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n',
        JSON.stringify(metadata), '\r\n--' + boundary + '\r\nContent-Type: ' + mime + '\r\n\r\n',
        bytes, '\r\n--' + boundary + '--\r\n'
      ]);
      const upload = await fetch('https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart&fields=id', {
        method: 'POST', body, headers: {
          Authorization: 'Bearer ' + accessToken,
          'Content-Type': 'multipart/related; boundary=' + boundary
        }
      });
      if (!upload.ok) return reply(isDoc ? 'Drive could not save the document.' : 'Drive could not save the photo.', 502);
      if (!isDoc) {
        try {
          const uploaded = await upload.json();
          if (uploaded?.id) {
            await env.DRIVE_CONNECTION.put(
              'photo:' + profile.client_id,
              JSON.stringify({id: uploaded.id, mimeType: mime}),
              {expirationTtl: 86400}
            );
          }
        } catch {}
      }
      return reply(isDoc ? 'Document uploaded.' : 'Photo uploaded.');
    } catch {
      return reply('Drive request failed. Try again or contact the administrator.', 502);
    }
  }
};
