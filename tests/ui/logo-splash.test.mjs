import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {resolve, dirname} from 'node:path';
import {fileURLToPath} from 'node:url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const root = resolve(__dirname, '../..');

test('LogoSplash recreates the 5s reference motion in pure responsive SVG/CSS/JS', () => {
  const splashCode = readFileSync(resolve(root, 'src/LogoSplash.tsx'), 'utf8');
  const splashCss = readFileSync(resolve(root, 'src/logo-splash.css'), 'utf8');
  const mainCode = readFileSync(resolve(root, 'src/main.tsx'), 'utf8');

  assert.match(splashCode, /viewBox="0 0 320 180"/, 'Splash must use normalized responsive 320x180 SVG viewBox');
  assert.match(splashCode, /SPLASH_HOLD_MS = 5000/, 'Splash must hold through the 5s reference duration');
  assert.match(splashCode, /TRACER_PATH_D/, 'Splash must define luminous tracer path');
  assert.match(splashCode, /LOWER_LOOP_PATH_D/, 'Splash must include contracting lower teal loop ribbon');
  assert.match(splashCode, /RIGHT_WHIP_PATH_D/, 'Splash must include curved right-tip whip');
  assert.match(splashCode, /Velmurugan Capital/, 'Splash must render upright real Velmurugan Capital wordmark');
  assert.match(splashCode, /vcRuleGrad/, 'Splash must include thin gradient rule below wordmark');
  assert.match(splashCode, /vcSheenSweepGrad/, 'Splash must include subtle highlight sweep across finished V');
  assert.doesNotMatch(splashCode, /prefers-reduced-motion/, 'Browser motion preference must not bypass the requested reveal');
  assert.match(splashCode, /<button[\s\S]*?Skip intro[\s\S]*?<\/button>/, 'Users can skip the intro with a native button');
  assert.match(splashCode, /phase === 'done'.*return null/, 'Splash must unmount cleanly after fading out');
  assert.doesNotMatch(splashCode, /<video|<audio|\.mp4|\.png|\.jpg/i, 'Splash must not embed video, audio, or frame images');
  assert.doesNotMatch(splashCode, /sessionStorage|localStorage/, 'Splash must play on open and reload');

  assert.match(splashCss, /#000408/, 'Background must be near-black matching the reference clip');
  assert.match(splashCss, /radial-gradient/, 'Fixed blue/green aura must use pure CSS radial gradients');
  assert.doesNotMatch(splashCss, /filter:\s*(blur|drop-shadow)/, 'Splash CSS must avoid expensive blur/drop-shadow filters');
  assert.match(splashCss, /font-style:\s*normal/, 'Wordmark must stay upright professional style');

  assert.match(mainCode, /import \{LogoSplash\} from '\.\/LogoSplash'/, 'main.tsx must import LogoSplash');
  assert.match(mainCode, /<LogoSplash \/>/, 'main.tsx must mount LogoSplash alongside App');
});
