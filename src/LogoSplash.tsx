import {useEffect, useRef, useState} from 'react';
import './logo-splash.css';

const SPLASH_HOLD_MS = 5000;
const SPLASH_FADE_MS = 550;
const SPLASH_REDUCED_HOLD_MS = 900;
const SPLASH_REDUCED_FADE_MS = 300;

/**
 * Exact normalized 320x180 path traced from the approved 5s reference clip
 * (omitting the lower-right generator badge):
 * - enters near (54, 0) at ~0.38s
 * - sweeps diagonally past (73, 31) [0.5s] and (127, 123) [0.75s]
 * - curls clockwise/loop around bottom (165, 162) -> (181, 139) -> (155, 122) -> (167, 143) [~0.88–1.15s]
 * - shoots up-right past (206, 87) [1.25s] to (228, 41) [1.38s]
 * - wraps over top-right lime tip (209, 30) [1.46s] -> (186, 50) [1.54s] into the right arm
 */
const TRACER_PATH_D =
  'M 54 0 L 128 125 C 145 153 162 162 175 160 C 187 158 189 140 179 128 C 169 116 150 120 148 134 C 146 147 162 150 176 131 C 192 108 212 75 226 46 C 231 35 225 27 212 28 C 199 29 187 43 176 62';

/**
 * Transient cyan/emerald horizontal teardrop looping ribbon (matching 1.25s–2.05s)
 * that contracts upward cleanly into the bottom V fold.
 */
const LOWER_LOOP_PATH_D =
  'M 148 104 C 138 117 137 134 146 143 C 155 152 172 147 177 134 C 181 124 173 116 162 119 C 150 122 146 136 154 144 C 162 151 174 146 181 133 L 194 104';

/**
 * Transient curved right-tip whip seen in the reference clip around 1.45s–2.25s
 * that straightens/tucks neatly into the top-right edge of the finished V.
 */
const RIGHT_WHIP_PATH_D =
  'M 164 102 L 197 46 C 204 34 218 28 224 35 C 229 41 224 54 213 69 L 192 98';

/** Final V geometry measured at t=2.5s (320x180 viewBox: x=117..204, y=43..104)
 * Clean rounded bottom fold with zero overhanging corners.
 */
const LEFT_ARM_D =
  'M 117 43 H 137 L 160 95 L 167 104 H 152 C 147 104 143.5 101 141.5 96 L 117 43 Z';
const FOLD_CREASE_D =
  'M 149 78 L 160 95 L 166 104 H 155 C 151.5 101.5 149.5 97 148 91 L 149 78 Z';
const RIGHT_ARM_D =
  'M 152 104 C 156 102.5 158.5 99.5 160.5 95 L 184 43 H 204 L 177.5 96 C 175 101.5 171 104 166 104 H 152 Z';
const FULL_V_CLIP_D = `${LEFT_ARM_D} ${RIGHT_ARM_D}`;

const clamp01 = (v: number) => (v < 0 ? 0 : v > 1 ? 1 : v);
const range = (t: number, start: number, end: number) => clamp01((t - start) / (end - start));
const easeOutCubic = (x: number) => 1 - Math.pow(1 - x, 3);
const easeInOutCubic = (x: number) =>
  x < 0.5 ? 4 * x * x * x : 1 - Math.pow(-2 * x + 2, 3) / 2;
const easeOutQuart = (x: number) => 1 - Math.pow(1 - x, 4);

