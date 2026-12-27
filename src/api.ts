import {createClient} from '@supabase/supabase-js';
import type {Session} from '@supabase/supabase-js';
import publicConfig from '../public-config.json' with {type: 'json'};

export const projectUrl =
  import.meta.env?.VITE_SUPABASE_URL || publicConfig.supabaseUrl;
const key =
  import.meta.env?.VITE_SUPABASE_PUBLISHABLE_KEY || publicConfig.supabasePublishableKey;

export const configured = Boolean(key);

export const sessionKey = 'velmurugan-auth';
export const trustPreference = 'velmurugan-trust-device';
const otpChallengeStorageKey = 'velmurugan-otp-challenge';
const workspaceSyncChannelName = 'velmurugan-workspace-sync';

const PUBLIC_API_ACTIONS = new Set(['owner-login', 'client-login', 'bootstrap']);

type KeyValueStorage = {
  getItem: (name: string) => string | null;
  setItem: (name: string, value: string) => void;
  removeItem: (name: string) => void;
};

/**
 * Splits auth persistence cleanly between tab-scoped sessionStorage (default & client logins)
 * and cross-session localStorage ("Keep me signed in" trusted owner sessions) without letting
 * an older sessionStorage entry shadow a newer trusted localStorage session.
 */
export function createAuthStorage(
  sessStorage?: KeyValueStorage,
  locStorage?: KeyValueStorage
): KeyValueStorage | undefined {
  if (!sessStorage && !locStorage) return undefined;
  return {
    getItem: (name: string) => {
      if (name === sessionKey) {
        return sessStorage?.getItem(name) ?? locStorage?.getItem(name) ?? null;
      }
      return sessStorage?.getItem(name) ?? locStorage?.getItem(name) ?? null;
    },
    setItem: (name: string, value: string) => {
      if (name === sessionKey && locStorage && locStorage.getItem(name) !== null) {
        locStorage.setItem(name, value);
        sessStorage?.removeItem(name);
      } else if (sessStorage) {
        sessStorage.setItem(name, value);
        if (name === sessionKey) locStorage?.removeItem(name);
      } else {
        locStorage?.setItem(name, value);
      }
    },
    removeItem: (name: string) => {
      sessStorage?.removeItem(name);
      locStorage?.removeItem(name);
    }
  };
}

const browserStorage =
  typeof window === 'undefined'
    ? undefined
    : createAuthStorage(window.sessionStorage, window.localStorage);

export function getSessionStorageScope(): 'local' | 'session' | 'none' {
  if (typeof window === 'undefined') return 'none';
  if (window.localStorage.getItem(sessionKey) !== null) return 'local';
  if (window.sessionStorage.getItem(sessionKey) !== null) return 'session';
  return 'none';
}

export function hasStoredAuthSession(): boolean {
  return Boolean(browserStorage?.getItem(sessionKey));
}

export function wantsTrustedDevice() {
  if (typeof window === 'undefined') return false;
  return (
    window.sessionStorage.getItem(trustPreference) === '1' ||
    window.localStorage.getItem(sessionKey) !== null
  );
}

export function persistVerifiedSession() {
  if (typeof window === 'undefined') return;
  const session = window.sessionStorage.getItem(sessionKey);
  if (session) {
    window.localStorage.setItem(sessionKey, session);
    window.sessionStorage.removeItem(sessionKey);
  }
  window.sessionStorage.removeItem(trustPreference);
}

export type StoredOtpChallenge = {
  email: string;
  challengeId: string;
  cooldownUntil: number;
  expiresAt: number;
};

export function saveOtpChallenge(challenge: StoredOtpChallenge) {
  if (typeof window === 'undefined') return;
  try {
    window.sessionStorage.setItem(otpChallengeStorageKey, JSON.stringify(challenge));
  } catch {}
}

export function loadOtpChallenge(email: string): StoredOtpChallenge | null {
  if (typeof window === 'undefined' || !email) return null;
  try {
    const raw = window.sessionStorage.getItem(otpChallengeStorageKey);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<StoredOtpChallenge>;
    if (
      !parsed ||
      typeof parsed.email !== 'string' ||
      parsed.email.toLowerCase() !== email.toLowerCase() ||
      typeof parsed.challengeId !== 'string' ||
      !parsed.challengeId ||
      typeof parsed.expiresAt !== 'number' ||
      parsed.expiresAt <= Date.now()
    ) {
      window.sessionStorage.removeItem(otpChallengeStorageKey);
      return null;
    }
    return {
      email: parsed.email,
      challengeId: parsed.challengeId,
      cooldownUntil: typeof parsed.cooldownUntil === 'number' ? parsed.cooldownUntil : 0,
      expiresAt: parsed.expiresAt
    };
  } catch {
    return null;
  }
}

