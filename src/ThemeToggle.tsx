import {useEffect, useState} from 'react';
import {MoonIcon, SunIcon} from './icons';
import {
  THEME_EVENT,
  applyTheme,
  defaultThemeForScope,
  nextTheme,
  normalizeTheme,
  readStoredTheme,
  themeStorageKeyForScope,
  type AppTheme,
  type ThemeScope
} from './theme';

export function ThemeToggle({
  compact = false,
  scope = 'auth',
  className = ''
}: {
  compact?: boolean;
  scope?: ThemeScope;
  className?: string;
}) {
  const [theme, setTheme] = useState<AppTheme>(() => readStoredTheme(scope));

  useEffect(() => {
    const fallback = defaultThemeForScope(scope);
    const storageKey = themeStorageKeyForScope(scope);
    const syncFromDom = () => {
      const domTheme =
        typeof document !== 'undefined' ? document.documentElement.dataset.theme : undefined;
      setTheme(domTheme ? normalizeTheme(domTheme, fallback) : readStoredTheme(scope));
    };
    const onThemeEvent = (e: Event) => {
      const detail = (e as CustomEvent<{theme?: AppTheme; scope?: ThemeScope} | AppTheme>).detail;
      if (detail && typeof detail === 'object') {
        if (detail.scope && detail.scope !== scope) return;
        setTheme(detail.theme ? normalizeTheme(detail.theme, fallback) : readStoredTheme(scope));
        return;
      }
      setTheme(detail ? normalizeTheme(detail, fallback) : readStoredTheme(scope));
    };
    const onStorage = (e: StorageEvent) => {
      if (e.key === storageKey) {
        const synced = applyTheme(normalizeTheme(e.newValue, fallback), {
          scope,
          persist: false
        });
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
  }, [scope]);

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
        const applied = applyTheme(targetTheme, {scope, persist: true});
        setTheme(applied);
      }}
    >
      {isDark ? <SunIcon size={15} /> : <MoonIcon size={15} />}
      <span>{compact ? (isDark ? 'Light' : 'Dark') : isDark ? 'Light theme' : 'Dark theme'}</span>
    </button>
  );
}
