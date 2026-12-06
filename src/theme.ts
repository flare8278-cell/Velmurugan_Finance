export type AppTheme = 'dark' | 'light';

export const THEME_STORAGE_KEY = 'velmurugan-theme';
export const THEME_EVENT = 'velmurugan-theme-change';

export const THEME_PALETTE = {
  midnightBlack: '#030407',
  electricCobaltBlue: '#1558C9',
  acidLime: '#D4FF24'
} as const;

export function normalizeTheme(value: unknown): AppTheme {
  return value === 'light' ? 'light' : 'dark';
}

export function readStoredTheme(): AppTheme {
  try {
    if (typeof window === 'undefined') return 'dark';
    const saved = window.localStorage.getItem(THEME_STORAGE_KEY);
    if (saved === 'light' || saved === 'dark') return saved;
  } catch {
    // Ignore storage read failures in restricted environments.
  }
  return 'dark';
}

export function applyTheme(theme: AppTheme): AppTheme {
  const next = normalizeTheme(theme);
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
      window.localStorage.setItem(THEME_STORAGE_KEY, next);
      window.dispatchEvent(new CustomEvent(THEME_EVENT, {detail: next}));
    }
  } catch {
    // Ignore storage write failures cleanly.
  }
  return next;
}

export function nextTheme(current: AppTheme): AppTheme {
  return current === 'dark' ? 'light' : 'dark';
}
