import type { ClickStat, RunAnalysis } from '../../../stats';

// Pure geometry for the result view's run graph and hit map: scales, ticks, smoothing, clipping.
// No DOM; the components only map these numbers to SVG.

/** A linear map from [d0, d1] onto [r0, r1]; a degenerate domain maps everything to the middle of the range. */
export function linear(d0: number, d1: number, r0: number, r1: number): (v: number) => number {
  const span = d1 - d0;
  if (!(span !== 0) || !Number.isFinite(span)) {
    const mid = (r0 + r1) / 2;
    return () => mid;
  }
  const k = (r1 - r0) / span;
  return (v) => r0 + (v - d0) * k;
}

/**
 * The y axis for a non-negative series topping out at `v`: the smallest step of 1, 2 or 5 times a
 * power of ten that covers `v` in at most four steps, and its ticks from 0. At least one step of 1.
 */
export function yAxis(v: number): { max: number; ticks: number[] } {
  const top = Number.isFinite(v) && v > 0 ? v : 0;
  let step = 1;
  if (top > 0) {
    const base = 10 ** Math.floor(Math.log10(top / 4));
    for (const m of [1, 2, 5, 10]) {
      step = m * base;
      if (step * 4 >= top) break;
    }
    if (step < 1) step = 1;
  }
  const n = Math.max(1, Math.ceil(top / step - 1e-9));
  const ticks: number[] = [];
  for (let i = 0; i <= n; i++) ticks.push(i * step);
  return { max: n * step, ticks };
}

const X_STEPS = [1, 2, 5, 10, 15, 20, 30, 60, 120, 300];

/** Whole-second ticks from 0 to at most `endS`, at most six of them. Always at least [0]. */
export function xTicks(endS: number): number[] {
  const end = Number.isFinite(endS) && endS > 0 ? endS : 0;
  const step = X_STEPS.find((s) => Math.floor(end / s + 1e-9) <= 5) ?? X_STEPS[X_STEPS.length - 1];
  const out: number[] = [];
  for (let t = 0; t <= end + 1e-9; t += step) out.push(t);
  return out;
}

/** Half-width of the smoothing window for `n` buckets: 1 up to 22 buckets, then about n/15. */
export function smoothHalf(n: number): number {
  return Math.max(1, Math.round(n / 15));
}

/** Centred moving average, the window cut at the ends (so the ends average fewer values). */
export function smooth(values: readonly number[], half: number): number[] {
  const h = Math.max(0, Math.floor(half));
  const out: number[] = [];
  for (let i = 0; i < values.length; i++) {
    const a = Math.max(0, i - h);
    const b = Math.min(values.length - 1, i + h);
    let s = 0;
    for (let j = a; j <= b; j++) s += values[j];
    out.push(s / (b - a + 1));
  }
  return out;
}

/** (x, y) pulled in along its own direction until it lies within the square |x|, |y| <= lim. */
export function clipToBox(x: number, y: number, lim: number): { x: number; y: number; clipped: boolean } {
  const m = Math.max(Math.abs(x), Math.abs(y));
  if (!(m > lim)) return { x, y, clipped: false };
  const k = lim / m;
  return { x: x * k, y: y * k, clipped: true };
}

export interface Pt {
  x: number;
  y: number;
}

export interface GraphModel {
  tracking: boolean;
  /** Seconds the x axis spans: 0 to the run's end. */
  endS: number;
  /** Bucket centres (s) against hits per second (clicking) or on-target % (tracking). */
  main: Pt[];
  /** Smoothed main line; empty when there are fewer than 4 buckets or for tracking. */
  smoothed: Pt[];
  /** Buckets with misses: centre (s) and the count. Empty for tracking. */
  misses: { x: number; n: number }[];
  yMax: number;
  yTicks: number[];
  xTicks: number[];
}

/** At most this many points on the graph: longer runs join neighbouring seconds. */
export const MAX_POINTS = 30;