export function clearOtpChallenge() {
  if (typeof window === 'undefined') return;
  try {
    window.sessionStorage.removeItem(otpChallengeStorageKey);
  } catch {}
}

export class FinanceError extends Error {
  status: number;
  code: string;
  constructor(message: string, status = 0, code = '') {
    super(message);
    this.name = 'FinanceError';
    this.status = status;
    this.code = code;
  }
}

function extractErrorMeta(err: unknown): {name: string; message: string; status: number; code: string} {
  if (!err || typeof err !== 'object') {
    return {name: '', message: String(err || ''), status: 0, code: ''};
  }
  const obj = err as {
    name?: unknown;
    message?: unknown;
    status?: unknown;
    code?: unknown;
  };
  return {
    name: typeof obj.name === 'string' ? obj.name : '',
    message: typeof obj.message === 'string' ? obj.message : '',
    status: typeof obj.status === 'number' ? obj.status : Number(obj.status) || 0,
    code: typeof obj.code === 'string' ? obj.code : ''
  };
}

export function isJwtExpiredError(err: unknown): boolean {
  const {message, status, code} = extractErrorMeta(err);
  const lower = message.toLowerCase();
  return (
    status === 401 ||
    code === 'PGRST301' ||
    lower.includes('jwt expired') ||
    lower.includes('invalid jwt') ||
    lower.includes('bad_jwt') ||
    lower.includes('session expired')
  );
}

export function isAuthRejectionError(err: unknown): boolean {
  if (isJwtExpiredError(err)) return true;
  const {message, status, code} = extractErrorMeta(err);
  if (status === 403 || code === '42501') return true;
  const lower = message.toLowerCase();
  return (
    lower.includes('sign in required') ||
    lower.includes('account disabled') ||
    lower.includes('account access is disabled') ||
    lower.includes('client access disabled') ||
    lower.includes('owner email verification required') ||
    lower.includes('owner account required') ||
    lower.includes('verified owner') ||
    lower.includes('session_not_found') ||
    lower.includes('user_not_found') ||
    lower.includes('invalid refresh token') ||
    lower.includes('refresh token not found') ||
    lower.includes('auth session missing')
  );
}

export function isTransientNetworkError(err: unknown): boolean {
  if (isAuthRejectionError(err)) return false;
  const {name, message, status} = extractErrorMeta(err);
  if (name === 'AuthRetryableFetchError' || name === 'AbortError') return true;
  if (status === 408 || status === 500 || status === 502 || status === 503 || status === 504) {
    return true;
  }
  const lower = message.toLowerCase();
  return (
    lower.includes('failed to fetch') ||
    lower.includes('networkerror') ||
    lower.includes('network request failed') ||
    lower.includes('load failed') ||
    lower.includes('timed out') ||
    lower.includes('timeout') ||
    lower.includes('temporarily unavailable') ||
    lower.includes('offline') ||
    lower.includes('connection')
  );
}

export function readSessionIdentity(session: Session | null | undefined): {
  userId: string;
  sessionId: string;
} | null {
  if (!session?.access_token) return null;
  try {
    const part = session.access_token.split('.')[1];
    if (!part) return null;
    const base64 = part.replace(/-/g, '+').replace(/_/g, '/').padEnd(Math.ceil(part.length / 4) * 4, '=');
    const decoded = atob(base64);
    const claims = JSON.parse(decoded) as {sub?: unknown; session_id?: unknown};
    const userId = session.user?.id || (typeof claims.sub === 'string' ? claims.sub : '');
    const sessionId = typeof claims.session_id === 'string' ? claims.session_id : '';
    if (!userId) return null;
    return {userId, sessionId};
  } catch {
    return session.user?.id ? {userId: session.user.id, sessionId: ''} : null;
  }
}

