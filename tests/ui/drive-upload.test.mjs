import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  DEFAULT_GOOGLE_DRIVE_FOLDER_ID,
  DEFAULT_GOOGLE_DRIVE_FOLDER_URL,
  DRIVE_DOCUMENT_MAX_BYTES,
  DRIVE_PHOTO_MAX_BYTES,
  FinanceError,
  connectGoogleDrive,
  detectDocumentType,
  detectPhotoImageType,
  fetchGoogleDriveStatus,
  supabase,
  uploadProfileDocument,
  uploadProfilePhoto,
  validateProfileDocumentFile,
  validateProfilePhotoFile
} from '../../src/api.ts';

const __dirname = dirname(fileURLToPath(import.meta.url));
const root = resolve(__dirname, '../..');

test('detectPhotoImageType and validateProfilePhotoFile enforce JPEG/PNG magic bytes and 5 MB limit', async () => {
  const jpegBytes = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10]);
  const pngBytes = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10, 0, 0]);
  const webpBytes = new Uint8Array([0x52, 0x49, 0x46, 0x46, 0x00, 0x00]);

  assert.equal(detectPhotoImageType(jpegBytes), 'image/jpeg');
  assert.equal(detectPhotoImageType(pngBytes), 'image/png');
  assert.equal(detectPhotoImageType(webpBytes), null);
  assert.equal(detectPhotoImageType(new Uint8Array([])), null);

  assert.equal(
    await validateProfilePhotoFile(new Blob([jpegBytes], {type: 'image/jpeg'})),
    'image/jpeg'
  );
  assert.equal(
    await validateProfilePhotoFile(new Blob([pngBytes], {type: 'image/png'})),
    'image/png'
  );

  await assert.rejects(
    () => validateProfilePhotoFile(new Blob([], {type: 'image/jpeg'})),
    err => err instanceof FinanceError && err.status === 400
  );
  await assert.rejects(
    () => validateProfilePhotoFile(new Blob([webpBytes], {type: 'image/webp'})),
    err => err instanceof FinanceError && err.status === 415
  );

  const oversized = new Blob([jpegBytes, new Uint8Array(DRIVE_PHOTO_MAX_BYTES)], {
    type: 'image/jpeg'
  });
  await assert.rejects(
    () => validateProfilePhotoFile(oversized),
    err => err instanceof FinanceError && err.status === 413
  );
});

test('connectGoogleDrive, fetchGoogleDriveStatus, uploadProfilePhoto, and uploadProfileDocument send bearer Supabase session', async () => {
  const origGetSession = supabase.auth.getSession;
  const origFetch = globalThis.fetch;

  const calls = [];
  supabase.auth.getSession = async () => ({
    data: {
      session: {
        access_token: 'test-jwt-token',
        expires_at: Math.floor(Date.now() / 1000) + 3600
      }
    },
    error: null
  });

  try {
    globalThis.fetch = async (input, init = {}) => {
      calls.push({input, init});
      if (input === '/api/google-drive/status') {
        return new Response(
          JSON.stringify({
            configured: true,
            hasStoredToken: true,
            connected: true,
            folderId: DEFAULT_GOOGLE_DRIVE_FOLDER_ID,
            folderUrl: DEFAULT_GOOGLE_DRIVE_FOLDER_URL
          }),
          {status: 200, headers: {'Content-Type': 'application/json'}}
        );
      }
      if (input === '/api/google-drive/connect') {
        return new Response(
          JSON.stringify({url: 'https://accounts.google.com/o/oauth2/v2/auth?state=abc'}),
          {status: 200, headers: {'Content-Type': 'application/json'}}
        );
      }
      if (input === '/api/google-drive/photo') {
        const buf = new Uint8Array(await new Response(init.body).arrayBuffer());
        assert.equal(buf[0], 0xff);
        assert.equal(buf[1], 0xd8);
        assert.equal(buf[2], 0xff);
        return new Response(JSON.stringify({message: 'Photo uploaded.'}), {
          status: 200,
          headers: {'Content-Type': 'application/json'}
        });
      }
      return new Response(JSON.stringify({message: 'Unexpected path'}), {status: 404});
    };

    const statusRes = await fetchGoogleDriveStatus();
    assert.equal(statusRes?.connected, true);
    assert.equal(statusRes?.folderId, '1WmV0q_u4AwQ0rk1Qtp_vq6-PUaa72sy7');
    assert.equal(calls[0].init.method, 'GET');
    assert.equal(calls[0].init.headers.Authorization, 'Bearer test-jwt-token');

    const connectRes = await connectGoogleDrive();
    assert.equal(
      connectRes.url,
      'https://accounts.google.com/o/oauth2/v2/auth?state=abc'
    );
    assert.equal(calls[1].init.method, 'POST');
    assert.equal(calls[1].init.headers.Authorization, 'Bearer test-jwt-token');

    const jpegBlob = new Blob([new Uint8Array([0xff, 0xd8, 0xff, 0xdb])], {
      type: 'image/jpeg'
    });
    const uploadRes = await uploadProfilePhoto(jpegBlob);
    assert.equal(uploadRes.message, 'Photo uploaded.');
    assert.equal(uploadRes.mimeType, 'image/jpeg');
    assert.equal(calls[2].init.method, 'POST');
    assert.equal(calls[2].init.headers.Authorization, 'Bearer test-jwt-token');
    assert.equal(calls[2].init.headers['Content-Type'], 'image/jpeg');

    const pdfBytes = new Uint8Array([0x25, 0x50, 0x44, 0x46, 0x2d, 0x31, 0x2e, 0x34]);
    assert.equal(detectDocumentType(pdfBytes), 'application/pdf');
    assert.equal(
      await validateProfileDocumentFile(new Blob([pdfBytes], {type: 'application/pdf'})),
      'application/pdf'
    );
    await assert.rejects(
      () =>
        validateProfileDocumentFile(
          new Blob([pdfBytes, new Uint8Array(DRIVE_DOCUMENT_MAX_BYTES)], {
            type: 'application/pdf'
          })
        ),
      err => err instanceof FinanceError && err.status === 413
    );

    globalThis.fetch = async (input, init = {}) => {
      calls.push({input, init});
      if (input === '/api/google-drive/document') {
        return new Response(JSON.stringify({message: 'Document uploaded.'}), {
          status: 200,
          headers: {'Content-Type': 'application/json'}
        });
      }
      return new Response('<html>Bad Gateway</html>', {status: 502});
    };

    const docRes = await uploadProfileDocument(
      new Blob([pdfBytes], {type: 'application/pdf'}),
      'Aadhaar Card'
    );
    assert.equal(docRes.message, 'Document uploaded.');
    assert.equal(docRes.mimeType, 'application/pdf');
    assert.equal(calls[3].init.headers['X-Document-Name'], 'Aadhaar Card');
    assert.equal(calls[3].init.headers['Content-Type'], 'application/pdf');

    // Non-JSON 503/502 error response surfaces clean message without JSON parse crash
    globalThis.fetch = async () => new Response('<html>Bad Gateway</html>', {status: 502});
    await assert.rejects(
      () => connectGoogleDrive(),
      err => err instanceof FinanceError && err.status === 502
    );
  } finally {
    supabase.auth.getSession = origGetSession;
    globalThis.fetch = origFetch;
  }
});

