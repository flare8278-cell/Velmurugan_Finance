import {useEffect, useRef, useState} from 'react';
import './logo-splash.css';

const SPLASH_HOLD_MS = 5000;
const SPLASH_FADE_MS = 550;
const SPLASH_SETTLED_MS = 3680;

type PathLut = {
  xs: Float32Array;
  ys: Float32Array;
  ds: Float32Array;
  totalLen: number;
};

type Seg =
  | {kind: 'L'; x0: number; y0: number; x1: number; y1: number}
  | {kind: 'C'; x0: number; y0: number; cx1: number; cy1: number; cx2: number; cy2: number; x1: number; y1: number};

/** Pure-JS arc-length lookup table for M/L/C paths (zero SVG DOM getPointAtLength calls). */
function buildPolyLut(d: string, stepsPerCubic = 32): PathLut {
  const tokens = d.match(/[MLC]|-?\d*\.?\d+/g) ?? [];
  const segs: Seg[] = [];
  let i = 0;
  let cx = 0;
  let cy = 0;
  let cmd = '';
  while (i < tokens.length) {
    const t = tokens[i];
    if (t === 'M' || t === 'L' || t === 'C') {
      cmd = t;
      i++;
      continue;
    }
    if (cmd === 'M') {
      cx = parseFloat(tokens[i++]);
      cy = parseFloat(tokens[i++]);
      cmd = 'L';
    } else if (cmd === 'L') {
      const x1 = parseFloat(tokens[i++]);
      const y1 = parseFloat(tokens[i++]);
      segs.push({kind: 'L', x0: cx, y0: cy, x1, y1});
      cx = x1;
      cy = y1;
    } else if (cmd === 'C') {
      const cx1 = parseFloat(tokens[i++]);
      const cy1 = parseFloat(tokens[i++]);
      const cx2 = parseFloat(tokens[i++]);
      const cy2 = parseFloat(tokens[i++]);
      const x1 = parseFloat(tokens[i++]);
      const y1 = parseFloat(tokens[i++]);
      segs.push({kind: 'C', x0: cx, y0: cy, cx1, cy1, cx2, cy2, x1, y1});
      cx = x1;
      cy = y1;
    } else {
      i++;
    }
  }
  const px: number[] = [];
  const py: number[] = [];
  const pd: number[] = [];
  let acc = 0;
  const pushPt = (x: number, y: number) => {
    if (px.length > 0) {
      acc += Math.hypot(x - px[px.length - 1], y - py[py.length - 1]);
    }
    px.push(x);
    py.push(y);
    pd.push(acc);
  };
  for (const s of segs) {
    if (px.length === 0) pushPt(s.x0, s.y0);
    if (s.kind === 'L') {
      pushPt(s.x1, s.y1);
    } else {
      for (let k = 1; k <= stepsPerCubic; k++) {
        const u = k / stepsPerCubic;
        const m = 1 - u;
        const x =
          m * m * m * s.x0 +
          3 * m * m * u * s.cx1 +
          3 * m * u * u * s.cx2 +
          u * u * u * s.x1;
        const y =
          m * m * m * s.y0 +
          3 * m * m * u * s.cy1 +
          3 * m * u * u * s.cy2 +
          u * u * u * s.y1;
        pushPt(x, y);
      }
    }
  }
  return {
    xs: Float32Array.from(px),
    ys: Float32Array.from(py),
    ds: Float32Array.from(pd),
    totalLen: acc
  };
}

function samplePathLut(lut: PathLut, dist: number): [number, number] {
  const n = lut.ds.length;
  if (n === 0) return [0, 0];
  if (dist <= 0) return [lut.xs[0], lut.ys[0]];
  if (dist >= lut.totalLen) return [lut.xs[n - 1], lut.ys[n - 1]];
  let lo = 0;
  let hi = n - 1;
  while (lo + 1 < hi) {
    const mid = (lo + hi) >> 1;
    if (lut.ds[mid] <= dist) lo = mid;
    else hi = mid;
  }
  const span = lut.ds[hi] - lut.ds[lo];
  const frac = span > 0 ? (dist - lut.ds[lo]) / span : 0;
  return [
    lut.xs[lo] + (lut.xs[hi] - lut.xs[lo]) * frac,
    lut.ys[lo] + (lut.ys[hi] - lut.ys[lo]) * frac
  ];
}