export async function fetchWithTimeout(
  input: RequestInfo | URL,
  init: RequestInit = {},
  timeoutMs = 25000
): Promise<Response> {
  const controller = new AbortController();
  const upstream = init.signal;
  const onUpstreamAbort = () => controller.abort();
  if (upstream) {
    if (upstream.aborted) {
      controller.abort();
    } else {
      upstream.addEventListener('abort', onUpstreamAbort, {once: true});
    }
  }
  let timedOut = false;
  const timer = setTimeout(() => {
    timedOut = true;
    controller.abort();
  }, timeoutMs);
  try {
    return await fetch(input, {...init, signal: controller.signal});
  } catch (err) {
    if (timedOut) {
      throw new FinanceError('Request timed out. Check your connection and try again.', 408);
    }
    throw err;
  } finally {
    clearTimeout(timer);
    upstream?.removeEventListener('abort', onUpstreamAbort);
  }
}

export const supabase = createClient(projectUrl, key || 'not-configured', {
  auth: {
    persistSession: true,
    storage: browserStorage,
    autoRefreshToken: true,
    detectSessionInUrl: false,
    storageKey: sessionKey
  },
  global: {
    fetch: (input, init) => fetchWithTimeout(input, init, 25000)
  }
});

let inflightSessionRefresh: Promise<{session: Session | null; error: unknown}> | null = null;

/**
 * Ensures the active Supabase access token is fresh before invoking protected endpoints.
 * Coalesces concurrent refreshes and falls back cleanly on transient network errors.
 */
export async function ensureFreshSession(forceRefresh = false): Promise<{
  session: Session | null;
  error: unknown;
}> {
  if (!forceRefresh) {
    const {
      data: {session},
      error
    } = await supabase.auth.getSession();
    if (session?.access_token) {
      const expiresAtMs = (session.expires_at ?? 0) * 1000;
      if (!session.expires_at || expiresAtMs - Date.now() > 60_000) {
        return {session, error: null};
      }
    } else if (!hasStoredAuthSession()) {
      return {session: null, error};
    } else if (error && !isTransientNetworkError(error)) {
      return {session: null, error};
    }
  }

  if (inflightSessionRefresh) return inflightSessionRefresh;

  inflightSessionRefresh = (async () => {
    try {
      const {data, error} = await supabase.auth.refreshSession();
      if (data.session?.access_token) {
        return {session: data.session, error: null};
      }
      const {
        data: {session: fallback}
      } = await supabase.auth.getSession();
      return {session: fallback ?? null, error};
    } catch (error) {
      return {session: null, error};
    } finally {
      inflightSessionRefresh = null;
    }
  })();

  return inflightSessionRefresh;
}

const pause = (ms: number) => new Promise(resolve => setTimeout(resolve, ms));

async function runEdgeRequest(
  action: string,
  body: Record<string, unknown>,
  accessToken?: string
): Promise<{ok: boolean; status: number; data: Record<string, unknown>}> {
  const response = await fetchWithTimeout(
    projectUrl + '/functions/v1/finance-api',
    {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        apikey: key || '',
        ...(accessToken ? {Authorization: 'Bearer ' + accessToken} : {})
      },
      body: JSON.stringify({action, ...body})
    },
    35000
  );
  const raw = await response.text();
  let parsed: Record<string, unknown> = {};
  if (raw) {
    try {
      parsed = JSON.parse(raw) as Record<string, unknown>;
    } catch {
      parsed = {};
    }
  }
  return {ok: response.ok, status: response.status, data: parsed};
}

/**
 * Returns true only when a 401 response from the Edge Function represents an
 * expired or rejected session token rather than a bad verification/login secret.
 */
export function shouldRetryEdgeAuthError(
  action: string,
  status: number,
  errorMessage = ''
): boolean {
  if (status !== 401 || PUBLIC_API_ACTIONS.has(action)) return false;
  const lower = errorMessage.toLowerCase();
  if (
    lower.includes('code is incorrect') ||
    lower.includes('invalid login details')
  ) {
    return false;
  }
  if (action === 'verify-code') {
    return (
      lower.includes('session expired') ||
      lower.includes('invalid session') ||
      lower.includes('sign in required') ||
      lower.includes('jwt')
    );
  }
  return true;
}