export function LogoSplash() {
  const [phase, setPhase] = useState<'enter' | 'exit' | 'done'>('enter');

  const tracerBaseRef = useRef<SVGPathElement | null>(null);
  const tracerCoreRef = useRef<SVGPathElement | null>(null);
  const tracerHeadRef = useRef<SVGGElement | null>(null);
  const tracerHaloRef = useRef<SVGCircleElement | null>(null);
  const leftGroupRef = useRef<SVGGElement | null>(null);
  const leftClipRectRef = useRef<SVGRectElement | null>(null);
  const foldPathRef = useRef<SVGPathElement | null>(null);
  const loopGroupRef = useRef<SVGGElement | null>(null);
  const loopPathRef = useRef<SVGPathElement | null>(null);
  const rightGroupRef = useRef<SVGGElement | null>(null);
  const rightClipRectRef = useRef<SVGRectElement | null>(null);
  const whipGroupRef = useRef<SVGGElement | null>(null);
  const whipPathRef = useRef<SVGPathElement | null>(null);
  const wordmarkRef = useRef<SVGTextElement | null>(null);
  const ruleRef = useRef<SVGRectElement | null>(null);
  const sheenRectRef = useRef<SVGRectElement | null>(null);

  useEffect(() => {
    const prefersReduced =
      typeof window !== 'undefined' &&
      typeof window.matchMedia === 'function' &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches;

    const applyFinalStaticState = () => {
      tracerBaseRef.current?.setAttribute('opacity', '0');
      tracerCoreRef.current?.setAttribute('opacity', '0');
      tracerHeadRef.current?.setAttribute('opacity', '0');
      loopGroupRef.current?.setAttribute('opacity', '0');
      whipGroupRef.current?.setAttribute('opacity', '0');

      leftGroupRef.current?.setAttribute('opacity', '1');
      leftGroupRef.current?.setAttribute('transform', 'translate(0 0)');
      leftClipRectRef.current?.setAttribute('y', '38');
      leftClipRectRef.current?.setAttribute('height', '72');

      foldPathRef.current?.setAttribute('opacity', '0.42');

      rightGroupRef.current?.setAttribute('opacity', '1');
      rightGroupRef.current?.setAttribute('transform', 'translate(0 0)');
      rightClipRectRef.current?.setAttribute('y', '38');
      rightClipRectRef.current?.setAttribute('height', '72');

      if (wordmarkRef.current) {
        wordmarkRef.current.setAttribute('opacity', '1');
        wordmarkRef.current.setAttribute('transform', 'translate(0 0)');
      }
      if (ruleRef.current) {
        ruleRef.current.setAttribute('opacity', '1');
        ruleRef.current.setAttribute('x', '123');
        ruleRef.current.setAttribute('width', '74');
      }
      sheenRectRef.current?.setAttribute('opacity', '0');
    };

    if (prefersReduced) {
      applyFinalStaticState();
      const exitTimer = window.setTimeout(() => setPhase('exit'), SPLASH_REDUCED_HOLD_MS);
      const doneTimer = window.setTimeout(
        () => setPhase('done'),
        SPLASH_REDUCED_HOLD_MS + SPLASH_REDUCED_FADE_MS
      );
      return () => {
        window.clearTimeout(exitTimer);
        window.clearTimeout(doneTimer);
      };
    }

    const tracerPath = tracerBaseRef.current;
    const tracerCore = tracerCoreRef.current;
    const loopPath = loopPathRef.current;
    const whipPath = whipPathRef.current;
    const totalLen = tracerPath ? tracerPath.getTotalLength() : 0;
    const loopLen = loopPath ? loopPath.getTotalLength() : 0;
    const whipLen = whipPath ? whipPath.getTotalLength() : 0;

    if (tracerPath && totalLen > 0) {
      tracerPath.style.strokeDasharray = `${totalLen * 0.28} ${totalLen * 2}`;
    }
    if (tracerCore && totalLen > 0) {
      tracerCore.style.strokeDasharray = `${totalLen * 0.16} ${totalLen * 2}`;
    }
    if (loopPath && loopLen > 0) {
      loopPath.style.strokeDasharray = `${loopLen} ${loopLen * 2}`;
    }
    if (whipPath && whipLen > 0) {
      whipPath.style.strokeDasharray = `${whipLen} ${whipLen * 2}`;
    }

    const startTime = performance.now();
    let rafId = 0;
    let exited = false;
    let finished = false;

    const renderAt = (sec: number) => {
      // 1) Luminous tracer streak matched to exact reference timestamps:
      //    0.36s enters (54,0) -> 0.50s (73,31) -> 0.75s (127,123) -> 1.00s bottom curl
      //    -> 1.25s shoots up-right -> 1.50s wraps right lime tip -> fades by 1.92s
      if (tracerPath && tracerCore && totalLen > 0) {
        const anchors: ReadonlyArray<[number, number]> = [
          [0.36, 0.0],
          [0.5, 0.09],
          [0.75, 0.3],
          [1.0, 0.52],
          [1.25, 0.73],
          [1.5, 0.9],
          [1.72, 1.0],
          [1.92, 1.0]
        ];
        let headU = 0;
        if (sec <= anchors[0][0]) {
          headU = 0;
        } else if (sec >= anchors[anchors.length - 1][0]) {
          headU = 1;
        } else {
          for (let i = 0; i < anchors.length - 1; i++) {
            const [t0, u0] = anchors[i];
            const [t1, u1] = anchors[i + 1];
            if (sec >= t0 && sec <= t1) {
              headU = u0 + ((sec - t0) / (t1 - t0)) * (u1 - u0);
              break;
            }
          }
        }
        const headDist = headU * totalLen;
        const traceVis =
          sec < 0.36
            ? 0
            : sec < 1.56
              ? 1
              : 1 - easeOutCubic(range(sec, 1.56, 1.92));

        // Sleek long electric comet tail early, tapering cleanly after the curl
        const trailFactor =
          sec < 1.05
            ? 0.44
            : 0.44 - 0.24 * easeInOutCubic(range(sec, 1.05, 1.88));
        const coreFactor = trailFactor * 0.58;
        const dashTrail = Math.max(8, totalLen * trailFactor);
        const dashCore = Math.max(4, totalLen * coreFactor);

        tracerPath.style.strokeDasharray = `${dashTrail} ${totalLen * 2}`;
        tracerPath.style.strokeDashoffset = `${dashTrail - headDist}`;
        tracerPath.setAttribute('opacity', (traceVis * 0.72).toFixed(3));

        tracerCore.style.strokeDasharray = `${dashCore} ${totalLen * 2}`;
        tracerCore.style.strokeDashoffset = `${dashCore - headDist}`;
        tracerCore.setAttribute('opacity', traceVis.toFixed(3));

        if (tracerHeadRef.current) {
          if (traceVis > 0.02) {
            const pt = tracerPath.getPointAtLength(Math.min(totalLen, Math.max(0, headDist)));
            tracerHeadRef.current.setAttribute(
              'transform',
              `translate(${pt.x.toFixed(2)} ${pt.y.toFixed(2)})`
            );
            tracerHeadRef.current.setAttribute('opacity', traceVis.toFixed(3));
            if (tracerHaloRef.current) {
              const haloScale = 0.9 + 0.2 * Math.sin(sec * 16);
              tracerHaloRef.current.setAttribute('r', (6.2 * haloScale).toFixed(2));
            }
          } else {
            tracerHeadRef.current.setAttribute('opacity', '0');
          }
        }
      }

      // 2) Left cobalt-to-teal ribbon: starts floating near y=30 at ~1.12s, unrolls down to fold by 1.62s, settles to y=43 by 2.28s
      if (leftGroupRef.current && leftClipRectRef.current) {
        const lDraw = easeOutCubic(range(sec, 1.12, 1.62));
        const lSettle = easeInOutCubic(range(sec, 1.25, 2.28));
        const lOpacity = sec < 1.12 ? 0 : clamp01(range(sec, 1.12, 1.24));
        const offsetY = (1 - lSettle) * -12;
        const offsetX = (1 - lSettle) * -6;
        const clipHeight = 72 * lDraw;

        leftGroupRef.current.setAttribute('opacity', lOpacity.toFixed(3));
        leftGroupRef.current.setAttribute(
          'transform',
          `translate(${offsetX.toFixed(2)} ${offsetY.toFixed(2)})`
        );
        leftClipRectRef.current.setAttribute('y', '38');
        leftClipRectRef.current.setAttribute('height', clipHeight.toFixed(2));
      }

      // 3) Transient teal/emerald lower ribbon loop: emerges 1.18s..1.48s, contracts upward into V vertex by 2.24s
      if (loopGroupRef.current && loopPath && loopLen > 0) {
        const loopIn = easeOutCubic(range(sec, 1.16, 1.48));
        const loopRetract = easeInOutCubic(range(sec, 1.68, 2.24));
        const loopOpacity =
          sec < 1.16
            ? 0
            : sec < 1.68
              ? clamp01(range(sec, 1.16, 1.32))
              : 1 - easeInOutCubic(range(sec, 1.88, 2.24));

        const visibleLen = loopLen * loopIn * (1 - loopRetract * 0.92);
        const startOffset = loopRetract * loopLen * 0.42;
        loopPath.style.strokeDasharray = `${Math.max(0, visibleLen)} ${loopLen * 2}`;
        loopPath.style.strokeDashoffset = `${-startOffset}`;
        // Contract gently upward into the bottom V fold
        const pullY = -loopRetract * 34;
        const pullScale = 1 - loopRetract * 0.36;
        loopGroupRef.current.setAttribute('opacity', loopOpacity.toFixed(3));
        loopGroupRef.current.setAttribute(
          'transform',
          `translate(160 ${(104 + pullY).toFixed(2)}) scale(${(1 - loopRetract * 0.18).toFixed(3)} ${pullScale.toFixed(3)}) translate(-160 -104)`
        );
      }

      // 4) Subtle fold crease shadow inside finished V
      if (foldPathRef.current) {
        const foldIn = easeOutCubic(range(sec, 1.48, 2.15));
        foldPathRef.current.setAttribute('opacity', (foldIn * 0.42).toFixed(3));
      }

      // 5) Right emerald-to-lime ribbon: unrolls upward cleanly from vertex 1.52s..2.08s, settles by 2.32s
      if (rightGroupRef.current && rightClipRectRef.current) {
        const rDraw = easeOutQuart(range(sec, 1.52, 2.08));
        const rSettle = easeInOutCubic(range(sec, 1.58, 2.32));
        const rOpacity = sec < 1.52 ? 0 : clamp01(range(sec, 1.52, 1.66));
        const clipH = 72 * rDraw;
        const clipY = 108 - clipH;
        const offsetY = (1 - rSettle) * -6;
        const offsetX = (1 - rSettle) * 5;

        rightGroupRef.current.setAttribute('opacity', rOpacity.toFixed(3));
        rightGroupRef.current.setAttribute(
          'transform',
          `translate(${offsetX.toFixed(2)} ${offsetY.toFixed(2)})`
        );
        rightClipRectRef.current.setAttribute('y', clipY.toFixed(2));
        rightClipRectRef.current.setAttribute('height', clipH.toFixed(2));
      }

      // 6) Transient curved right-tip lime whip: flashes ~1.48s..2.26s and tucks into top-right edge
      if (whipGroupRef.current && whipPath && whipLen > 0) {
        const wIn = easeOutCubic(range(sec, 1.46, 1.72));
        const wOut = easeInOutCubic(range(sec, 1.9, 2.26));
        const wOp =
          sec < 1.46
            ? 0
            : sec < 1.9
              ? clamp01(range(sec, 1.46, 1.62))
              : 1 - wOut;
        const len = whipLen * wIn * (1 - wOut * 0.72);
        whipPath.style.strokeDasharray = `${Math.max(0, len)} ${whipLen * 2}`;
        whipPath.style.strokeDashoffset = '0';
        whipGroupRef.current.setAttribute('opacity', (wOp * 0.92).toFixed(3));
        whipGroupRef.current.setAttribute(
          'transform',
          `translate(${(-wOut * 12).toFixed(2)} ${(wOut * 6).toFixed(2)})`
        );
      }

      // 7) Wordmark "Velmurugan Capital": emerges ~1.92s..2.46s centered at (160, 126..132)
      if (wordmarkRef.current) {
        const wEase = easeOutCubic(range(sec, 1.92, 2.46));
        const wy = (1 - wEase) * 6;
        wordmarkRef.current.setAttribute('opacity', wEase.toFixed(3));
        wordmarkRef.current.setAttribute('transform', `translate(0 ${wy.toFixed(2)})`);
      }

      // 8) Thin blue-to-lime gradient rule expanding from center underneath wordmark ~2.18s..2.58s
      if (ruleRef.current) {
        const rEase = easeOutQuart(range(sec, 2.18, 2.58));
        const rw = 74 * rEase;
        const rx = 160 - rw / 2;
        ruleRef.current.setAttribute('x', rx.toFixed(2));
        ruleRef.current.setAttribute('width', rw.toFixed(2));
        ruleRef.current.setAttribute('opacity', (rEase > 0.02 ? 1 : 0).toString());
      }

      // 9) Subtle diagonal specular sheen gliding across finished V from 2.70s..3.52s (peaks ~3.00s left, ~3.30s right)
      if (sheenRectRef.current) {
        const sProgress = range(sec, 2.7, 3.52);
        if (sProgress > 0 && sProgress < 1) {
          const sx = 68 + sProgress * 158;
          const sOp = Math.sin(sProgress * Math.PI) * 0.62;
          sheenRectRef.current.setAttribute('x', sx.toFixed(2));
          sheenRectRef.current.setAttribute('opacity', sOp.toFixed(3));
        } else {
          sheenRectRef.current.setAttribute('opacity', '0');
        }
      }
    };

    // Paint blank initial state synchronously before first rAF (zero flash!)
    renderAt(0);

    const tick = (now: number) => {
      const elapsedMs = now - startTime;
      renderAt(elapsedMs / 1000);

      if (!exited && elapsedMs >= SPLASH_HOLD_MS) {
        exited = true;
        setPhase('exit');
      }
      if (elapsedMs >= SPLASH_HOLD_MS + SPLASH_FADE_MS) {
        finished = true;
        setPhase('done');
        return;
      }
      if (!finished) {
        rafId = window.requestAnimationFrame(tick);
      }
    };

    rafId = window.requestAnimationFrame(tick);
    return () => {
      window.cancelAnimationFrame(rafId);
    };
  }, []);

  if (phase === 'done') return null;

  return (
    <div
      className={'vc-splash' + (phase === 'exit' ? ' is-exiting' : '')}
      role="status"
      aria-label="Velmurugan Capital loading"
    >
      <div className="vc-splash-aura" aria-hidden="true" />
      <svg
        className="vc-splash-canvas"
        viewBox="0 0 320 180"
        preserveAspectRatio="xMidYMid meet"
        fill="none"
        xmlns="http://www.w3.org/2000/svg"
        aria-hidden="true"
      >
        <defs>
          <linearGradient id="vcTracerGrad" x1="54" y1="0" x2="226" y2="120" gradientUnits="userSpaceOnUse">
            <stop offset="0%" stopColor="#1668F5" />
            <stop offset="46%" stopColor="#2FC4FF" />
            <stop offset="68%" stopColor="#35DFC2" />
            <stop offset="86%" stopColor="#6CEE88" />
            <stop offset="100%" stopColor="#D4FF24" />
          </linearGradient>

          <linearGradient id="vcLoopGrad" x1="140" y1="100" x2="192" y2="144" gradientUnits="userSpaceOnUse">
            <stop offset="0%" stopColor="#0E8AD8" />
            <stop offset="42%" stopColor="#16C4A2" />
            <stop offset="78%" stopColor="#4FE08A" />
            <stop offset="100%" stopColor="#B8ED3E" />
          </linearGradient>

          <linearGradient id="vcWhipGrad" x1="168" y1="98" x2="222" y2="32" gradientUnits="userSpaceOnUse">
            <stop offset="0%" stopColor="#4CD97B" />
            <stop offset="55%" stopColor="#A6EC49" />
            <stop offset="100%" stopColor="#D4FF24" />
          </linearGradient>

          <linearGradient id="vcLeftArmGrad" x1="122" y1="43" x2="158" y2="104" gradientUnits="userSpaceOnUse">
            <stop offset="0%" stopColor="#115ED2" />
            <stop offset="54%" stopColor="#0B8CD0" />
            <stop offset="100%" stopColor="#0E928A" />
          </linearGradient>

          <linearGradient id="vcFoldCreaseGrad" x1="141" y1="84" x2="158" y2="104" gradientUnits="userSpaceOnUse">
            <stop offset="0%" stopColor="#064E54" />
            <stop offset="60%" stopColor="#0B7D72" />
            <stop offset="100%" stopColor="#12A686" />
          </linearGradient>

          <linearGradient id="vcRightArmGrad" x1="156" y1="104" x2="198" y2="43" gradientUnits="userSpaceOnUse">
            <stop offset="0%" stopColor="#32D298" />
            <stop offset="32%" stopColor="#4DD882" />
            <stop offset="68%" stopColor="#86E35E" />
            <stop offset="100%" stopColor="#B8ED3E" />
          </linearGradient>

          <linearGradient id="vcRuleGrad" x1="123" y1="138" x2="197" y2="138" gradientUnits="userSpaceOnUse">
            <stop offset="0%" stopColor="#1A58C8" />
            <stop offset="50%" stopColor="#319070" />
            <stop offset="100%" stopColor="#B8ED3E" />
          </linearGradient>

          <linearGradient id="vcSheenSweepGrad" x1="0" y1="0" x2="1" y2="0" gradientUnits="objectBoundingBox">
            <stop offset="0%" stopColor="#FFFFFF" stopOpacity="0" />
            <stop offset="46%" stopColor="#E6F9FF" stopOpacity="0.88" />
            <stop offset="58%" stopColor="#FFFFFF" stopOpacity="0.6" />
            <stop offset="100%" stopColor="#FFFFFF" stopOpacity="0" />
          </linearGradient>

          <radialGradient id="vcTracerTipHalo" cx="50%" cy="50%" r="50%">
            <stop offset="0%" stopColor="#E8FFFF" stopOpacity="0.95" />
            <stop offset="35%" stopColor="#5BE8DC" stopOpacity="0.55" />
            <stop offset="100%" stopColor="#1558C9" stopOpacity="0" />
          </radialGradient>

          <clipPath id="vcLeftClip">
            <rect ref={leftClipRectRef} x="95" y="38" width="90" height="0" />
          </clipPath>

          <clipPath id="vcRightClip">
            <rect ref={rightClipRectRef} x="140" y="110" width="90" height="0" />
          </clipPath>

          <clipPath id="vcFinishedVClip">
            <path d={FULL_V_CLIP_D} />
          </clipPath>
        </defs>

        {/* Outer soft luminous tracer tail + crisp core */}
        <path
          ref={tracerBaseRef}
          d={TRACER_PATH_D}
          stroke="url(#vcTracerGrad)"
          strokeWidth="3.6"
          strokeLinecap="round"
          strokeLinejoin="round"
          opacity="0"
        />
        <path
          ref={tracerCoreRef}
          d={TRACER_PATH_D}
          stroke="#DFFBFF"
          strokeWidth="1.25"
          strokeLinecap="round"
          strokeLinejoin="round"
          opacity="0"
        />

        {/* Transient lower cyan/emerald looping ribbon that contracts into the V vertex */}
        <g ref={loopGroupRef} opacity="0">
          <path
            ref={loopPathRef}
            d={LOWER_LOOP_PATH_D}
            stroke="url(#vcLoopGrad)"
            strokeWidth="7.4"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </g>

        {/* Transient curved lime right whip that retracts into the right arm */}
        <g ref={whipGroupRef} opacity="0">
          <path
            ref={whipPathRef}
            d={RIGHT_WHIP_PATH_D}
            stroke="url(#vcWhipGrad)"
            strokeWidth="2.8"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </g>

        {/* Left cobalt-to-teal ribbon arm */}
        <g ref={leftGroupRef} opacity="0">
          <g clipPath="url(#vcLeftClip)">
            <path d={LEFT_ARM_D} fill="url(#vcLeftArmGrad)" />
          </g>
        </g>

        {/* Right emerald-to-lime ribbon arm */}
        <g ref={rightGroupRef} opacity="0">
          <g clipPath="url(#vcRightClip)">
            <path d={RIGHT_ARM_D} fill="url(#vcRightArmGrad)" />
          </g>
        </g>

        {/* Bottom fold crease depth shading */}
        <path ref={foldPathRef} d={FOLD_CREASE_D} fill="url(#vcFoldCreaseGrad)" opacity="0" />

        {/* Subtle glossy specular highlight sweeping across completed V (2.70s–3.52s) */}
        <g clipPath="url(#vcFinishedVClip)">
          <rect
            ref={sheenRectRef}
            x="68"
            y="34"
            width="36"
            height="80"
            fill="url(#vcSheenSweepGrad)"
            transform="skewX(-22)"
            opacity="0"
          />
        </g>

        {/* Luminous head spark following the tracer tip */}
        <g ref={tracerHeadRef} opacity="0">
          <circle ref={tracerHaloRef} cx="0" cy="0" r="6.5" fill="url(#vcTracerTipHalo)" />
          <circle cx="0" cy="0" r="1.4" fill="#FFFFFF" />
        </g>

        {/* Upright real SVG wordmark centered at x=160, y=126..134 */}
        <text
          ref={wordmarkRef}
          className="vc-splash-wordmark-svg"
          x="160"
          y="131.5"
          textAnchor="middle"
          opacity="0"
        >
          Velmurugan Capital
        </text>

        {/* Thin cobalt-to-lime gradient underline rule */}
        <rect
          ref={ruleRef}
          x="160"
          y="138"
          width="0"
          height="1.4"
          rx="0.7"
          fill="url(#vcRuleGrad)"
          opacity="0"
        />
      </svg>
    </div>
  );
}