/**
 * Exact normalized 320x180 paths traced from the approved 5s reference clip
 * (omitting the lower-right generator badge):
 * - TRACER_PATH_D: thin electric-blue -> cyan streak entering (58, 0) at ~0.36s,
 *   sweeping past (74, 32) [0.5s] and (128, 125) [0.75s], curling clockwise at
 *   (164, 162) -> (180, 146) -> (168, 129) [1.0s]
 * - TRACER_EXIT_PATH_D: single clean cyan -> mint -> lime continuation around
 *   the bottom and straight up-right past (203, 91) [1.25s] over top-right tip
 *   (220, 27) -> (192, 42) [1.50s] so zero stray diagonal line remains inside V.
 */
const TRACER_PATH_D =
  'M 58 0 L 128 125 C 141 148 156 163 167 161 C 178 159 183 144 174 132 C 166 121 148 121 140 132 C 132 143 139 158 155 157 C 166 156 177 146 186 130';

const TRACER_EXIT_PATH_D =
  'M 155 157 C 166 156 177 143 189 122 L 222 62 C 231 44 227 28 214 27 C 204 26 196 34 191 44';

/**
 * Single continuous teal/emerald ribbon loop (matching 1.20s–2.24s):
 * anchored inside the bottom V fold, curving low (y≈142–148) right across
 * the emerging wordmark through 2.00s with NO floating tail cap, then pulling
 * cleanly along the outer right edge into the finished V by 2.24s.
 */
const LOWER_LOOP_PATH_D =
  'M 159 102 C 156 112 146 116 138 122 C 129 129 129 142 137 146 C 146 151 160 146 170 135 C 179 125 188 109 196 94 L 209 69';

/**
 * Seamless thin curved lime outer-right ribbon whip (1.46s–2.44s) continuing
 * straight up from LOWER_LOOP_PATH_D along the right edge and curling delicately
 * over the top-right corner before tucking neatly into the finished V edge.
 */
const RIGHT_WHIP_PATH_D =
  'M 209 69 C 221 48 224 34 217 29 C 211 25 201 31 194 42';