export async function api(action: string, body: Record<string, unknown> = {}) {
  const isPublic = PUBLIC_API_ACTIONS.has(action);
  let token: string | undefined;

  if (!isPublic) {
    const {session, error} = await ensureFreshSession(false);
    if (!session?.access_token) {
      if (error && isTransientNetworkError(error)) {
        throw new FinanceError('Unable to reach server. Check your connection and try again.', 503);
      }
      throw new FinanceError('Session expired. Sign in again.', 401);
    }
    token = session.access_token;
  }

  let res = await runEdgeRequest(action, body, token);
  const firstErrorMsg = typeof res.data.error === 'string' ? res.data.error : '';
  if (shouldRetryEdgeAuthError(action, res.status, firstErrorMsg)) {
    const {session: refreshed} = await ensureFreshSession(true);
    if (refreshed?.access_token && refreshed.access_token !== token) {
      res = await runEdgeRequest(action, body, refreshed.access_token);
    }
  }

  if (!res.ok) {
    const message =
      typeof res.data.error === 'string' && res.data.error
        ? res.data.error
        : res.status >= 500
        ? 'The server could not complete this request. Please try again.'
        : 'The server could not complete this request.';
    throw new FinanceError(message, res.status);
  }
  return res.data;
}

export async function signIn(
  kind: 'owner' | 'client',
  identifier: string,
  password: string,
  trustDevice = false
) {
  const normalized = identifier.trim();
  const data = await api(
    kind + '-login',
    kind === 'owner' ? {email: normalized, password} : {customer_id: normalized, password}
  );
  clearOtpChallenge();
  browserStorage?.removeItem(sessionKey);
  if (typeof window !== 'undefined') {
    window.sessionStorage.removeItem(trustPreference);
    if (kind === 'owner' && trustDevice) window.sessionStorage.setItem(trustPreference, '1');
  }
  let result = await supabase.auth.setSession(
    data.session as {access_token: string; refresh_token: string}
  );
  if (result.error && isTransientNetworkError(result.error)) {
    await pause(300);
    result = await supabase.auth.setSession(
      data.session as {access_token: string; refresh_token: string}
    );
  }
  if (result.error) {
    if (typeof window !== 'undefined') {
      window.sessionStorage.removeItem(trustPreference);
    }
    throw new FinanceError(result.error.message, result.error.status ?? 0);
  }
  return result.data.session as Session;
}

/**
 * Runs an authenticated Supabase read/query operation, refreshing an expiring/rejected
 * JWT once and retrying once on transient network glitches for safe idempotent reads.
 */
export async function runWithAuthRetry<T>(
  operation: () => Promise<{data: T | null; error: {message: string; code?: string; status?: number} | null}>,
  idempotent = false
): Promise<T> {
  await ensureFreshSession(false);

  const attemptOnce = async () => {
    const {data, error} = await operation();
    if (error) {
      throw new FinanceError(error.message, error.status ?? 0, error.code ?? '');
    }
    return data as T;
  };

  try {
    return await attemptOnce();
  } catch (firstErr) {
    if (isJwtExpiredError(firstErr)) {
      const {session: refreshed} = await ensureFreshSession(true);
      if (refreshed?.access_token) {
        return await attemptOnce();
      }
    }
    if (
      idempotent &&
      isTransientNetworkError(firstErr) &&
      (typeof navigator === 'undefined' || navigator.onLine !== false)
    ) {
      await pause(350);
      return await attemptOnce();
    }
    throw firstErr;
  }
}

export async function rpc<T = unknown>(
  name: string,
  params: Record<string, unknown> = {}
): Promise<T> {
  return runWithAuthRetry<T>(async () => {
    const res = await supabase.rpc(name, params);
    return {
      data: res.data as T | null,
      error: res.error
        ? {message: res.error.message, code: res.error.code, status: res.status}
        : null
    };
  }, false);
}

export async function rpcRead<T = unknown>(
  name: string,
  params: Record<string, unknown> = {}
): Promise<T> {
  return runWithAuthRetry<T>(async () => {
    const res = await supabase.rpc(name, params);
    return {
      data: res.data as T | null,
      error: res.error
        ? {message: res.error.message, code: res.error.code, status: res.status}
        : null
    };
  }, true);
}

export const DEFAULT_GOOGLE_DRIVE_FOLDER_ID = '1WmV0q_u4AwQ0rk1Qtp_vq6-PUaa72sy7';
export const DEFAULT_GOOGLE_DRIVE_FOLDER_URL =
  'https://drive.google.com/drive/folders/1WmV0q_u4AwQ0rk1Qtp_vq6-PUaa72sy7';
export const DRIVE_PHOTO_MAX_BYTES = 5 * 1024 * 1024;
export const DRIVE_DOCUMENT_MAX_BYTES = 10 * 1024 * 1024;

