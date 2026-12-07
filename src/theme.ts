export type AppTheme = 'dark' | 'light';
export type ThemeScope = 'auth' | 'workspace';

export const THEME_STORAGE_KEY = 'velmurugan-theme';
export const THEME_AUTH_STORAGE_KEY = 'velmurugan-theme-auth';
export const THEME_WORKSPACE_STORAGE_KEY = 'velmurugan-theme-workspace';
export const THEME_EVENT = 'velmurugan-theme-change';
const AUTH_SESSION_STORAGE_KEY = 'velmurugan-auth';

export const THEME_PALETTE = {
  midnightBlack: '#030407',
  electricCobaltBlue: '#1558C9',
  acidLime: '#D4FF24'
} as const;

export function defaultThemeForScope(scope: ThemeScope = 'auth'): AppTheme {
  return scope === 'workspace' ? 'light' : 'dark';
}

export function themeStorageKeyForScope(scope: ThemeScope = 'auth'): string {
  return scope === 'workspace' ? THEME_WORKSPACE_STORAGE_KEY : THEME_AUTH_STORAGE_KEY;
}

export function normalizeTheme(value: unknown, fallback: AppTheme = 'dark'): AppTheme {
  if (value === 'light' || value === 'dark') return value;
  return fallback;
}

export function detectInitialThemeScope(): ThemeScope {
  try {
    if (typeof window === 'undefined') return 'auth';
    if (
      window.sessionStorage.getItem(AUTH_SESSION_STORAGE_KEY) !== null ||
      window.localStorage.getItem(AUTH_SESSION_STORAGE_KEY) !== null
    ) {
      return 'workspace';
    }
  } catch {
    // Ignore storage read failures in restricted environments.
  }
  return 'auth';
}

export function readStoredTheme(scope: ThemeScope = 'auth'): AppTheme {
  const fallback = defaultThemeForScope(scope);
  try {
    if (typeof window === 'undefined') return fallback;
    const saved = window.localStorage.getItem(themeStorageKeyForScope(scope));
    if (saved === 'light' || saved === 'dark') return saved;
  } catch {
    // Ignore storage read failures in restricted environments.
  }
  return fallback;
}

export function applyTheme(
  theme: AppTheme,
  options?: {scope?: ThemeScope; persist?: boolean}
): AppTheme {
  const scope = options?.scope ?? 'auth';
  const persist = options?.persist ?? true;
  const next = normalizeTheme(theme, defaultThemeForScope(scope));
  if (typeof document !== 'undefined') {
    document.documentElement.dataset.theme = next;
    document.documentElement.style.colorScheme = next;
    let meta = document.querySelector('meta[name="theme-color"]');
    if (!meta && document.head) {
      meta = document.createElement('meta');
      meta.setAttribute('name', 'theme-color');
      document.head.appendChild(meta);
    }
    if (meta) {
      meta.setAttribute('content', next === 'dark' ? THEME_PALETTE.midnightBlack : '#f2f5fa');
    }
  }
  try {
    if (typeof window !== 'undefined') {
      if (persist) {
        window.localStorage.setItem(themeStorageKeyForScope(scope), next);
      }
      window.dispatchEvent(new CustomEvent(THEME_EVENT, {detail: {theme: next, scope}}));
    }
  } catch {
    // Ignore storage write failures cleanly.
  }
  return next;
}

export function nextTheme(current: AppTheme): AppTheme {
  return current === 'dark' ? 'light' : 'dark';
}
