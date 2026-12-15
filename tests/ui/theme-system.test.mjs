import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {resolve} from 'node:path';
import {
  THEME_AUTH_STORAGE_KEY,
  THEME_PALETTE,
  THEME_STORAGE_KEY,
  THEME_WORKSPACE_STORAGE_KEY,
  applyTheme,
  defaultThemeForScope,
  detectInitialThemeScope,
  nextTheme,
  normalizeTheme,
  readStoredTheme,
  themeStorageKeyForScope
} from '../../src/theme.ts';

test('Theme helpers define Acid Lime (#D4FF24), Electric Cobalt Blue (#1558C9), and Midnight Black (#030407)', () => {
  assert.equal(THEME_PALETTE.midnightBlack, '#030407');
  assert.equal(THEME_PALETTE.electricCobaltBlue, '#1558C9');
  assert.equal(THEME_PALETTE.acidLime, '#D4FF24');
  assert.equal(THEME_STORAGE_KEY, 'velmurugan-theme');
  assert.equal(THEME_AUTH_STORAGE_KEY, 'velmurugan-theme-auth');
  assert.equal(THEME_WORKSPACE_STORAGE_KEY, 'velmurugan-theme-workspace');

  assert.equal(defaultThemeForScope('auth'), 'dark');
  assert.equal(defaultThemeForScope('workspace'), 'light');
  assert.equal(themeStorageKeyForScope('auth'), THEME_AUTH_STORAGE_KEY);
  assert.equal(themeStorageKeyForScope('workspace'), THEME_WORKSPACE_STORAGE_KEY);

  assert.equal(normalizeTheme('light'), 'light');
  assert.equal(normalizeTheme('dark'), 'dark');
  assert.equal(normalizeTheme('unknown'), 'dark');
  assert.equal(normalizeTheme('unknown', 'light'), 'light');
  assert.equal(nextTheme('dark'), 'light');
  assert.equal(nextTheme('light'), 'dark');
  assert.equal(readStoredTheme('auth'), 'dark');
  assert.equal(readStoredTheme('workspace'), 'light');
  assert.equal(detectInitialThemeScope(), 'auth');
});

test('Scoped storage keeps Login defaulting to dark and Home/Workspace defaulting to light independently', () => {
  const store = new Map();
  const sess = new Map();
  const fakeWindow = {
    localStorage: {
      getItem: k => (store.has(k) ? store.get(k) : null),
      setItem: (k, v) => {
        store.set(k, v);
      },
      removeItem: k => {
        store.delete(k);
      }
    },
    sessionStorage: {
      getItem: k => (sess.has(k) ? sess.get(k) : null),
      setItem: (k, v) => {
        sess.set(k, v);
      },
      removeItem: k => {
        sess.delete(k);
      }
    },
    dispatchEvent: () => true
  };
  const prevWindow = globalThis.window;
  const prevCustomEvent = globalThis.CustomEvent;
  globalThis.window = fakeWindow;
  globalThis.CustomEvent = class {
    constructor(type, init) {
      this.type = type;
      this.detail = init?.detail;
    }
  };
  try {
    assert.equal(detectInitialThemeScope(), 'auth');
    assert.equal(readStoredTheme('auth'), 'dark');
    assert.equal(readStoredTheme('workspace'), 'light');

    // Auto-applying a default must not write to localStorage
    applyTheme(readStoredTheme('auth'), {scope: 'auth', persist: false});
    assert.equal(store.size, 0);

    // Explicit toggle on Login saves only auth preference; workspace stays light by default
    applyTheme('light', {scope: 'auth', persist: true});
    assert.equal(readStoredTheme('auth'), 'light');
    assert.equal(readStoredTheme('workspace'), 'light');

    // Active session initializes directly in workspace (light default)
    sess.set('velmurugan-auth', '{"access_token":"t"}');
    assert.equal(detectInitialThemeScope(), 'workspace');
    assert.equal(readStoredTheme(detectInitialThemeScope()), 'light');

    // Explicit toggle on Home saves only workspace preference
    applyTheme('dark', {scope: 'workspace', persist: true});
    assert.equal(readStoredTheme('workspace'), 'dark');
    assert.equal(readStoredTheme('auth'), 'light');
  } finally {
    globalThis.window = prevWindow;
    globalThis.CustomEvent = prevCustomEvent;
  }
});

test('CSS, main.tsx, Auth.tsx, and App.tsx wire Dark login default and Light home default without inline CSP scripts', () => {
  const indexHtml = readFileSync(resolve('index.html'), 'utf8');
  assert.doesNotMatch(indexHtml, /<script>[\s\S]*?<\/script>/i, 'Must not inject inline scripts that violate CSP');

  const mainCode = readFileSync(resolve('src/main.tsx'), 'utf8');
  assert.match(mainCode, /detectInitialThemeScope\(\)/, 'main.tsx must resolve initial auth vs workspace scope');
  assert.match(
    mainCode,
    /applyTheme\(readStoredTheme\(initialScope\),\s*\{scope:\s*initialScope,\s*persist:\s*false\}\)/,
    'main.tsx must apply scoped default without polluting explicit storage'
  );
  assert.match(mainCode, /@fontsource\/plus-jakarta-sans\/latin-700\.css/);
  assert.match(mainCode, /@fontsource\/plus-jakarta-sans\/latin-800\.css/);
  assert.doesNotMatch(mainCode, /instrument-serif/);
  assert.match(mainCode, /@fontsource\/jetbrains-mono\/latin-500\.css/);

  const authCode = readFileSync(resolve('src/Auth.tsx'), 'utf8');
  const appCode = readFileSync(resolve('src/App.tsx'), 'utf8');
  assert.match(authCode, /<ThemeToggle\s+compact\s+scope="auth"/, 'Login/VerifyEmail must mount ThemeToggle with auth scope');
  assert.match(appCode, /<ThemeToggle\s+compact\s+scope="workspace"/, 'Workspace topbar must mount ThemeToggle with workspace scope');
  assert.match(appCode, /applyTheme\(readStoredTheme\(themeScope\),\s*\{scope:\s*themeScope,\s*persist:\s*false\}\)/);

  const toggleCode = readFileSync(resolve('src/ThemeToggle.tsx'), 'utf8');
  assert.match(toggleCode, /Switch to light theme/);
  assert.match(toggleCode, /Switch to dark theme/);

  const cssCode = readFileSync(resolve('src/paty-theme.css'), 'utf8');
  assert.match(cssCode, /html\[data-theme="dark"\]/, 'paty-theme.css must style dark theme');
  assert.match(cssCode, /html\[data-theme="light"\]/, 'paty-theme.css must style light theme');
  assert.match(cssCode, /#d4ff24/i, 'paty-theme.css must include Acid Lime (#D4FF24)');
  assert.match(cssCode, /#1558c9/i, 'paty-theme.css must include Electric Cobalt Blue (#1558C9)');
  assert.match(cssCode, /#030407/i, 'paty-theme.css must include Midnight Black (#030407)');
  assert.match(cssCode, /Plus Jakarta Sans/);
  assert.doesNotMatch(cssCode, /Instrument Serif/);
  assert.match(cssCode, /\.login-story-hero em[\s\S]*?font-style:\s*normal/);
  assert.match(cssCode, /JetBrains Mono/);
  assert.match(cssCode, /tabular-nums/);
});
