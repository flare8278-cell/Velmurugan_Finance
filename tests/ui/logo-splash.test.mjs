import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {resolve, dirname} from 'node:path';
import {fileURLToPath} from 'node:url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const root = resolve(__dirname, '../..');

test('LogoSplash uses GPU-composited transform/opacity beats, matches ~4s duration, and honors reduced motion', () => {
  const splashCode = readFileSync(resolve(root, 'src/LogoSplash.tsx'), 'utf8');
  const splashCss = readFileSync(resolve(root, 'src/logo-splash.css'), 'utf8');
  const mainCode = readFileSync(resolve(root, 'src/main.tsx'), 'utf8');

  assert.match(splashCode, /#1558C9/, 'Left ribbon gradient must use Electric Cobalt #1558C9');
  assert.match(splashCode, /#D4FF24/, 'Right ribbon gradient must use Acid Lime #D4FF24');
  assert.match(splashCode, /Velmurugan Capital/, 'Splash must display upright Velmurugan Capital wordmark');
  assert.match(splashCode, /SPLASH_HOLD_MS = 4000/, 'Normal-motion splash must hold for ~4 seconds');
  assert.match(splashCode, /vc-splash-rule/, 'Splash must include expanding cobalt-to-lime accent rule');
  assert.match(splashCode, /phase === 'done'.*return null/, 'Splash must unmount cleanly after fading out');
  assert.match(splashCode, /prefers-reduced-motion:\s*reduce/, 'Splash must check reduced-motion preference');
  assert.doesNotMatch(splashCode, /sessionStorage|localStorage/, 'Splash must play on open and reload');

  assert.match(splashCss, /@keyframes vcStrokeTrace/, 'CSS must animate stroke-dashoffset trace of the V');
  assert.match(splashCss, /@keyframes vcRibbonLeftIn/, 'CSS must animate left ribbon with transform/opacity');
  assert.match(splashCss, /@keyframes vcRibbonRightIn/, 'CSS must animate right ribbon with transform/opacity');
  assert.match(splashCss, /@keyframes vcRibbonSheen/, 'CSS must animate light sheen sweep');
  assert.match(splashCss, /@keyframes vcRuleExpand/, 'CSS must animate accent rule expansion');
  assert.doesNotMatch(splashCss, /filter:\s*(blur|drop-shadow)/, 'Splash CSS must avoid expensive animated blur/drop-shadow filters');
  assert.doesNotMatch(splashCss, /clip-path:\s*inset/, 'Splash CSS must avoid per-frame clip-path paint animation');
  assert.doesNotMatch(splashCss, /@keyframes vcWordmarkRise[\s\S]*?letter-spacing/, 'Wordmark animation must not reflow letter-spacing');
  assert.match(splashCss, /prefers-reduced-motion:\s*reduce/, 'CSS must honor reduced motion preference');
  assert.match(splashCss, /font-style:\s*normal/, 'Wordmark must stay upright professional style');

  assert.match(mainCode, /import \{LogoSplash\} from '\.\/LogoSplash'/, 'main.tsx must import LogoSplash');
  assert.match(mainCode, /<LogoSplash \/>/, 'main.tsx must mount LogoSplash alongside App');
});
