import {useId} from 'react';

export const BRAND_LEFT_ARM_D =
  'M 117 43 H 137 L 160 95 L 167 104 H 152 C 147 104 143.5 101 141.5 96 L 117 43 Z';
export const BRAND_FOLD_CREASE_D =
  'M 149 78 L 160 95 L 166 104 H 155 C 151.5 101.5 149.5 97 148 91 L 149 78 Z';
export const BRAND_RIGHT_ARM_D =
  'M 152 104 C 156 102.5 158.5 99.5 160.5 95 L 184 43 H 204 L 177.5 96 C 175 101.5 171 104 166 104 H 152 Z';

export function BrandMark({
  size = 24,
  className = ''
}: {
  size?: number;
  className?: string;
}) {
  const uid = useId().replace(/[^a-zA-Z0-9_-]/g, '');
  const leftId = `vc-bm-l-${uid}`;
  const foldId = `vc-bm-f-${uid}`;
  const rightId = `vc-bm-r-${uid}`;
  const height = Math.round((size * 67) / 93);

  return (
    <svg
      className={className ? `vc-brand-mark ${className}` : 'vc-brand-mark'}
      width={size}
      height={height}
      viewBox="114 40 93 67"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      aria-hidden="true"
    >
      <defs>
        <linearGradient id={leftId} x1="122" y1="43" x2="158" y2="104" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#115ED2" />
          <stop offset="54%" stopColor="#0B8CD0" />
          <stop offset="100%" stopColor="#0E928A" />
        </linearGradient>
        <linearGradient id={foldId} x1="141" y1="84" x2="158" y2="104" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#064E54" />
          <stop offset="60%" stopColor="#0B7D72" />
          <stop offset="100%" stopColor="#12A686" />
        </linearGradient>
        <linearGradient id={rightId} x1="156" y1="104" x2="198" y2="43" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#32D298" />
          <stop offset="32%" stopColor="#4DD882" />
          <stop offset="68%" stopColor="#86E35E" />
          <stop offset="100%" stopColor="#B8ED3E" />
        </linearGradient>
      </defs>
      <path d={BRAND_LEFT_ARM_D} fill={`url(#${leftId})`} />
      <path d={BRAND_RIGHT_ARM_D} fill={`url(#${rightId})`} />
      <path d={BRAND_FOLD_CREASE_D} fill={`url(#${foldId})`} opacity="0.48" />
    </svg>
  );
}