test('App, DriveControls, worker/drive.js, wrangler.jsonc, and CSS persist permanent Drive setup across deploys', () => {
  assert.equal(DEFAULT_GOOGLE_DRIVE_FOLDER_ID, '1WmV0q_u4AwQ0rk1Qtp_vq6-PUaa72sy7');
  assert.equal(
    DEFAULT_GOOGLE_DRIVE_FOLDER_URL,
    'https://drive.google.com/drive/folders/1WmV0q_u4AwQ0rk1Qtp_vq6-PUaa72sy7'
  );

  const driveControls = readFileSync(resolve(root, 'src/DriveControls.tsx'), 'utf8');
  assert.match(driveControls, /connectGoogleDrive/);
  assert.match(driveControls, /fetchGoogleDriveStatus/);
  assert.match(driveControls, /uploadProfilePhoto/);
  assert.match(driveControls, /validateProfilePhotoFile/);
  assert.match(driveControls, /uploadProfileDocument/);
  assert.match(driveControls, /image\/jpeg,image\/png,\.jpg,\.jpeg,\.png/);
  assert.match(driveControls, /application\/pdf,image\/jpeg,image\/png,\.pdf,\.jpg,\.jpeg,\.png/);

  const appCode = readFileSync(resolve(root, 'src/App.tsx'), 'utf8');
  assert.match(appCode, /profile\?\.is_primary \? \(\s*<DriveControls connect connectedNotice=\{driveConnectedNotice\} \/>/);
  assert.match(appCode, /DEFAULT_GOOGLE_DRIVE_FOLDER_URL/);
  assert.match(appCode, /<strong>Profile Photo<\/strong>/);
  assert.match(appCode, /<strong>Documents<\/strong>/);
  assert.match(appCode, /<DriveControls mode="document" \/>/);
  assert.match(appCode, /new URLSearchParams\(window\.location\.search\)\.get\('drive'\)/);

  const workerCode = readFileSync(resolve(root, 'worker/drive.js'), 'utf8');
  assert.match(workerCode, /\/api\/google-drive\//);
  assert.match(workerCode, /1WmV0q_u4AwQ0rk1Qtp_vq6-PUaa72sy7/);
  assert.match(workerCode, /route === 'status' && request\.method === 'GET'/);
  assert.match(workerCode, /route === 'connect'/);
  assert.match(workerCode, /route === 'photo' && request\.method === 'GET'/);
  assert.match(workerCode, /ensureClientSubfolder/);
  assert.match(workerCode, /resolveClientFolderName/);
  assert.match(workerCode, /route !== 'photo' && route !== 'document'/);
  assert.match(workerCode, /Location: '\/\?drive=connected'/);

  assert.match(appCode, /fetchProfilePhotoUrl/);
  assert.match(appCode, /bp-avatar-ring[\s\S]*?profilePhotoUrl/);
  assert.match(appCode, /bp-photo-lightbox/);
  assert.match(appCode, /aria-label="View profile photo"/);

  const wranglerCode = readFileSync(resolve(root, 'wrangler.jsonc'), 'utf8');
  assert.match(wranglerCode, /"main":\s*"worker\/drive\.js"/);
  assert.match(wranglerCode, /d5fb38093693460db7d35ad0a891baae/);
  assert.match(wranglerCode, /1WmV0q_u4AwQ0rk1Qtp_vq6-PUaa72sy7/);
  assert.match(wranglerCode, /"run_worker_first":\s*\["\/api\/google-drive\/\*"\]/);

  const themeCss = readFileSync(resolve(root, 'src/paty-theme.css'), 'utf8');
  assert.match(themeCss, /\.drive-connector-title/);
  assert.match(themeCss, /\.drive-connector-input-row/);
  assert.match(themeCss, /\.drive-photo-preview/);
});