export type GoogleDriveStatus = {
  configured: boolean;
  hasStoredToken: boolean;
  connected: boolean;
  folderId: string;
  folderUrl: string;
};

/**
 * Inspects leading file bytes to verify JPEG (FF D8 FF) or PNG (89 50 4E 47 0D 0A 1A 0A),
 * matching the server-side Worker validation in worker/drive.js.
 */
export function detectPhotoImageType(bytes: Uint8Array): 'image/jpeg' | 'image/png' | null {
  if (
    bytes.length >= 3 &&
    bytes[0] === 0xff &&
    bytes[1] === 0xd8 &&
    bytes[2] === 0xff
  ) {
    return 'image/jpeg';
  }
  const pngSig = [137, 80, 78, 71, 13, 10, 26, 10];
  if (bytes.length >= pngSig.length && pngSig.every((v, i) => bytes[i] === v)) {
    return 'image/png';
  }
  return null;
}

export async function validateProfilePhotoFile(
  file: Blob | null | undefined
): Promise<'image/jpeg' | 'image/png'> {
  if (!file || file.size <= 0) {
    throw new FinanceError('Choose a JPEG or PNG photo.', 400);
  }
  if (file.size > DRIVE_PHOTO_MAX_BYTES) {
    throw new FinanceError('Choose a photo under 5 MB.', 413);
  }
  const headerBuf = await file.slice(0, 12).arrayBuffer();
  const detected = detectPhotoImageType(new Uint8Array(headerBuf));
  if (!detected) {
    throw new FinanceError('Choose a JPEG or PNG photo.', 415);
  }
  return detected;
}

export function detectDocumentType(
  bytes: Uint8Array
): 'application/pdf' | 'image/jpeg' | 'image/png' | null {
  if (
    bytes.length >= 5 &&
    bytes[0] === 0x25 &&
    bytes[1] === 0x50 &&
    bytes[2] === 0x44 &&
    bytes[3] === 0x46 &&
    bytes[4] === 0x2d
  ) {
    return 'application/pdf';
  }
  return detectPhotoImageType(bytes);
}

export async function validateProfileDocumentFile(
  file: Blob | null | undefined
): Promise<'application/pdf' | 'image/jpeg' | 'image/png'> {
  if (!file || file.size <= 0) {
    throw new FinanceError('Choose a PDF, JPEG, or PNG document.', 400);
  }
  if (file.size > DRIVE_DOCUMENT_MAX_BYTES) {
    throw new FinanceError('Choose a document under 10 MB.', 413);
  }
  const headerBuf = await file.slice(0, 12).arrayBuffer();
  const detected = detectDocumentType(new Uint8Array(headerBuf));
  if (!detected) {
    throw new FinanceError('Choose a PDF, JPEG, or PNG document.', 415);
  }
  return detected;
}

export async function fetchGoogleDriveStatus(): Promise<GoogleDriveStatus | null> {
  const {session} = await ensureFreshSession(false);
  if (!session?.access_token) return null;
  const runOnce = async (token: string) => {
    const response = await fetchWithTimeout(
      '/api/google-drive/status',
      {
        method: 'GET',
        credentials: 'same-origin',
        headers: {Authorization: 'Bearer ' + token}
      },
      15000
    );
    const raw = await response.text();
    let parsed: Record<string, unknown> = {};
    if (raw) {
      try {
        parsed = JSON.parse(raw) as Record<string, unknown>;
      } catch {
        parsed = {};
      }
    }
    return {ok: response.ok, status: response.status, data: parsed};
  };
  let res = await runOnce(session.access_token);
  if (res.status === 401) {
    const {session: refreshed} = await ensureFreshSession(true);
    if (refreshed?.access_token && refreshed.access_token !== session.access_token) {
      res = await runOnce(refreshed.access_token);
    }
  }
  if (!res.ok) return null;
  return {
    configured: Boolean(res.data.configured),
    hasStoredToken: Boolean(res.data.hasStoredToken),
    connected: Boolean(res.data.connected),
    folderId:
      typeof res.data.folderId === 'string' && res.data.folderId
        ? res.data.folderId
        : DEFAULT_GOOGLE_DRIVE_FOLDER_ID,
    folderUrl:
      typeof res.data.folderUrl === 'string' && res.data.folderUrl
        ? res.data.folderUrl
        : DEFAULT_GOOGLE_DRIVE_FOLDER_URL
  };
}

