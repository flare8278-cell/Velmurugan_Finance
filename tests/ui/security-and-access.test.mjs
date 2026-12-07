import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const root = resolve(__dirname, '../..');

test('Auth login screen does not embed private owner email in public bundle', () => {
  const auth = readFileSync(resolve(root, 'src/Auth.tsx'), 'utf8');
  assert.doesNotMatch(auth, /imran5426117@gmail\.com/i);
  assert.match(auth, /defaultValue=""/);
});

test('Worker _headers file configures strict CSP, frame denial, HSTS, and uncached HTML', () => {
  const headers = readFileSync(resolve(root, 'public/_headers'), 'utf8');
  assert.match(headers, /X-Frame-Options:\s*DENY/);
  assert.match(headers, /X-Content-Type-Options:\s*nosniff/);
  assert.match(headers, /Referrer-Policy:\s*no-referrer/);
  assert.match(headers, /Content-Security-Policy:[\s\S]*frame-ancestors 'none'/);
  assert.match(headers, /Content-Security-Policy:[\s\S]*script-src 'self'/);
  assert.match(headers, /Cache-Control:\s*no-store, max-age=0, must-revalidate/);
});

test('Edge Function hardens IP extraction, UUID validation, verify-code rate limiting, and primary-only owner creation', () => {
  const fn = readFileSync(resolve(root, 'supabase/functions/finance-api/index.ts'), 'utf8');
  assert.match(fn, /cf-connecting-ip/);
  assert.match(fn, /x-real-ip/);
  assert.match(fn, /isUuid/);
  assert.match(fn, /limit\('verify-code:'\+i\.user\.id/);
  assert.match(fn, /i\.ctx\.is_primary/);
  assert.match(fn, /finance_service_audit_owner_created/);
  assert.match(fn, /X-Content-Type-Options/);
});

test('AdministratorPanel and App enforce primary-owner boundaries and global session revocation', () => {
  const adminPanel = readFileSync(resolve(root, 'src/AdministratorPanel.tsx'), 'utf8');
  const app = readFileSync(resolve(root, 'src/App.tsx'), 'utf8');
  const api = readFileSync(resolve(root, 'src/api.ts'), 'utf8');
  const docx = readFileSync(resolve(root, 'src/docxArchive.ts'), 'utf8');
  const fn = readFileSync(resolve(root, 'supabase/functions/finance-api/index.ts'), 'utf8');

  assert.match(adminPanel, /finance_list_financers/);
  assert.match(adminPanel, /finance_set_financer_active/);
  assert.match(adminPanel, /finance_revoke_other_sessions/);
  assert.match(adminPanel, /reset-owner-password/);
  assert.match(adminPanel, /!account\.is_primary\s*&&\s*!account\.is_self/);
  assert.match(fn, /action==='reset-owner-password'/);
  assert.match(fn, /finance_service_prepare_owner_password_reset/);
  assert.match(fn, /finance_service_finish_owner_password_reset/);
  assert.match(fn, /finance_service_abort_code/);
  assert.match(app, /profile\?\.is_primary\s*\?/);
  assert.match(api, /signOut\(\{scope:\s*'global'\}\)/);
  assert.match(docx, /\\u0000-\\u0008/);
});