/** Final V geometry measured at t=2.5s (320x180 viewBox: x=117..203, y=43..104)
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

const interpolateAnchors = (sec: number, anchors: ReadonlyArray<[number, number]>) => {
  if (sec <= anchors[0][0]) return anchors[0][1];
  if (sec >= anchors[anchors.length - 1][0]) return anchors[anchors.length - 1][1];
  for (let i = 0; i < anchors.length - 1; i++) {
    const [t0, u0] = anchors[i];
    const [t1, u1] = anchors[i + 1];
    if (sec >= t0 && sec <= t1) {
      return u0 + ((sec - t0) / (t1 - t0)) * (u1 - u0);
    }
  }
  return anchors[anchors.length - 1][1];
};

export function LogoSplash() {
  const [phase, setPhase] = useState<'enter' | 'exit' | 'done'>('enter');

  const tracerGlowRef = useRef<SVGPathElement | null>(null);
  const tracerBaseRef = useRef<SVGPathElement | null>(null);
  const tracerCoreRef = useRef<SVGPathElement | null>(null);
  const tracerExitGlowRef = useRef<SVGPathElement | null>(null);
  const tracerExitCoreRef = useRef<SVGPathElement | null>(null);
  const tracerHeadRef = useRef<SVGGElement | null>(null);
  const tracerHaloRef = useRef<SVGCircleElement | null>(null);
  const leftGroupRef = useRef<SVGGElement | null>(null);
  const leftClipRectRef = useRef<SVGRectElement | null>(null);
  const foldPathRef = useRef<SVGPathElement | null>(null);
  const loopGroupRef = useRef<SVGGElement | null>(null);
  const loopPathRef = useRef<SVGPathElement | null>(null);
  const loopEdgeRef = useRef<SVGPathElement | null>(null);
  const rightGroupRef = useRef<SVGGElement | null>(null);
  const rightClipRectRef = useRef<SVGRectElement | null>(null);
  const whipGroupRef = useRef<SVGGElement | null>(null);
  const whipGlowRef = useRef<SVGPathElement | null>(null);
  const whipPathRef = useRef<SVGPathElement | null>(null);
  const wordmarkRef = useRef<SVGTextElement | null>(null);
  const ruleRef = useRef<SVGRectElement | null>(null);
  const sheenRectRef = useRef<SVGRectElement | null>(null);

  useEffect(() => {
    const tracerGlow = tracerGlowRef.current;
    const tracerPath = tracerBaseRef.current;
    const tracerCore = tracerCoreRef.current;
    const tracerExitGlow = tracerExitGlowRef.current;
    const tracerExitCore = tracerExitCoreRef.current;
    const tracerHead = tracerHeadRef.current;
    const tracerHalo = tracerHaloRef.current;
    const leftGroup = leftGroupRef.current;
    const leftClipRect = leftClipRectRef.current;
    const foldPath = foldPathRef.current;
    const loopGroup = loopGroupRef.current;
    const loopPath = loopPathRef.current;
    const loopEdge = loopEdgeRef.current;
    const rightGroup = rightGroupRef.current;
    const rightClipRect = rightClipRectRef.current;
    const whipGroup = whipGroupRef.current;
    const whipGlow = whipGlowRef.current;
    const whipPath = whipPathRef.current;
    const wordmark = wordmarkRef.current;
    const rule = ruleRef.current;
    const sheenRect = sheenRectRef.current;

    // Pure-JS arc-length LUTs computed in <0.1ms: ZERO getPointAtLength/getTotalLength DOM reads!
    const tracerLut = buildPolyLut(TRACER_PATH_D);
    const exitLut = buildPolyLut(TRACER_EXIT_PATH_D);
    const loopLut = buildPolyLut(LOWER_LOOP_PATH_D);
    const whipLut = buildPolyLut(RIGHT_WHIP_PATH_D);
    const totalLen = tracerLut.totalLen;
    const exitLen = exitLut.totalLen;
    const loopLen = loopLut.totalLen;
    const whipLen = whipLut.totalLen;

    // Lightweight dirty cache: skip redundant SVG attribute/style writes on unchanged or hidden nodes
    const last = new Map<string, string>();
    const setAttr = (el: Element | null, key: string, attr: string, val: string) => {
      if (!el) return;
      if (last.get(key) === val) return;
      last.set(key, val);
      el.setAttribute(attr, val);
    };
    const setDash = (el: SVGElement | null, key: string, len: number, offset: number, total: number) => {
      if (!el) return;
      const arrVal = `${len.toFixed(2)} ${(total * 2).toFixed(2)}`;
      const offVal = offset.toFixed(2);
      if (last.get(key + ':a') !== arrVal) {
        last.set(key + ':a', arrVal);
        el.style.strokeDasharray = arrVal;
      }
      if (last.get(key + ':o') !== offVal) {
        last.set(key + ':o', offVal);
        el.style.strokeDashoffset = offVal;
      }
    };
    const setVisible = (el: SVGElement | null, key: string, visible: boolean) => {
      if (!el) return;
      const val = visible ? 'visible' : 'hidden';
      if (last.get(key) === val) return;
      last.set(key, val);
      el.style.visibility = val;
    };

    const renderAt = (sec: number) => {
      let headX = 0;
      let headY = 0;
      let headOp = 0;

      // 1a) Early electric-blue -> cyan diagonal tracer with LONG, THIN fading tail
      //     (reaches all the way back to (58, 0) at 1.00s, lingers faint at 1.25s, gone by 1.48s)
      if (tracerGlow && tracerPath && tracerCore && tracerLut && totalLen > 0) {
        const vis =
          sec < 0.36
            ? 0
            : sec < 1.08
              ? 1
              : 1 - easeInOutCubic(range(sec, 1.08, 1.46));
        const active = vis > 0.002;
        setVisible(tracerGlow, 'tg:v', active);
        setVisible(tracerPath, 'tb:v', active);
        setVisible(tracerCore, 'tc:v', active);
        if (active) {
          const headU = interpolateAnchors(sec, [
            [0.36, 0.0],
            [0.5, 0.14],
            [0.75, 0.42],
            [1.0, 0.65],
            [1.16, 0.84],
            [1.25, 0.92],
            [1.42, 1.0]
          ]);
          const tailU = interpolateAnchors(sec, [
            [0.36, 0.0],
            [1.0, 0.0],
            [1.1, 0.02],
            [1.25, 0.09],
            [1.38, 0.56],
            [1.48, 1.0]
          ]);
          const headDist = headU * totalLen;
          const tailDist = Math.min(headDist, tailU * totalLen);
          const segLen = Math.max(0, headDist - tailDist);
          const coreStart = Math.max(tailDist, headDist - Math.min(segLen, totalLen * 0.56));
          const coreLen = Math.max(0, headDist - coreStart);

          setDash(tracerGlow, 'tg', segLen, -tailDist, totalLen);
          setAttr(tracerGlow, 'tg:op', 'opacity', (vis * 0.42).toFixed(3));

          setDash(tracerPath, 'tb', segLen, -tailDist, totalLen);
          setAttr(tracerPath, 'tb:op', 'opacity', (vis * 0.95).toFixed(3));

          setDash(tracerCore, 'tc', coreLen, -coreStart, totalLen);
          setAttr(tracerCore, 'tc:op', 'opacity', (vis * 0.92).toFixed(3));

          if (sec >= 0.36 && sec <= 1.22) {
            const [px, py] = samplePathLut(tracerLut, headDist);
            headX = px;
            headY = py;
            headOp = 1;
          }
        } else {
          setAttr(tracerGlow, 'tg:op', 'opacity', '0');
          setAttr(tracerPath, 'tb:op', 'opacity', '0');
          setAttr(tracerCore, 'tc:op', 'opacity', '0');
        }
      }

      // 1b) Cyan -> mint -> lime up-right exit streak (1.14s–1.74s) with zero stray line across V
      if (tracerExitGlow && tracerExitCore && exitLut && exitLen > 0) {
        const eVis =
          sec < 1.14
            ? 0
            : sec < 1.52
              ? clamp01(range(sec, 1.14, 1.22))
              : 1 - easeOutCubic(range(sec, 1.52, 1.74));
        const active = eVis > 0.002;
        setVisible(tracerExitGlow, 'eg:v', active);
        setVisible(tracerExitCore, 'ec:v', active);
        if (active) {
          const exitHeadU = interpolateAnchors(sec, [
            [1.14, 0.0],
            [1.25, 0.36],
            [1.38, 0.68],
            [1.5, 0.92],
            [1.62, 1.0]
          ]);
          const exitTailU = interpolateAnchors(sec, [
            [1.14, 0.0],
            [1.32, 0.05],
            [1.46, 0.38],
            [1.6, 0.72],
            [1.74, 1.0]
          ]);
          const eHead = exitHeadU * exitLen;
          const eTail = Math.min(eHead, exitTailU * exitLen);
          const eSeg = Math.max(0, eHead - eTail);

          setDash(tracerExitGlow, 'eg', eSeg, -eTail, exitLen);
          setAttr(tracerExitGlow, 'eg:op', 'opacity', (eVis * 0.45).toFixed(3));

          setDash(tracerExitCore, 'ec', eSeg, -eTail, exitLen);
          setAttr(tracerExitCore, 'ec:op', 'opacity', eVis.toFixed(3));

          if (sec > 1.22 && sec <= 1.58) {
            const [px, py] = samplePathLut(exitLut, eHead);
            headX = px;
            headY = py;
            headOp = eVis;
          }
        } else {
          setAttr(tracerExitGlow, 'eg:op', 'opacity', '0');
          setAttr(tracerExitCore, 'ec:op', 'opacity', '0');
        }
      }

      if (tracerHead) {
        const active = headOp > 0.02;
        setVisible(tracerHead, 'hd:v', active);
        if (active) {
          setAttr(tracerHead, 'hd:tf', 'transform', `translate(${headX.toFixed(2)} ${headY.toFixed(2)})`);
          setAttr(tracerHead, 'hd:op', 'opacity', headOp.toFixed(3));
          if (tracerHalo) {
            const haloScale = 0.88 + 0.14 * Math.sin(sec * 16);
            setAttr(tracerHalo, 'hl:r', 'r', (4.6 * haloScale).toFixed(2));
          }
        } else {
          setAttr(tracerHead, 'hd:op', 'opacity', '0');
        }
      }

      // 2) Left cobalt-to-teal ribbon: stub matches x=108..140, y=32..66 at 1.25s,
      //    reaches bottom fold by 1.54s, settles subtly downward to y=43 by 2.38s
      if (leftGroup && leftClipRect) {
        const lOpacity = sec < 1.15 ? 0 : clamp01(range(sec, 1.15, 1.23));
        const active = lOpacity > 0.002;
        setVisible(leftGroup, 'lg:v', active);
        if (active) {
          const lDraw = easeOutCubic(range(sec, 1.15, 1.56));
          const lSettle = easeInOutCubic(range(sec, 1.22, 2.38));
          const offsetY = (1 - lSettle) * -10;
          const offsetX = (1 - lSettle) * -6.5;
          const clipHeight = 72 * (0.28 + 0.72 * lDraw);

          setAttr(leftGroup, 'lg:op', 'opacity', lOpacity.toFixed(3));
          setAttr(leftGroup, 'lg:tf', 'transform', `translate(${offsetX.toFixed(2)} ${offsetY.toFixed(2)})`);
          setAttr(leftClipRect, 'lc:h', 'height', clipHeight.toFixed(2));
        } else {
          setAttr(leftGroup, 'lg:op', 'opacity', '0');
        }
      }

      // 3) Single clean lower teal/emerald loop ribbon:
      //    draws smoothly 1.18s..1.52s, stays tucked inside V fold and LOW (y≈142)
      //    across the emerging wordmark through 2.00s (no floating tail cap),
      //    then glides cleanly forward along the curve into the right arm by 2.25s.
      if (loopGroup && loopPath && loopEdge && loopLen > 0) {
        const loopOp =
          sec < 1.18
            ? 0
            : sec < 2.08
              ? clamp01(range(sec, 1.18, 1.26))
              : 1 - easeInOutCubic(range(sec, 2.08, 2.25));
        const active = loopOp > 0.002;
        setVisible(loopGroup, 'lp:v', active);
        if (active) {
          const loopEndU = interpolateAnchors(sec, [
            [1.18, 0.0],
            [1.25, 0.3],
            [1.38, 0.68],
            [1.5, 0.96],
            [1.6, 1.0],
            [2.25, 1.0]
          ]);
          const loopStartU = interpolateAnchors(sec, [
            [1.18, 0.0],
            [1.25, 0.1],
            [1.5, 0.12],
            [1.75, 0.0],
            [2.02, 0.0],
            [2.12, 0.34],
            [2.2, 0.72],
            [2.26, 1.0]
          ]);
          const segStart = loopStartU * loopLen;
          const segEnd = Math.max(segStart, loopEndU * loopLen);
          const visLen = segEnd - segStart;

          const holdLift = interpolateAnchors(sec, [
            [1.18, 4.0],
            [1.5, 2.5],
            [1.75, -2.5],
            [2.0, -3.5],
            [2.14, -7.0],
            [2.25, -14.0]
          ]);
          const widthPx = interpolateAnchors(sec, [
            [1.18, 5.2],
            [1.5, 7.6],
            [1.75, 6.8],
            [2.0, 5.6],
            [2.14, 3.8],
            [2.25, 2.0]
          ]);
          const squeezeX = interpolateAnchors(sec, [
            [1.18, 1.0],
            [1.75, 1.0],
            [2.0, 0.9],
            [2.16, 0.74],
            [2.25, 0.58]
          ]);

          setDash(loopPath, 'lp', visLen, -segStart, loopLen);
          setAttr(loopPath, 'lp:sw', 'stroke-width', widthPx.toFixed(2));

          setDash(loopEdge, 'le', visLen, -segStart, loopLen);
          setAttr(loopEdge, 'le:sw', 'stroke-width', Math.max(1.2, widthPx * 0.42).toFixed(2));
          setAttr(loopEdge, 'le:op', 'opacity', '0.28');

          setAttr(loopGroup, 'lp:op', 'opacity', loopOp.toFixed(3));
          setAttr(
            loopGroup,
            'lp:tf',
            'transform',
            `translate(160 ${(104 + holdLift).toFixed(2)}) scale(${squeezeX.toFixed(3)} 1) translate(-160 -104)`
          );
        } else {
          setAttr(loopGroup, 'lp:op', 'opacity', '0');
        }
      }

      // 4) Subtle fold crease shadow inside finished V
      if (foldPath) {
        const foldIn = easeOutCubic(range(sec, 1.48, 2.15));
        const active = foldIn > 0.002;
        setVisible(foldPath, 'fd:v', active);
        setAttr(foldPath, 'fd:op', 'opacity', (foldIn * 0.48).toFixed(3));
      }

      // 5) Right emerald-to-lime ribbon: unrolls upward cleanly from vertex 1.44s..1.98s, settles by 2.40s
      if (rightGroup && rightClipRect) {
        const rOpacity = sec < 1.44 ? 0 : clamp01(range(sec, 1.44, 1.56));
        const active = rOpacity > 0.002;
        setVisible(rightGroup, 'rg:v', active);
        if (active) {
          const rDraw = easeOutQuart(range(sec, 1.44, 1.98));
          const rSettle = easeInOutCubic(range(sec, 1.48, 2.4));
          const clipH = 74 * rDraw;
          const clipY = 108 - clipH;
          const offsetY = (1 - rSettle) * -5.5;
          const offsetX = (1 - rSettle) * 4.0;

          setAttr(rightGroup, 'rg:op', 'opacity', rOpacity.toFixed(3));
          setAttr(rightGroup, 'rg:tf', 'transform', `translate(${offsetX.toFixed(2)} ${offsetY.toFixed(2)})`);
          setAttr(rightClipRect, 'rc:y', 'y', clipY.toFixed(2));
          setAttr(rightClipRect, 'rc:h', 'height', clipH.toFixed(2));
        } else {
          setAttr(rightGroup, 'rg:op', 'opacity', '0');
        }
      }

      // 6) Seamless curved lime right whip: delicate ribbon arcing off top-right edge through 2.46s
      if (whipGroup && whipGlow && whipPath && whipLen > 0) {
        const wOp =
          sec < 1.46
            ? 0
            : sec < 2.28
              ? clamp01(range(sec, 1.46, 1.56))
              : 1 - easeInOutCubic(range(sec, 2.28, 2.46));
        const active = wOp > 0.002;
        setVisible(whipGroup, 'wg:v', active);
        if (active) {
          const wStartU = interpolateAnchors(sec, [
            [1.46, 0.0],
            [2.05, 0.0],
            [2.25, 0.14],
            [2.38, 0.56],
            [2.46, 1.0]
          ]);
          const wEndU = interpolateAnchors(sec, [
            [1.46, 0.0],
            [1.58, 0.72],
            [1.7, 1.0],
            [2.46, 1.0]
          ]);
          const wStart = wStartU * whipLen;
          const wSeg = Math.max(0, wEndU * whipLen - wStart);
          const wWidth = interpolateAnchors(sec, [
            [1.46, 1.8],
            [1.75, 2.4],
            [2.0, 2.1],
            [2.25, 1.8],
            [2.46, 0.9]
          ]);

          setDash(whipGlow, 'wgl', wSeg, -wStart, whipLen);
          setAttr(whipGlow, 'wgl:sw', 'stroke-width', (wWidth * 1.9).toFixed(2));

          setDash(whipPath, 'wp', wSeg, -wStart, whipLen);
          setAttr(whipPath, 'wp:sw', 'stroke-width', wWidth.toFixed(2));

          setAttr(whipGroup, 'wg:op', 'opacity', wOp.toFixed(3));
          const tuck = easeInOutCubic(range(sec, 2.12, 2.46));
          setAttr(
            whipGroup,
            'wg:tf',
            'transform',
            `translate(${(-tuck * 7.5).toFixed(2)} ${(tuck * 4.5).toFixed(2)})`
          );
        } else {
          setAttr(whipGroup, 'wg:op', 'opacity', '0');
        }
      }

      // 7) Wordmark "Velmurugan Capital": ~46% soft white under the low loop at 2.00s, crisp white by 2.30s
      if (wordmark) {
        const wEase = easeInOutCubic(range(sec, 1.72, 2.3));
        const active = wEase > 0.002;
        setVisible(wordmark, 'wm:v', active);
        if (active) {
          const wy = (1 - wEase) * 3;
          setAttr(wordmark, 'wm:op', 'opacity', wEase.toFixed(3));
          setAttr(wordmark, 'wm:tf', 'transform', `translate(0 ${wy.toFixed(2)})`);
        } else {
          setAttr(wordmark, 'wm:op', 'opacity', '0');
        }
      }

      // 8) Thin blue-to-lime gradient rule expanding cleanly underneath wordmark ~2.08s..2.52s
      if (rule) {
        const rEase = easeOutQuart(range(sec, 2.08, 2.52));
        const active = rEase > 0.02;
        setVisible(rule, 'rl:v', active);
        if (active) {
          const rw = 74 * rEase;
          const rx = 160 - rw / 2;
          setAttr(rule, 'rl:x', 'x', rx.toFixed(2));
          setAttr(rule, 'rl:w', 'width', rw.toFixed(2));
          setAttr(rule, 'rl:op', 'opacity', '1');
        } else {
          setAttr(rule, 'rl:op', 'opacity', '0');
        }
      }

      // 9) Broad glossy specular sheen gliding across finished V from 2.68s..3.64s
      //    (peaking strongly across right lime arm and bottom fold around 3.25s!)
      if (sheenRect) {
        const sProgress = range(sec, 2.68, 3.64);
        const active = sProgress > 0 && sProgress < 1;
        setVisible(sheenRect, 'sh:v', active);
        if (active) {
          const sx = 86 + sProgress * 144;
          const sOp = Math.sin(sProgress * Math.PI) * 0.85;
          setAttr(sheenRect, 'sh:x', 'x', sx.toFixed(2));
          setAttr(sheenRect, 'sh:op', 'opacity', sOp.toFixed(3));
        } else {
          setAttr(sheenRect, 'sh:op', 'opacity', '0');
        }
      }
    };

    // Paint blank initial state synchronously before first rAF (zero flash!)
    renderAt(0);

    // Anchor timeline to the FIRST rAF callback timestamp so cold-load work before
    // frame 1 never causes the intro to skip or jump past the opening blue tracer.
    let startTime: number | null = null;
    let hiddenAt: number | null = null;
    let frameId = 0;
    let settledEmitted = false;
    let exitTimer: number | null = null;
    let doneTimer: number | null = null;
    let disposed = false;

    const scheduleExitTimers = (elapsedMs: number) => {
      if (exitTimer !== null) window.clearTimeout(exitTimer);
      if (doneTimer !== null) window.clearTimeout(doneTimer);
      const toExit = Math.max(0, SPLASH_HOLD_MS - elapsedMs);
      const toDone = Math.max(0, SPLASH_HOLD_MS + SPLASH_FADE_MS - elapsedMs);
      exitTimer = window.setTimeout(() => {
        if (disposed) return;
        setPhase('exit');
      }, toExit);
      doneTimer = window.setTimeout(() => {
        if (disposed) return;
        setPhase('done');
      }, toDone);
    };

    const onVisibilityChange = () => {
      if (document.hidden) {
        if (hiddenAt === null) hiddenAt = performance.now();
        if (exitTimer !== null) window.clearTimeout(exitTimer);
        if (doneTimer !== null) window.clearTimeout(doneTimer);
      } else if (hiddenAt !== null) {
        const delta = performance.now() - hiddenAt;
        hiddenAt = null;
        if (startTime !== null && delta > 0) {
          startTime += delta;
          scheduleExitTimers(performance.now() - startTime);
        }
      }
    };
    document.addEventListener('visibilitychange', onVisibilityChange);

    const tick = (now: number) => {
      if (disposed) return;
      if (document.hidden) {
        frameId = window.requestAnimationFrame(tick);
        return;
      }
      if (startTime === null) {
        startTime = now;
        scheduleExitTimers(0);
      }
      const elapsedMs = Math.max(0, now - startTime);
      renderAt(elapsedMs / 1000);

      if (elapsedMs >= SPLASH_SETTLED_MS) {
        if (!settledEmitted) {
          settledEmitted = true;
          // Signal main.tsx to mount App during the calm final hold (1.3s before fade)
          window.dispatchEvent(new CustomEvent('vc:splash-settled'));
        }
        // Stop rAF loop once all SVG motion has settled cleanly; timers drive exit/unmount
        frameId = 0;
        return;
      }
      frameId = window.requestAnimationFrame(tick);
    };

    frameId = window.requestAnimationFrame(tick);
    return () => {
      disposed = true;
      document.removeEventListener('visibilitychange', onVisibilityChange);
      if (frameId) window.cancelAnimationFrame(frameId);
      if (exitTimer !== null) window.clearTimeout(exitTimer);
      if (doneTimer !== null) window.clearTimeout(doneTimer);
    };
  }, []);

  useEffect(() => {
    if (phase === 'done') window.dispatchEvent(new Event('vc:splash-finished'));
  }, [phase]);

  if (phase === 'done') return null;

  return (
    <div
      className={'vc-splash' + (phase === 'exit' ? ' is-exiting' : '')}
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
          <linearGradient id="vcTracerBlueGrad" x1="58" y1="0" x2="178" y2="162" gradientUnits="userSpaceOnUse">
            <stop offset="0%" stopColor="#1464F2" stopOpacity="0.56" />
            <stop offset="28%" stopColor="#1F88FF" stopOpacity="0.9" />
            <stop offset="68%" stopColor="#3CCEFF" stopOpacity="1" />
            <stop offset="100%" stopColor="#8CF2FF" stopOpacity="1" />
          </linearGradient>

          <linearGradient id="vcTracerExitGrad" x1="158" y1="156" x2="226" y2="28" gradientUnits="userSpaceOnUse">
            <stop offset="0%" stopColor="#2EE2D8" stopOpacity="0.92" />
            <stop offset="48%" stopColor="#5CF09C" stopOpacity="1" />
            <stop offset="100%" stopColor="#CFFF48" stopOpacity="1" />
          </linearGradient>

          <linearGradient id="vcLoopGrad" x1="130" y1="146" x2="210" y2="72" gradientUnits="userSpaceOnUse">
            <stop offset="0%" stopColor="#0AA6C2" />
            <stop offset="32%" stopColor="#12C4A0" />
            <stop offset="68%" stopColor="#3EDD88" />
            <stop offset="100%" stopColor="#94EB4E" />
          </linearGradient>

          <linearGradient id="vcLoopEdgeGrad" x1="130" y1="148" x2="208" y2="72" gradientUnits="userSpaceOnUse">
            <stop offset="0%" stopColor="#72F7E8" stopOpacity="0.85" />
            <stop offset="55%" stopColor="#96FFBE" stopOpacity="0.7" />
            <stop offset="100%" stopColor="#EEFF94" stopOpacity="0.55" />
          </linearGradient>

          <linearGradient id="vcWhipGrad" x1="188" y1="106" x2="216" y2="28" gradientUnits="userSpaceOnUse">
            <stop offset="0%" stopColor="#58DD78" />
            <stop offset="52%" stopColor="#A6ED49" />
            <stop offset="100%" stopColor="#E4FF68" />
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
            <stop offset="44%" stopColor="#EEFBFF" stopOpacity="0.92" />
            <stop offset="60%" stopColor="#FFFFFF" stopOpacity="0.72" />
            <stop offset="100%" stopColor="#FFFFFF" stopOpacity="0" />
          </linearGradient>

          <radialGradient id="vcTracerTipHalo" cx="50%" cy="50%" r="50%">
            <stop offset="0%" stopColor="#FFFFFF" stopOpacity="0.95" />
            <stop offset="38%" stopColor="#5BE8FF" stopOpacity="0.58" />
            <stop offset="100%" stopColor="#1558C9" stopOpacity="0" />
          </radialGradient>

          <clipPath id="vcLeftClip">
            <rect ref={leftClipRectRef} x="95" y="40" width="90" height="0" />
          </clipPath>

          <clipPath id="vcRightClip">
            <rect ref={rightClipRectRef} x="140" y="110" width="90" height="0" />
          </clipPath>

          <clipPath id="vcFinishedVClip">
            <path d={FULL_V_CLIP_D} />
          </clipPath>
        </defs>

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

        {/* Subtle glossy specular highlight sweeping across completed V (2.68s–3.64s) */}
        <g clipPath="url(#vcFinishedVClip)">
          <rect
            ref={sheenRectRef}
            x="86"
            y="34"
            width="52"
            height="82"
            fill="url(#vcSheenSweepGrad)"
            transform="skewX(-22)"
            opacity="0"
          />
        </g>

        {/* Upright real SVG wordmark behind the lingering low teal loop at ~2.00s */}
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

        {/* Single clean lower cyan/emerald looping ribbon keeping low through 2.00s */}
        <g ref={loopGroupRef} opacity="0">
          <path
            ref={loopPathRef}
            d={LOWER_LOOP_PATH_D}
            stroke="url(#vcLoopGrad)"
            strokeWidth="8.6"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
          <path
            ref={loopEdgeRef}
            d={LOWER_LOOP_PATH_D}
            stroke="url(#vcLoopEdgeGrad)"
            strokeWidth="2.0"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </g>

        {/* Seamless curved lime right whip arcing off top-right edge through 2.42s */}
        <g ref={whipGroupRef} opacity="0">
          <path
            ref={whipGlowRef}
            d={RIGHT_WHIP_PATH_D}
            stroke="url(#vcWhipGrad)"
            strokeWidth="7.0"
            strokeLinecap="round"
            strokeLinejoin="round"
            opacity="0.22"
          />
          <path
            ref={whipPathRef}
            d={RIGHT_WHIP_PATH_D}
            stroke="url(#vcWhipGrad)"
            strokeWidth="3.6"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </g>

        {/* Early electric-blue -> cyan long thin luminous tracer tail */}
        <path
          ref={tracerGlowRef}
          d={TRACER_PATH_D}
          stroke="url(#vcTracerBlueGrad)"
          strokeWidth="3.8"
          strokeLinecap="round"
          strokeLinejoin="round"
          opacity="0"
        />
        <path
          ref={tracerBaseRef}
          d={TRACER_PATH_D}
          stroke="url(#vcTracerBlueGrad)"
          strokeWidth="1.45"
          strokeLinecap="round"
          strokeLinejoin="round"
          opacity="0"
        />
        <path
          ref={tracerCoreRef}
          d={TRACER_PATH_D}
          stroke="#ECFCFF"
          strokeWidth="0.72"
          strokeLinecap="round"
          strokeLinejoin="round"
          opacity="0"
        />

        {/* Cyan -> mint -> lime up-right tracer continuation (no stray line across V) */}
        <path
          ref={tracerExitGlowRef}
          d={TRACER_EXIT_PATH_D}
          stroke="url(#vcTracerExitGrad)"
          strokeWidth="4.0"
          strokeLinecap="round"
          strokeLinejoin="round"
          opacity="0"
        />
        <path
          ref={tracerExitCoreRef}
          d={TRACER_EXIT_PATH_D}
          stroke="#E8FFF6"
          strokeWidth="1.35"
          strokeLinecap="round"
          strokeLinejoin="round"
          opacity="0"
        />

        {/* Luminous head spark following the active tracer tip */}
        <g ref={tracerHeadRef} opacity="0">
          <circle ref={tracerHaloRef} cx="0" cy="0" r="4.6" fill="url(#vcTracerTipHalo)" />
          <circle cx="0" cy="0" r="1.0" fill="#FFFFFF" />
        </g>
      </svg>
    </div>
  );
}