/** Seconds per graph point for `n` one-second buckets: 1 up to MAX_POINTS, then enough to stay within it. */
export function groupSize(n: number): number {
  return Math.max(1, Math.ceil(n / MAX_POINTS));
}

/**
 * The run graph's data in axis units. Runs longer than MAX_POINTS seconds join neighbouring
 * seconds into one point (rates over the joined time), so a low per-second count does not read as
 * noise between two whole numbers.
 */
export function graphModel(a: RunAnalysis): GraphModel {
  const tracking = a.drill === 'tracking';
  const endS = a.endedAtMs / 1000;
  const main: Pt[] = [];
  const misses: { x: number; n: number }[] = [];
  const g = groupSize(a.seconds.length);
  for (let i = 0; i < a.seconds.length; i += g) {
    const part = a.seconds.slice(i, i + g);
    let ms = 0;
    let hits = 0;
    let miss = 0;
    let on = 0;
    for (const s of part) {
      ms += s.ms;
      hits += s.hits;
      miss += s.misses;
      on += (s.onTargetPct ?? 0) * s.ms;
    }
    const x = (part[0].startMs + ms / 2) / 1000;
    main.push({ x, y: ms <= 0 ? 0 : tracking ? on / ms : (hits * 1000) / ms });
    if (!tracking && miss > 0) misses.push({ x, n: miss });
  }
  // One bucket: a level line across the run rather than a lone point.
  if (main.length === 1) main.splice(0, 1, { x: 0, y: main[0].y }, { x: endS, y: main[0].y });
  const smoothed =
    tracking || main.length < 4
      ? []
      : smooth(
          main.map((p) => p.y),
          smoothHalf(main.length),
        ).map((y, i) => ({ x: main[i].x, y }));
  let top = 0;
  for (const p of main) if (p.y > top) top = p.y;
  const y = tracking ? { max: 100, ticks: [0, 50, 100] } : yAxis(top);
  return { tracking, endS, main, smoothed, misses, yMax: y.max, yTicks: y.ticks, xTicks: xTicks(endS) };
}

/** An SVG path through the points, mapped by sx, sy; empty for no points. */
export function linePath(pts: readonly Pt[], sx: (v: number) => number, sy: (v: number) => number): string {
  let d = '';
  for (let i = 0; i < pts.length; i++) d += `${i === 0 ? 'M' : 'L'}${round2(sx(pts[i].x))} ${round2(sy(pts[i].y))}`;
  return d;
}

/** The area under the points down to `base` (a y in output units), closed; empty for fewer than 2 points. */
export function areaPath(pts: readonly Pt[], sx: (v: number) => number, sy: (v: number) => number, base: number): string {
  if (pts.length < 2) return '';
  return `${linePath(pts, sx, sy)}L${round2(sx(pts[pts.length - 1].x))} ${round2(base)}L${round2(sx(pts[0].x))} ${round2(base)}Z`;
}

function round2(v: number): number {
  return Math.round(v * 100) / 100;
}

/** The hit map plot spans -HITMAP_SPAN..HITMAP_SPAN in target radii on both axes. */
export const HITMAP_SPAN = 2.5;
/** Dots beyond the plot are pulled in to this distance from the centre (in radii, per axis). */
export const HITMAP_EDGE = 2.38;

export interface MapDot {
  /** Normalised offset, x right, y up, clipped to the plot. */
  x: number;
  y: number;
  hit: boolean;
  clipped: boolean;
}

/** Hit-map dots: clicks with a normalised offset, misses (and any hits) beyond the plot pulled to its edge. */
export function mapDots(clicks: readonly ClickStat[]): MapDot[] {
  const out: MapDot[] = [];
  for (const c of clicks) {
    if (c.nx === null || c.ny === null || !Number.isFinite(c.nx) || !Number.isFinite(c.ny)) continue;
    const p = clipToBox(c.nx, c.ny, HITMAP_EDGE);
    out.push({ x: p.x, y: p.y, hit: c.hit, clipped: p.clipped });
  }
  return out;
}
