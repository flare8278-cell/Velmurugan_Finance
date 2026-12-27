import {useEffect, useState} from 'react';
import './logo-splash.css';

const SPLASH_HOLD_MS = 4000;
const SPLASH_FADE_MS = 650;
const SPLASH_REDUCED_HOLD_MS = 900;

export function LogoSplash() {
  const [phase, setPhase] = useState<'enter' | 'exit' | 'done'>('enter');

  useEffect(() => {
    if (phase === 'done') return;

    if (phase === 'exit') {
      const doneTimer = window.setTimeout(() => setPhase('done'), SPLASH_FADE_MS);
      return () => window.clearTimeout(doneTimer);
    }

    const prefersReduced =
      typeof window !== 'undefined' &&
      typeof window.matchMedia === 'function' &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches;

    const holdMs = prefersReduced ? SPLASH_REDUCED_HOLD_MS : SPLASH_HOLD_MS;
    const exitTimer = window.setTimeout(() => setPhase('exit'), holdMs);
    return () => window.clearTimeout(exitTimer);
  }, [phase]);

  if (phase === 'done') return null;

  const skip = () => {
    if (phase === 'enter') setPhase('exit');
  };

  return (
    <div
      className={'vc-splash' + (phase === 'exit' ? ' is-exiting' : '')}
      role="status"
      aria-label="Velmurugan Capital loading"
      onClick={skip}
    >
      <div className="vc-splash-glow" aria-hidden="true" />
      <div className="vc-splash-stage">
        <div className="vc-splash-mark" aria-hidden="true">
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
              <linearGradient id="vcFoldCreaseGrad" x1="88" y1="154" x2="146" y2="128" gradientUnits="userSpaceOnUse">
                <stop offset="0%" stopColor="#0A7075" />
                <stop offset="55%" stopColor="#16B89A" />
                <stop offset="100%" stopColor="#0B5F57" />
              </linearGradient>
              <linearGradient id="vcRightRibbonGrad" x1="122" y1="154" x2="206" y2="16" gradientUnits="userSpaceOnUse">
                <stop offset="0%" stopColor="#26DE8A" />
                <stop offset="55%" stopColor="#86F247" />
                <stop offset="100%" stopColor="#D4FF24" />
              </linearGradient>
              <linearGradient id="vcSheenGrad" x1="0" y1="0" x2="240" y2="176" gradientUnits="userSpaceOnUse">
                <stop offset="0%" stopColor="rgba(255,255,255,0)" />
                <stop offset="46%" stopColor="rgba(255,255,255,0)" />
                <stop offset="50%" stopColor="rgba(255,255,255,0.52)" />
                <stop offset="54%" stopColor="rgba(255,255,255,0)" />
                <stop offset="100%" stopColor="rgba(255,255,255,0)" />
              </linearGradient>
              <clipPath id="vcRibbonClip">
                <path d="M24 18H68L119 144C122 151 128 156 135 156H97C89 156 82 151 78 143L24 18Z" />
                <path d="M106 156H134C142 156 149 151 153 143L216 18H172L120 141C117 148 112 153 106 156Z" />
              </clipPath>
            </defs>

            {/* Left cobalt-to-teal downward stroke */}
            <path
              className="vc-ribbon-left"
              d="M24 18H68L122 146C125 152 130 156 136 156H97C89 156 82 151 78 143L24 18Z"
              fill="url(#vcLeftRibbonGrad)"
            />

            {/* Fold depth bridge at the vertex */}
            <path
              className="vc-ribbon-fold"
              d="M84 146C90 153 98 156 108 156H134C126 156 119 152 115 144L104 121L84 146Z"
              fill="url(#vcFoldCreaseGrad)"
            />

            {/* Right emerald-to-lime upward stroke */}
            <path
              className="vc-ribbon-right"
              d="M106 156H134C142 156 149 151 153 143L216 18H172L120 141C117 148 112 153 106 156Z"
              fill="url(#vcRightRibbonGrad)"
            />

            {/* Subtle light sheen sweep across the assembled ribbon */}
            <g clipPath="url(#vcRibbonClip)">
              <rect
                className="vc-ribbon-sheen"
                x="-220"
                y="0"
                width="260"
                height="176"
                fill="url(#vcSheenGrad)"
              />
            </g>
          </svg>
        </div>

        <div className="vc-splash-wordmark">
          <span className="vc-splash-title">Velmurugan Capital</span>
          <span className="vc-splash-rule" aria-hidden="true" />
        </div>
      </div>
    </div>
  );
}