async function postDriveEndpoint(
  path: '/api/google-drive/connect' | '/api/google-drive/photo' | '/api/google-drive/document',
  init: {
    body?: BodyInit;
    contentType?: string;
    extraHeaders?: Record<string, string>;
    timeoutMs?: number;
  } = {}
): Promise<Record<string, unknown>> {
  const {session, error} = await ensureFreshSession(false);
  if (!session?.access_token) {
    if (error && isTransientNetworkError(error)) {
      throw new FinanceError('Unable to reach server. Check your connection and try again.', 503);
    }
    throw new FinanceError('Sign in again to continue.', 401);
  }

  const runOnce = async (token: string) => {
    const headers: Record<string, string> = {
      Authorization: 'Bearer ' + token,
      ...(init.extraHeaders || {})
    };
    if (init.contentType) {
      headers['Content-Type'] = init.contentType;
    }
    const response = await fetchWithTimeout(
      path,
      {
        method: 'POST',
        credentials: 'same-origin',
        headers,
        body: init.body
      },
      init.timeoutMs ?? 30000
    );
    const raw = await response.text();
    let parsed: Record<string, unknown> = {};
    if (raw) {
      try {
        parsed = JSON.parse(raw) as Record<string, unknown>;
      } catch {
        parsed = {};
      }
    }
    return {ok: response.ok, status: response.status, data: parsed};
  };

  let token = session.access_token;
  let res = await runOnce(token);
  if (res.status === 401) {
    const {session: refreshed} = await ensureFreshSession(true);
    if (refreshed?.access_token && refreshed.access_token !== token) {
      res = await runOnce(refreshed.access_token);
    }
  }

  if (!res.ok) {
    const msg =
      typeof res.data.message === 'string' && res.data.message
        ? res.data.message
        : res.status >= 500
        ? 'Drive request failed. Try again or contact the administrator.'
        : 'Drive request could not be completed.';
    throw new FinanceError(msg, res.status);
  }
  return res.data;
}

export async function connectGoogleDrive(): Promise<{url: string}> {
  const data = await postDriveEndpoint('/api/google-drive/connect', {timeoutMs: 25000});
  const rawUrl = typeof data.url === 'string' ? data.url : '';
  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    throw new FinanceError('Invalid Google authorization URL.', 502);
  }
  if (parsed.origin !== 'https://accounts.google.com') {
    throw new FinanceError('Invalid Google authorization URL.', 502);
  }
  return {url: parsed.toString()};
}

export async function uploadProfilePhoto(
  file: Blob
): Promise<{message: string; mimeType: 'image/jpeg' | 'image/png'; size: number}> {
  const mimeType = await validateProfilePhotoFile(file);
  const data = await postDriveEndpoint('/api/google-drive/photo', {
    body: file,
    contentType: mimeType,
    timeoutMs: 45000
  });
  const message =
    typeof data.message === 'string' && data.message
      ? data.message
      : 'Photo uploaded.';
  return {message, mimeType, size: file.size};
}

export async function uploadProfileDocument(
  file: Blob,
  docLabel?: string
): Promise<{
  message: string;
  mimeType: 'application/pdf' | 'image/jpeg' | 'image/png';
  size: number;
}> {
  const mimeType = await validateProfileDocumentFile(file);
  const cleanLabel = (docLabel || '').trim().slice(0, 40);
  const data = await postDriveEndpoint('/api/google-drive/document', {
    body: file,
    contentType: mimeType,
    extraHeaders: cleanLabel ? {'X-Document-Name': cleanLabel} : undefined,
    timeoutMs: 60000
  });
  const message =
    typeof data.message === 'string' && data.message
      ? data.message
      : 'Document uploaded.';
  return {message, mimeType, size: file.size};
}

const PROFILE_PHOTO_CACHE = 'velmurugan-client-media-v1';

function photoCacheKey(clientId: string): string {
  return '/api/google-drive/photo?client=' + encodeURIComponent(clientId);
}

export async function readCachedProfilePhotoUrl(clientId: string): Promise<string | null> {
  if (typeof window === 'undefined' || !('caches' in window) || !clientId) return null;
  try {
    const cache = await window.caches.open(PROFILE_PHOTO_CACHE);
    const match = await cache.match(photoCacheKey(clientId));
    if (!match) return null;
    const blob = await match.blob();
    return blob.size ? URL.createObjectURL(blob) : null;
  } catch {
    return null;
  }
}

