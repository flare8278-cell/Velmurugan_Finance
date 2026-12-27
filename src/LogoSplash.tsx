import {useEffect, useState} from 'react';
import './logo-splash.css';

const SPLASH_HOLD_MS = 4000;
const SPLASH_FADE_MS = 650;
const SPLASH_REDUCED_HOLD_MS = 850;
const SPLASH_REDUCED_FADE_MS = 300;

export function LogoSplash() {
  const [phase, setPhase] = useState<'enter' | 'exit' | 'done'>('enter');

  useEffect(() => {
    if (phase === 'done') return;

    const prefersReduced =
      typeof window !== 'undefined' &&
      typeof window.matchMedia === 'function' &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches;

    if (phase === 'exit') {
      const fadeMs = prefersReduced ? SPLASH_REDUCED_FADE_MS : SPLASH_FADE_MS;
      const doneTimer = window.setTimeout(() => setPhase('done'), fadeMs);
      return () => window.clearTimeout(doneTimer);
    }

    const holdMs = prefersReduced ? SPLASH_REDUCED_HOLD_MS : SPLASH_HOLD_MS;
    const exitTimer = window.setTimeout(() => setPhase('exit'), holdMs);
    return () => window.clearTimeout(exitTimer);
  }, [phase]);

  if (phase === 'done') return null;

  return (
    <div
      className={'vc-splash' + (phase === 'exit' ? ' is-exiting' : '')}
      role="status"
      aria-label="Velmurugan Capital loading"
    >
      <div className="vc-splash-glow" aria-hidden="true" />
      <div className="vc-splash-stage">
        <div className="vc-splash-mark" aria-hidden="true">
          {/* Layer 0: Smooth stroke-dashoffset outline trace (no raster drop-shadow) */}
          <svg
            className="vc-ribbon-svg vc-layer-trace"
            viewBox="0 0 240 176"
            fill="none"
            xmlns="http://www.w3.org/2000/svg"
          >
            <defs>
              <linearGradient id="vcTraceGrad" x1="24" y1="18" x2="216" y2="18" gradientUnits="userSpaceOnUse">
                <stop offset="0%" stopColor="#1558C9" />
                <stop offset="50%" stopColor="#16B89A" />
                <stop offset="100%" stopColor="#D4FF24" />
              </linearGradient>
            </defs>
            <path
              className="vc-trace-path"
              d="M46 18 L108 148 L128 148 L194 18"
              pathLength="1"
              stroke="url(#vcTraceGrad)"
              strokeWidth="4"
              strokeLinecap="round"
              strokeLinejoin="round"
            />
          </svg>

          {/* Layer 1: Left cobalt-to-teal downward ribbon (transform + opacity only) */}
          <div className="vc-ribbon-layer vc-layer-left">
            <svg
              className="vc-ribbon-svg"
              viewBox="0 0 240 176"
              fill="none"
              xmlns="http://www.w3.org/2000/svg"
            >
              <defs>
                <linearGradient id="vcLeftRibbonGrad" x1="34" y1="16" x2="112" y2="156" gradientUnits="userSpaceOnUse">
                  <stop offset="0%" stopColor="#1558C9" />
                  <stop offset="52%" stopColor="#0E8AD8" />
                  <stop offset="100%" stopColor="#12C4A0" />
                </linearGradient>
              </defs>
              <path
                d="M24 18H68L122 146C125 152 130 156 136 156H97C89 156 82 151 78 143L24 18Z"
                fill="url(#vcLeftRibbonGrad)"
              />
            </svg>
          </div>

          {/* Layer 2: Bottom folded crease depth bridge (transform + opacity only) */}
          <div className="vc-ribbon-layer vc-layer-fold">
            <svg
              className="vc-ribbon-svg"
              viewBox="0 0 240 176"
              fill="none"
              xmlns="http://www.w3.org/2000/svg"
            >
              <defs>
                <linearGradient id="vcFoldCreaseGrad" x1="88" y1="154" x2="146" y2="128" gradientUnits="userSpaceOnUse">
                  <stop offset="0%" stopColor="#0A7075" />
                  <stop offset="55%" stopColor="#16B89A" />
                  <stop offset="100%" stopColor="#0B5F57" />
                </linearGradient>
              </defs>
              <path
                d="M84 146C90 153 98 156 108 156H134C126 156 119 152 115 144L104 121L84 146Z"
                fill="url(#vcFoldCreaseGrad)"
              />
            </svg>
          </div>

          {/* Layer 3: Right emerald-to-lime upward ribbon (transform + opacity only) */}
          <div className="vc-ribbon-layer vc-layer-right">
            <svg
              className="vc-ribbon-svg"
              viewBox="0 0 240 176"
              fill="none"
              xmlns="http://www.w3.org/2000/svg"
            >
              <defs>
                <linearGradient id="vcRightRibbonGrad" x1="122" y1="154" x2="206" y2="16" gradientUnits="userSpaceOnUse">
                  <stop offset="0%" stopColor="#26DE8A" />
                  <stop offset="55%" stopColor="#86F247" />
                  <stop offset="100%" stopColor="#D4FF24" />
                </linearGradient>
              </defs>
              <path
                d="M106 156H134C142 156 149 151 153 143L216 18H172L120 141C117 148 112 153 106 156Z"
                fill="url(#vcRightRibbonGrad)"
              />
            </svg>
          </div>

          {/* Layer 4: Glossy sheen sweep across the assembled ribbon (transform + opacity only) */}
          <div className="vc-ribbon-layer vc-layer-sheen">
            <svg
              className="vc-ribbon-svg"
              viewBox="0 0 240 176"
              fill="none"
              xmlns="http://www.w3.org/2000/svg"
            >
              <defs>
                <linearGradient id="vcSheenGrad" x1="0" y1="0" x2="240" y2="176" gradientUnits="userSpaceOnUse">
                  <stop offset="0%" stopColor="rgba(255,255,255,0)" />
                  <stop offset="44%" stopColor="rgba(255,255,255,0)" />
                  <stop offset="50%" stopColor="rgba(255,255,255,0.52)" />
                  <stop offset="56%" stopColor="rgba(255,255,255,0)" />
                  <stop offset="100%" stopColor="rgba(255,255,255,0)" />
                </linearGradient>
                <clipPath id="vcRibbonClip">
                  <path d="M24 18H68L119 144C122 151 128 156 135 156H97C89 156 82 151 78 143L24 18Z" />
                  <path d="M106 156H134C142 156 149 151 153 143L216 18H172L120 141C117 148 112 153 106 156Z" />
                </clipPath>
              </defs>
              <g clipPath="url(#vcRibbonClip)">
                <rect
                  className="vc-ribbon-sheen"
                  x="-240"
                  y="0"
                  width="260"
                  height="176"
                  fill="url(#vcSheenGrad)"
                />
              </g>
            </svg>
          </div>
        </div>

        <div className="vc-splash-wordmark">
          <span className="vc-splash-title">Velmurugan Capital</span>
          <span className="vc-splash-rule" aria-hidden="true" />
        </div>
      </div>
    </div>
  );
}
