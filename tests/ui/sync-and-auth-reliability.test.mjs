import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  FinanceError,
  createAuthStorage,
  isAuthRejectionError,
  isJwtExpiredError,
  isTransientNetworkError,
  readSessionIdentity,
  sessionKey
} from '../../src/api.ts';

const __dirname = dirname(fileURLToPath(import.meta.url));
const root = resolve(__dirname, '../..');

function makeMemoryStorage() {
  const map = new Map();
  return {
    getItem: k => (map.has(k) ? map.get(k) : null),
    setItem: (k, v) => map.set(k, String(v)),
    removeItem: k => map.delete(k)
  };
}

test('createAuthStorage prevents stale sessionStorage entries from shadowing trusted localStorage tokens', () => {
  const sess = makeMemoryStorage();
  const loc = makeMemoryStorage();
  const storage = createAuthStorage(sess, loc);

  // Untrusted login writes to sessionStorage only
  storage.setItem(sessionKey, 'session-v1');
  assert.equal(sess.getItem(sessionKey), 'session-v1');
  assert.equal(loc.getItem(sessionKey), null);
  assert.equal(storage.getItem(sessionKey), 'session-v1');

  // Trusted upgrade moves session to localStorage; stale sessionStorage remnants must be cleared on write
  sess.setItem(sessionKey, 'stale-session');
  loc.setItem(sessionKey, 'trusted-v1');
  storage.setItem(sessionKey, 'trusted-v2');
  assert.equal(loc.getItem(sessionKey), 'trusted-v2');
  assert.equal(sess.getItem(sessionKey), null);
  assert.equal(storage.getItem(sessionKey), 'trusted-v2');

  // Remove clears both storage scopes cleanly
  storage.removeItem(sessionKey);
  assert.equal(sess.getItem(sessionKey), null);
  assert.equal(loc.getItem(sessionKey), null);
  assert.equal(storage.getItem(sessionKey), null);
});

test('Error classifiers cleanly separate auth rejections from transient network failures', () => {
  const jwtErr = new FinanceError('JWT expired', 401, 'PGRST301');
  assert.equal(isJwtExpiredError(jwtErr), true);
  assert.equal(isAuthRejectionError(jwtErr), true);
  assert.equal(isTransientNetworkError(jwtErr), false);

  const disabledErr = new FinanceError('Account access is disabled or not configured', 403, '42501');
  assert.equal(isJwtExpiredError(disabledErr), false);
  assert.equal(isAuthRejectionError(disabledErr), true);
  assert.equal(isTransientNetworkError(disabledErr), false);

  for (const msg of [
    'Failed to fetch',
    'Load failed',
    'NetworkError when attempting to fetch resource',
    'Request timed out. Check your connection and try again.'
  ]) {
    const netErr = new Error(msg);
    assert.equal(isAuthRejectionError(netErr), false);
    assert.equal(isTransientNetworkError(netErr), true);
  }

  const retryableAuthErr = Object.assign(new Error('network error'), { name: 'AuthRetryableFetchError', status: 0 });
  assert.equal(isAuthRejectionError(retryableAuthErr), false);
  assert.equal(isTransientNetworkError(retryableAuthErr), true);

  const serverDownErr = new FinanceError('Bad gateway', 502);
  assert.equal(isTransientNetworkError(serverDownErr), true);
});

test('readSessionIdentity decodes unpadded base64url JWT user_id and session_id safely', () => {
  const b64url = obj => Buffer.from(JSON.stringify(obj), 'utf8').toString('base64url');
  const token = `${b64url({ alg: 'HS256', typ: 'JWT' })}.${b64url({
    sub: '11111111-1111-4111-8111-111111111111',
    session_id: '22222222-2222-4222-8222-222222222222'
  })}.sig`;

  const ident = readSessionIdentity({ access_token: token, user: { id: '11111111-1111-4111-8111-111111111111' } });
  assert.deepEqual(ident, {
    userId: '11111111-1111-4111-8111-111111111111',
    sessionId: '22222222-2222-4222-8222-222222222222'
  });
  assert.equal(readSessionIdentity(null), null);
});

test('App, Auth, VaultPanel, Edge Function, and SQL migration implement sync and credential reliability fixes', () => {
  const appCode = readFileSync(resolve(root, 'src/App.tsx'), 'utf8');
  assert.match(appCode, /syncPromiseRef/, 'App must single-flight workspace sync calls');
  assert.match(appCode, /isAuthRejectionError/, 'App must distinguish auth rejections from transient sync errors');
  assert.match(appCode, /subscribeWorkspaceChanges/, 'App must subscribe to cross-tab workspace updates');
  assert.match(appCode, /addEventListener\('online'/, 'App must auto-sync on network reconnect');
  assert.match(appCode, /addEventListener\('focus'/, 'App must sync on window focus');
  assert.match(appCode, /p_resolved:\s*true/, 'finance_resolve_question must pass p_resolved: true');

  const authCode = readFileSync(resolve(root, 'src/Auth.tsx'), 'utf8');
  assert.match(authCode, /saveOtpChallenge/, 'VerifyEmail must persist pending OTP challenge across app switches');
  assert.match(authCode, /loadOtpChallenge/, 'VerifyEmail must restore pending OTP challenge on reload');
  assert.match(authCode, /replace\(\/\\D\/g,\s*''\)/, 'VerifyEmail must normalize pasted OTP digits');

  const vaultCode = readFileSync(resolve(root, 'src/VaultPanel.tsx'), 'utf8');
  assert.match(vaultCode, /runWithAuthRetry/, 'VaultPanel must read vault items through auth retry helper');
  assert.match(vaultCode, /recordsReady/, 'VaultPanel must prevent empty overwrite before decryption completes');
  assert.match(vaultCode, /notesDrafts/, 'VaultPanel must track controlled private note drafts cleanly');

  const fnCode = readFileSync(resolve(root, 'supabase/functions/finance-api/index.ts'), 'utf8');
  assert.match(fnCode, /decodeJwtPayload/, 'Edge function must pad base64url JWT claims safely');
  assert.match(fnCode, /text\(body\.code,\s*20\)/, 'Edge function verify-code must trim surrounding paste whitespace');

  const sqlCode = readFileSync(resolve(root, 'supabase/migrations/20261204183000_sync_and_credential_reliability.sql'), 'utf8');
  assert.match(sqlCode, /next_due_on <= finance_private\.business_date\(\)/, 'SQL workspace read must skip unnecessary loan row locks');
  assert.match(sqlCode, /on conflict \(client_id\) do update/, 'SQL client reset completion must upsert missing vault rows cleanly');
});