export async function writeCachedProfilePhoto(clientId: string, blob: Blob): Promise<void> {
  if (typeof window === 'undefined' || !('caches' in window) || !clientId || !blob.size) return;
  try {
    const cache = await window.caches.open(PROFILE_PHOTO_CACHE);
    await cache.put(
      photoCacheKey(clientId),
      new Response(blob, {
        headers: {'Content-Type': blob.type || 'image/jpeg'}
      })
    );
  } catch {}
}

export async function clearCachedProfilePhotos(): Promise<void> {
  if (typeof window === 'undefined' || !('caches' in window)) return;
  try {
    await window.caches.delete(PROFILE_PHOTO_CACHE);
  } catch {}
}

export async function fetchProfilePhotoUrl(clientId?: string): Promise<string | null> {
  const {session} = await ensureFreshSession(false);
  if (!session?.access_token) return null;
  const runOnce = (token: string) =>
    fetchWithTimeout(
      '/api/google-drive/photo',
      {
        method: 'GET',
        credentials: 'same-origin',
        headers: {Authorization: 'Bearer ' + token}
      },
      25000
    );
  let res = await runOnce(session.access_token);
  if (res.status === 401) {
    const {session: refreshed} = await ensureFreshSession(true);
    if (refreshed?.access_token && refreshed.access_token !== session.access_token) {
      res = await runOnce(refreshed.access_token);
    }
  }
  if (!res.ok) return null;
  const blob = await res.blob();
  if (!blob.size) return null;
  if (clientId) {
    void writeCachedProfilePhoto(clientId, blob);
  }
  return URL.createObjectURL(blob);
}

export function broadcastWorkspaceChange() {
  if (typeof window === 'undefined' || typeof BroadcastChannel === 'undefined') return;
  try {
    const ch = new BroadcastChannel(workspaceSyncChannelName);
    ch.postMessage({type: 'workspace-updated', at: Date.now()});
    ch.close();
  } catch {}
}

export function subscribeWorkspaceChanges(onChange: () => void): () => void {
  if (typeof window === 'undefined' || typeof BroadcastChannel === 'undefined') {
    return () => {};
  }
  let ch: BroadcastChannel | null = null;
  try {
    ch = new BroadcastChannel(workspaceSyncChannelName);
    ch.onmessage = () => onChange();
  } catch {
    return () => {};
  }
  return () => {
    try {
      ch?.close();
    } catch {}
  };
}

export async function logout() {
  clearOtpChallenge();
  if (typeof navigator === 'undefined' || navigator.onLine !== false) {
    try {
      await supabase.rpc('finance_lock_session');
    } catch {}
  }
  try {
    const {error} = await supabase.auth.signOut({scope: 'global'});
    if (error) {
      await supabase.auth.signOut({scope: 'local'});
    }
  } catch {
    try {
      await supabase.auth.signOut({scope: 'local'});
    } catch {}
  } finally {
    if (typeof window !== 'undefined') {
      browserStorage?.removeItem(sessionKey);
      window.sessionStorage.removeItem(trustPreference);
    }
  }
}

export const businessDate = () =>
  new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Kolkata',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit'
  }).format(new Date());

export const money = (value: number | string) =>
  new Intl.NumberFormat('en-IN', {
    style: 'currency',
    currency: 'INR',
    maximumFractionDigits: 2
  }).format(Number(value));

export const date = (value: string) => {
  if (!value) return '—';
  const parsed = new Date(value.length === 10 ? value + 'T12:00:00Z' : value);
  if (Number.isNaN(parsed.getTime())) return value;
  return parsed.toLocaleDateString('en-IN', {
    timeZone: 'Asia/Kolkata',
    day: 'numeric',
    month: 'short',
    year: 'numeric'
  });
};

export const dateTimeIst = (value: string) => {
  if (!value) return '—';
  const parsed = new Date(value);
  if (Number.isNaN(parsed.getTime())) return value;
  return parsed.toLocaleString('en-IN', {
    timeZone: 'Asia/Kolkata',
    dateStyle: 'medium',
    timeStyle: 'short'
  });
};

export const timeIst = (value: string) => {
  if (!value) return '—';
  const parsed = new Date(value);
  if (Number.isNaN(parsed.getTime())) return value;
  return parsed.toLocaleTimeString('en-IN', {
    timeZone: 'Asia/Kolkata',
    hour: '2-digit',
    minute: '2-digit'
  });
};
