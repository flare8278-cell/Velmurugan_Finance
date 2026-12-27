import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {resolve, dirname} from 'node:path';
import {fileURLToPath} from 'node:url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const root = resolve(__dirname, '../..');

test('LogoSplash implements Minimalist Folded Ribbon V intro animation playing on every open', () => {
  const splashCode = readFileSync(resolve(root, 'src/LogoSplash.tsx'), 'utf8');
  const splashCss = readFileSync(resolve(root, 'src/logo-splash.css'), 'utf8');
  const mainCode = readFileSync(resolve(root, 'src/main.tsx'), 'utf8');

  assert.match(splashCode, /#1558C9/, 'Left ribbon gradient must use Electric Cobalt #1558C9');
  assert.match(splashCode, /#D4FF24/, 'Right ribbon gradient must use Acid Lime #D4FF24');
  assert.match(splashCode, /Velmurugan Capital/, 'Splash must display upright Velmurugan Capital wordmark');
  assert.match(splashCode, /SPLASH_HOLD_MS = 4000/, 'Splash must hold on stage for at least 4 seconds');
  assert.doesNotMatch(splashCode, /SPLASH_REDUCED_HOLD_MS/, 'Splash must not shrink below 4 seconds on reduced-motion devices');
  assert.match(splashCode, /vc-splash-rule/, 'Splash must include expanding cobalt-to-lime accent rule');
  assert.match(splashCode, /phase === 'done'.*return null/, 'Splash must unmount cleanly after fading out');
  assert.doesNotMatch(splashCode, /sessionStorage|localStorage/, 'Splash must play every time the app opens or reloads');

  assert.match(splashCss, /@keyframes vcStrokeTrace/, 'CSS must animate true stroke-dashoffset trace of the V');
  assert.match(splashCss, /@keyframes vcRibbonDrawDown/, 'CSS must animate left ribbon draw');
  assert.match(splashCss, /@keyframes vcRibbonDrawUp/, 'CSS must animate right ribbon draw');
  assert.match(splashCss, /@keyframes vcRibbonSheen/, 'CSS must animate light sheen sweep');
  assert.match(splashCss, /@keyframes vcRuleExpand/, 'CSS must animate accent rule expansion');
  assert.match(splashCss, /vc-layer-left/, 'Left ribbon must use HTML div layer clip-path for cross-browser draw');
  assert.match(splashCss, /vc-layer-right/, 'Right ribbon must use HTML div layer clip-path for cross-browser draw');
  assert.match(splashCss, /prefers-reduced-motion:\s*reduce/, 'CSS must respect reduced motion preference');
  assert.match(splashCss, /font-style:\s*normal/, 'Wordmark must stay upright professional style');

  assert.match(mainCode, /import \{LogoSplash\} from '\.\/LogoSplash'/, 'main.tsx must import LogoSplash');
  assert.match(mainCode, /<LogoSplash \/>/, 'main.tsx must mount LogoSplash alongside App');
});
