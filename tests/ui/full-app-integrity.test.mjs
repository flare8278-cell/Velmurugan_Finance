import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {resolve, dirname} from 'node:path';
import {fileURLToPath} from 'node:url';
import {buildReceiptHtml} from '../../src/borrowerLedger.ts';

const __dirname = dirname(fileURLToPath(import.meta.url));
const root = resolve(__dirname, '../..');

/**
 * Loads the real worker/drive.js module with JSON import inlined so Node tests
 * exercise actual Worker request handling without modifying source files or live data.
 */
async function loadDriveWorker() {
  const src = readFileSync(resolve(root, 'worker/drive.js'), 'utf8');
  const pubCfg = readFileSync(resolve(root, 'public-config.json'), 'utf8');
  const transformed = src.replace(
    /import\s+config\s+from\s+['"]\.\.\/public-config\.json['"];?/,
    `const config = ${pubCfg.trim()};`
  );
  const url =
    'data:text/javascript;base64,' + Buffer.from(transformed, 'utf8').toString('base64');
  return (await import(url)).default;
}

function makeMockKv(initial = {}) {
  const store = new Map(Object.entries(initial));
  return {
    store,
    async get(key, type) {
      const val = store.get(key);
      if (val === undefined) return null;
      return type === 'json' ? JSON.parse(val) : val;
    },
    async put(key, value) {
      store.set(key, String(value));
    },
    async delete(key) {
      store.delete(key);
    }
  };
}

function makeWorkerEnv(overrides = {}) {
  return {
    DRIVE_CONNECTION: makeMockKv(),
    GOOGLE_DRIVE_CLIENT_ID: '477815631882-test.apps.googleusercontent.com',
    GOOGLE_DRIVE_CLIENT_SECRET: 'test-only-not-real-secret',
    GOOGLE_DRIVE_FOLDER_ID: '1WmV0q_u4AwQ0rk1Qtp_vq6-PUaa72sy7',
    ASSETS: {
      async fetch() {
        return new Response('ASSET_OK', {status: 200});
      }
    },
    ...overrides
  };
}

test('worker/drive.js delegates non-Drive requests to ASSETS and enforces auth & validation without mutating live data', async () => {
  const worker = await loadDriveWorker();
  const origFetch = globalThis.fetch;

  const ownerProfile = {
    role: 'owner',
    is_primary: true,
    verified: true,
    session_live: true,
    active: true
  };
  const clientProfile = {
    role: 'client',
    is_primary: false,
    verified: true,
    session_live: true,
    active: true,
    client_active: true,
    client_id: '11111111-2222-3333-4444-555555555555'
  };

  try {
    // 1. Non-API paths pass through to ASSETS
    {
      const env = makeWorkerEnv();
      const res = await worker.fetch(new Request('https://example.workers.dev/'), env);
      assert.equal(res.status, 200);
      assert.equal(await res.text(), 'ASSET_OK');
    }

    // 2. Unauthenticated status/connect/photo fail closed with 403; GET /connect fails with 405
    globalThis.fetch = async () => new Response('unauthorized', {status: 401});
    {
      const env = makeWorkerEnv();
      const sRes = await worker.fetch(
        new Request('https://example.workers.dev/api/google-drive/status'),
        env
      );
      assert.equal(sRes.status, 403);

      const gcRes = await worker.fetch(
        new Request('https://example.workers.dev/api/google-drive/connect'),
        env
      );
      assert.equal(gcRes.status, 405);

      const pcRes = await worker.fetch(
        new Request('https://example.workers.dev/api/google-drive/connect', {method: 'POST'}),
        env
      );
      assert.equal(pcRes.status, 403);

      const gpRes = await worker.fetch(
        new Request('https://example.workers.dev/api/google-drive/photo'),
        env
      );
      assert.equal(gpRes.status, 403);
    }

    // 3. Status reports saved token & default folder accurately even when secret is missing
    globalThis.fetch = async input => {
      if (String(input).includes('finance_session_info')) {
        return Response.json(ownerProfile);
      }
      return new Response('unexpected', {status: 500});
    };
    {
      const kv = makeMockKv({'refresh-token': JSON.stringify({iv: [1], data: [2]})});
      const env = makeWorkerEnv({DRIVE_CONNECTION: kv, GOOGLE_DRIVE_CLIENT_SECRET: ''});
      const res = await worker.fetch(
        new Request('https://example.workers.dev/api/google-drive/status', {
          headers: {Authorization: 'Bearer mock-owner-jwt'}
        }),
        env
      );
      assert.equal(res.status, 200);
      const body = await res.json();
      assert.equal(body.configured, false);
      assert.equal(body.hasStoredToken, true);
      assert.equal(body.connected, false);
      assert.equal(body.folderId, '1WmV0q_u4AwQ0rk1Qtp_vq6-PUaa72sy7');
      assert.equal(
        body.folderUrl,
        'https://drive.google.com/drive/folders/1WmV0q_u4AwQ0rk1Qtp_vq6-PUaa72sy7'
      );
      assert.equal(JSON.stringify(body).includes('data'), false, 'Must never leak stored token');
    }

    // 4. Primary owner POST /connect returns Google OAuth URL + Secure HttpOnly state cookie
    {
      const env = makeWorkerEnv();
      const res = await worker.fetch(
        new Request('https://example.workers.dev/api/google-drive/connect', {
          method: 'POST',
          headers: {Authorization: 'Bearer mock-owner-jwt'}
        }),
        env
      );
      assert.equal(res.status, 200);
      const cookie = res.headers.get('Set-Cookie') || '';
      assert.match(cookie, /__Host-drive-state=/);
      assert.match(cookie, /HttpOnly/);
      assert.match(cookie, /Secure/);
      assert.match(cookie, /SameSite=Lax/);
      const body = await res.json();
      const authUrl = new URL(body.url);
      assert.equal(authUrl.origin, 'https://accounts.google.com');
      assert.equal(authUrl.searchParams.get('access_type'), 'offline');
      assert.equal(
        authUrl.searchParams.get('redirect_uri'),
        'https://velmurugan-finance.flare8278.workers.dev/api/google-drive/callback'
      );
      const state = authUrl.searchParams.get('state');
      assert.equal(await env.DRIVE_CONNECTION.get('state:' + state), '1');
    }

    // 5. Declined & expired callbacks clear state cookie safely
    {
      const env = makeWorkerEnv();
      await env.DRIVE_CONNECTION.put('state:abc', '1');
      const declined = await worker.fetch(
        new Request(
          'https://example.workers.dev/api/google-drive/callback?error=access_denied&state=abc',
          {headers: {Cookie: '__Host-drive-state=abc'}}
        ),
        env
      );
      assert.equal(declined.status, 303);
      assert.equal(declined.headers.get('Location'), '/?drive=declined');
      assert.match(declined.headers.get('Set-Cookie') || '', /Max-Age=0/);
      assert.equal(await env.DRIVE_CONNECTION.get('state:abc'), null);

      const expired = await worker.fetch(
        new Request('https://example.workers.dev/api/google-drive/callback?code=x&state=missing'),
        env
      );
      assert.equal(expired.status, 303);
      assert.equal(expired.headers.get('Location'), '/?drive=expired');
    }

    // 6. Client photo & document uploads enforce role, size (413), and magic bytes (415)
    globalThis.fetch = async input => {
      if (String(input).includes('finance_session_info')) {
        return Response.json(clientProfile);
      }
      return new Response('unexpected', {status: 500});
    };
    {
      const env = makeWorkerEnv();
      // Client cannot call /status or /connect
      const cStatus = await worker.fetch(
        new Request('https://example.workers.dev/api/google-drive/status', {
          headers: {Authorization: 'Bearer mock-client-jwt'}
        }),
        env
      );
      assert.equal(cStatus.status, 403);

      // Oversized photo rejected with 413
      const big = await worker.fetch(
        new Request('https://example.workers.dev/api/google-drive/photo', {
          method: 'POST',
          headers: {
            Authorization: 'Bearer mock-client-jwt',
            'Content-Length': String(6 * 1024 * 1024)
          },
          body: new Uint8Array([0xff, 0xd8, 0xff])
        }),
        env
      );
      assert.equal(big.status, 413);

      // Wrong magic bytes rejected with 415
      const badPhoto = await worker.fetch(
        new Request('https://example.workers.dev/api/google-drive/photo', {
          method: 'POST',
          headers: {Authorization: 'Bearer mock-client-jwt'},
          body: new Uint8Array([0x25, 0x50, 0x44, 0x46, 0x2d])
        }),
        env
      );
      assert.equal(badPhoto.status, 415);

      const badDoc = await worker.fetch(
        new Request('https://example.workers.dev/api/google-drive/document', {
          method: 'POST',
          headers: {Authorization: 'Bearer mock-client-jwt'},
          body: new Uint8Array([0x47, 0x49, 0x46, 0x38])
        }),
        env
      );
      assert.equal(badDoc.status, 415);
    }

    // 7. Co-financer (non-primary owner) cannot connect or inspect Drive status
    globalThis.fetch = async input => {
      if (String(input).includes('finance_session_info')) {
        return Response.json({...ownerProfile, is_primary: false});
      }
      return new Response('unexpected', {status: 500});
    };
    {
      const env = makeWorkerEnv();
      const coStat = await worker.fetch(
        new Request('https://example.workers.dev/api/google-drive/status', {
          headers: {Authorization: 'Bearer mock-co-jwt'}
        }),
        env
      );
      assert.equal(coStat.status, 403);
    }

    // 8. Document upload routes into Customer ID subfolder with mocked Drive API
    const driveCalls = [];
    globalThis.fetch = async (input, init = {}) => {
      const u = String(input);
      if (u.includes('finance_session_info')) return Response.json(clientProfile);
      if (u.includes('/rest/v1/finance_clients')) {
        return Response.json([{customer_code: '26VMC001'}]);
      }
      if (u.includes('oauth2.googleapis.com/token')) {
        return Response.json({access_token: 'mock-access', expires_in: 3600});
      }
      if (u.includes('drive/v3/files?q=')) {
        driveCalls.push({step: 'find-folder', url: decodeURIComponent(u)});
        return Response.json({files: []});
      }
      if (u.includes('drive/v3/files?fields=id') && init.method === 'POST') {
        driveCalls.push({step: 'create-folder', body: JSON.parse(init.body)});
        return Response.json({id: 'subfolder-id-26vmc001'});
      }
      if (u.includes('upload/drive/v3/files')) {
        const text = await new Response(init.body).text();
        driveCalls.push({step: 'upload', text});
        return Response.json({id: 'doc-id-1'});
      }
      return new Response('unexpected ' + u, {status: 500});
    };
    {
      const env = makeWorkerEnv();
      // Encrypt a mock refresh token under env's test secret using Worker's own AES-GCM format
      const mat = new TextEncoder().encode('drive-token-v1:' + env.GOOGLE_DRIVE_CLIENT_SECRET);
      const key = await crypto.subtle.importKey(
        'raw',
        await crypto.subtle.digest('SHA-256', mat),
        'AES-GCM',
        false,
        ['encrypt']
      );
      const iv = crypto.getRandomValues(new Uint8Array(12));
      const ct = await crypto.subtle.encrypt(
        {name: 'AES-GCM', iv},
        key,
        new TextEncoder().encode('mock-refresh-token')
      );
      await env.DRIVE_CONNECTION.put(
        'refresh-token',
        JSON.stringify({iv: [...iv], data: [...new Uint8Array(ct)]})
      );

      const pdfBytes = new Uint8Array([0x25, 0x50, 0x44, 0x46, 0x2d, 0x31, 0x2e, 0x34]);
      const up = await worker.fetch(
        new Request('https://example.workers.dev/api/google-drive/document', {
          method: 'POST',
          headers: {
            Authorization: 'Bearer mock-client-jwt',
            'X-Document-Name': 'PAN Card'
          },
          body: pdfBytes
        }),
        env
      );
      assert.equal(up.status, 200);
      assert.deepEqual(await up.json(), {message: 'Document uploaded.'});
      const created = driveCalls.find(c => c.step === 'create-folder');
      assert.equal(created.body.name, '26VMC001');
      assert.deepEqual(created.body.parents, ['1WmV0q_u4AwQ0rk1Qtp_vq6-PUaa72sy7']);
      const uploaded = driveCalls.find(c => c.step === 'upload');
      assert.match(uploaded.text, /"parents":\["subfolder-id-26vmc001"\]/);
      assert.match(uploaded.text, /pan-card-/);
    }
  } finally {
    globalThis.fetch = origFetch;
  }
});

test('LogoSplash uses pure-JS arc-length LUTs, first-frame rAF anchor, visibility handling, and deferred App mount', () => {
  const splash = readFileSync(resolve(root, 'src/LogoSplash.tsx'), 'utf8');
  const main = readFileSync(resolve(root, 'src/main.tsx'), 'utf8');
  const css = readFileSync(resolve(root, 'src/logo-splash.css'), 'utf8');

  assert.match(splash, /function buildPolyLut\(/);
  assert.match(splash, /function samplePathLut\(/);
  assert.doesNotMatch(splash, /getPointAtLength\(/, 'Must avoid DOM getPointAtLength calls');
  assert.doesNotMatch(splash, /getTotalLength\(/, 'Must compute path lengths purely in JS');
  assert.match(splash, /let startTime: number \| null = null;/);
  assert.match(splash, /visibilitychange/);
  assert.match(splash, /vc:splash-settled/);
  assert.doesNotMatch(splash, /prefers-reduced-motion/);
  assert.doesNotMatch(splash, /Skip intro/i);

  assert.match(main, /vc:splash-settled/);
  assert.match(main, /<LogoSplash \/>/);

  assert.match(css, /contain:\s*strict/);
  assert.doesNotMatch(css, /filter:\s*(blur|drop-shadow)/);
});

test('Shared folded ribbon V logo matches across BrandMark, favicon, splash, and HTML receipt with XSS safety', () => {
  const splash = readFileSync(resolve(root, 'src/LogoSplash.tsx'), 'utf8');
  const brand = readFileSync(resolve(root, 'src/BrandMark.tsx'), 'utf8');
  const favicon = readFileSync(resolve(root, 'public/favicon.svg'), 'utf8');

  const leftArm = 'M 117 43 H 137 L 160 95 L 167 104 H 152 C 147 104 143.5 101 141.5 96 L 117 43 Z';
  const foldCrease = 'M 149 78 L 160 95 L 166 104 H 155 C 151.5 101.5 149.5 97 148 91 L 149 78 Z';
  const rightArm = 'M 152 104 C 156 102.5 158.5 99.5 160.5 95 L 184 43 H 204 L 177.5 96 C 175 101.5 171 104 166 104 H 152 Z';

  for (const [label, text] of [
    ['LogoSplash.tsx', splash],
    ['BrandMark.tsx', brand],
    ['public/favicon.svg', favicon]
  ]) {
    assert.ok(text.includes(leftArm), `${label} must share exact left ribbon geometry`);
    assert.ok(text.includes(foldCrease), `${label} must share exact fold crease geometry`);
    assert.ok(text.includes(rightArm), `${label} must share exact right ribbon geometry`);
  }

  const receiptHtml = buildReceiptHtml(
    {
      id: 'rec-unit-test-1234',
      loan_id: 'loan-unit-test-1234',
      paid_on: '2026-12-27',
      amount: 5000,
      interest_paid: 1000,
      principal_paid: 4000,
      method: 'upi',
      reference: '<img src=x onerror=alert(1)>'
    },
    {id: 'loan-unit-test-1234', client_id: 'c1', terms_code: 'monthly_remaining_v1'},
    {name: '<script>alert(1)</script>', customer_code: '26VMC001'}
  );
  assert.ok(receiptHtml.includes('vcRecL') && receiptHtml.includes('vcRecR') && receiptHtml.includes('vcRecF'));
  assert.ok(receiptHtml.includes(leftArm));
  assert.ok(!receiptHtml.includes('<script>alert(1)</script>'));
  assert.ok(!receiptHtml.includes('<img src=x onerror=alert(1)>'));
  assert.ok(receiptHtml.includes('&lt;script&gt;alert(1)&lt;/script&gt;'));
  assert.ok(receiptHtml.includes('&lt;img src=x onerror=alert(1)&gt;'));
});

test('Request a loan banner card is styled cleanly and redundant sidebar cards are removed for both roles', () => {
  const app = readFileSync(resolve(root, 'src/App.tsx'), 'utf8');
  const css = readFileSync(resolve(root, 'src/paty-theme.css'), 'utf8');

  // Redundant sidebar cards removed on shared sidebar (client + financer)
  assert.doesNotMatch(app, /className="business-switch"/);
  assert.doesNotMatch(app, /className="sidebar-note"/);
  assert.doesNotMatch(app, /A little clarity, every day\./);
  assert.doesNotMatch(app, /Personal view/);
  assert.doesNotMatch(app, /Active ledger/);
  // Essential sidebar brand & bottom user card remain
  assert.match(app, /className="brand"/);
  assert.match(app, /className="sidebar-user"/);

  // Polished Request a loan banner bar
  assert.match(app, /className="bh-request-toggle"/);
  assert.match(app, /className="bh-request-toggle-icon"/);
  assert.match(app, /className="bh-request-toggle-cta"/);
  assert.match(app, /className="bh-request-body"/);
  assert.match(app, /Property Loan/);
  assert.match(app, /Gold Loan/);
  assert.match(app, /Personal Loan/);

  assert.doesNotMatch(css, /\.bh-request-toggle\s*\{[^}]*width:\s*fit-content/, 'Conflicting fit-content rule must be gone');
  assert.match(css, /\.bh-request-toggle::-webkit-details-marker\s*\{\s*display:\s*none;/);
  assert.match(css, /\.bh-request-section\[open\]\s+\.bh-request-chevron\s*\{\s*transform:\s*rotate\(90deg\);/);
  assert.match(css, /html\[data-theme="light"\]\s+\.bh-request-toggle-cta/);
});

test('wrangler.jsonc and CSP headers lock in permanent Drive routing and security', () => {
  const wrangler = JSON.parse(readFileSync(resolve(root, 'wrangler.jsonc'), 'utf8'));
  const headersFile = readFileSync(resolve(root, 'public/_headers'), 'utf8');

  assert.equal(wrangler.name, 'velmurugan-finance');
  assert.equal(wrangler.main, 'worker/drive.js');
  assert.equal(wrangler.kv_namespaces[0].binding, 'DRIVE_CONNECTION');
  assert.equal(wrangler.kv_namespaces[0].id, 'd5fb38093693460db7d35ad0a891baae');
  assert.equal(wrangler.vars.GOOGLE_DRIVE_FOLDER_ID, '1WmV0q_u4AwQ0rk1Qtp_vq6-PUaa72sy7');
  assert.deepEqual(wrangler.assets.run_worker_first, ['/api/google-drive/*']);
  assert.equal(wrangler.assets.not_found_handling, 'single-page-application');

  assert.match(headersFile, /script-src 'self'/);
  assert.match(headersFile, /frame-ancestors 'none'/);
  assert.match(headersFile, /object-src 'none'/);
});
