import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {resolve} from 'node:path';
import {
  THEME_PALETTE,
  THEME_STORAGE_KEY,
  nextTheme,
  normalizeTheme,
  readStoredTheme
} from '../../src/theme.ts';

test('Theme helpers define Acid Lime (#D4FF24), Electric Cobalt Blue (#1558C9), and Midnight Black (#030407)', () => {
  assert.equal(THEME_PALETTE.midnightBlack, '#030407');
  assert.equal(THEME_PALETTE.electricCobaltBlue, '#1558C9');
  assert.equal(THEME_PALETTE.acidLime, '#D4FF24');
  assert.equal(THEME_STORAGE_KEY, 'velmurugan-theme');

  assert.equal(normalizeTheme('light'), 'light');
  assert.equal(normalizeTheme('dark'), 'dark');
  assert.equal(normalizeTheme('unknown'), 'dark');
  assert.equal(nextTheme('dark'), 'light');
  assert.equal(nextTheme('light'), 'dark');
  assert.equal(readStoredTheme(), 'dark');
});

test('CSS, main.tsx, Auth.tsx, and App.tsx wire Dark & Light themes cleanly without inline CSP scripts', () => {
  const indexHtml = readFileSync(resolve('index.html'), 'utf8');
  assert.doesNotMatch(indexHtml, /<script>[\s\S]*?<\/script>/i, 'Must not inject inline scripts that violate CSP');

  const mainCode = readFileSync(resolve('src/main.tsx'), 'utf8');
  assert.match(mainCode, /applyTheme\(readStoredTheme\(\)\)/, 'main.tsx must apply stored theme synchronously on startup');
  assert.match(mainCode, /@fontsource\/plus-jakarta-sans\/latin-700\.css/);
  assert.match(mainCode, /@fontsource\/instrument-serif\/latin-400-italic\.css/);
  assert.match(mainCode, /@fontsource\/jetbrains-mono\/latin-500\.css/);

  const authCode = readFileSync(resolve('src/Auth.tsx'), 'utf8');
  const appCode = readFileSync(resolve('src/App.tsx'), 'utf8');
  assert.match(authCode, /<ThemeToggle/, 'Login/VerifyEmail must mount ThemeToggle');
  assert.match(appCode, /<ThemeToggle/, 'Workspace topbar must mount ThemeToggle');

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
  assert.match(cssCode, /Instrument Serif/);
  assert.match(cssCode, /JetBrains Mono/);
  assert.match(cssCode, /tabular-nums/);
});
