import {useEffect, useState} from 'react';
import {MoonIcon, SunIcon} from './icons';
import {
  THEME_EVENT,
  THEME_STORAGE_KEY,
  applyTheme,
  nextTheme,
  normalizeTheme,
  readStoredTheme,
  type AppTheme
} from './theme';

export function ThemeToggle({
  compact = false,
  className = ''
}: {
  compact?: boolean;
  className?: string;
}) {
  const [theme, setTheme] = useState<AppTheme>(() => readStoredTheme());

  useEffect(() => {
    const syncFromDom = () => {
      const domTheme =
        typeof document !== 'undefined' ? document.documentElement.dataset.theme : undefined;
      setTheme(domTheme ? normalizeTheme(domTheme) : readStoredTheme());
    };
    const onThemeEvent = (e: Event) => {
      const detail = (e as CustomEvent<AppTheme>).detail;
      setTheme(detail ? normalizeTheme(detail) : readStoredTheme());
    };
    const onStorage = (e: StorageEvent) => {
      if (e.key === THEME_STORAGE_KEY) {
        const synced = applyTheme(normalizeTheme(e.newValue));
        setTheme(synced);
      }
    };
    syncFromDom();
    window.addEventListener(THEME_EVENT, onThemeEvent);
    window.addEventListener('storage', onStorage);
    return () => {
      window.removeEventListener(THEME_EVENT, onThemeEvent);
      window.removeEventListener('storage', onStorage);
    };
  }, []);

  const isDark = theme === 'dark';
  const targetTheme = nextTheme(theme);

  return (
    <button
      type="button"
      className={('theme-toggle-btn ' + (compact ? 'is-compact ' : '') + className).trim()}
      aria-label={isDark ? 'Switch to light theme' : 'Switch to dark theme'}
      aria-pressed={isDark}
      data-theme-mode={theme}
      title={isDark ? 'Switch to Light theme' : 'Switch to Dark theme'}
      onClick={() => {
        const applied = applyTheme(targetTheme);
        setTheme(applied);
      }}
    >
      {isDark ? <SunIcon size={15} /> : <MoonIcon size={15} />}
      <span>{compact ? (isDark ? 'Light' : 'Dark') : isDark ? 'Light theme' : 'Dark theme'}</span>
    </button>
  );
}
