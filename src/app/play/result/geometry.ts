import type { ClickStat, RunAnalysis } from '../../../stats';
import { isSwitchDrill, type DrillId } from '../../../sim';
import type { LegendItem } from '../../components/Legend';

// Pure geometry for the result view's run graph and hit map: scales, ticks, running averages, curves, clipping.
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

/** Whether the result shows a hit map: the clicking drills; not tracking or the switching drills, which hold rather than click. */
export function hasHitMap(drill: DrillId): boolean {
  return drill !== 'tracking' && !isSwitchDrill(drill);
}

export type GraphKind = 'rate' | 'flick' | 'tracking' | 'score';

export interface GraphModel {
  /** rate: kills per second (gridshot, precision, switchtrack, switchflick); flick: each flick's time in ms (flicks); tracking: on-target %; score: points so far (clusters). */
  kind: GraphKind;
  /** The y axis label. */
  label: string;
  /** Seconds the x axis spans: 0 to the run's end. */
  endS: number;
  /** The main line, x in seconds: the running average so far (see graphModel). */
  main: Pt[];
  /** The raw values the average is made of (per second, or per flick), drawn dim under the main line. */
  raw: Pt[];
  /** Seconds joined into each per-second point (1 up to MAX_POINTS buckets; see groupSize). */
  group: number;
  /** Point markers on the main line. */
  dots: boolean;
  /** Buckets with misses: centre (s) and the count. Empty for tracking. */
  misses: { x: number; n: number }[];
  yMax: number;
  yTicks: number[];
  xTicks: number[];
}

const LABELS: Record<GraphKind, string> = { rate: 'kills/s', flick: 'flick ms', tracking: 'on target %', score: 'score' };

/**
 * What the run graph plots, named: the running `average` (the blue line), the dim raw values under it
 * (`every second`, `every 2 s` where seconds are joined, or `each flick` for flicks) and, when the model has misses, the `miss` crosses.
 * Empty without a drawn raw line (clusters plots one line, its score so far; a one-second run a level line).
 */
export function runGraphLegend(m: GraphModel, drill: DrillId): LegendItem[] {
  if (m.raw.length < 2) return [];
  const each = m.group === 1 ? 'every second' : `every ${m.group} s`;
  const items: LegendItem[] = [
    { name: 'average', mark: 'line' },
    { name: drill === 'flicks' ? 'each flick' : each, mark: 'raw' },
  ];
  if (m.misses.length > 0) items.push({ name: 'miss', mark: 'miss' });
  return items;
}

/** At most this many points on a per-second graph: longer runs join neighbouring seconds. */
export const MAX_POINTS = 30;
/** Dots on a per-second line up to this many seconds; on the flick line up to this many flicks. */
const MAX_SECOND_DOTS = 20;
const MAX_FLICK_DOTS = 30;

/** Seconds per graph point for `n` one-second buckets: 1 up to MAX_POINTS, then enough to stay within it. */
export function groupSize(n: number): number {
  return Math.max(1, Math.ceil(n / MAX_POINTS));
}

/**
 * Flicks: each flick's time (from its target's appearance to the hit, ms) at the time of the hit:
 * the kills' `flickMs`, so the opening centre hit, which is no flick, is left out (see RunAnalysis).
 */
export function flickPoints(a: RunAnalysis): Pt[] {
  const out: Pt[] = [];
  for (const k of a.kills) if (k.flickMs !== null) out.push({ x: k.t / 1000, y: k.flickMs });
  return out;
}

/** The flick axis covers at least this much, so a run with no or one flick has a sensible scale. */
const FLICK_MIN_TOP = 500;

/**
 * Top of the flick axis: the larger of 1.2 x the 90th percentile flick and the highest running
 * average, at least FLICK_MIN_TOP, so one long idle gap does not flatten the rest.
 */
export function flickTop(times: readonly number[], running: readonly number[]): number {
  let top = FLICK_MIN_TOP;
  if (times.length > 0) {
    const sorted = [...times].sort((x, y) => x - y);
    const p90 = sorted[Math.min(sorted.length - 1, Math.ceil(0.9 * sorted.length) - 1)];
    top = Math.max(top, 1.2 * p90);
  }
  for (const v of running) if (v > top) top = v;
  return top;
}

/**
 * The run graph's data in axis units, Monkeytype's way: the main line is the running average so far,
 * the raw values sit under it, so the last point of the main line is the run's own number.
 * - gridshot, precision, switchflick, switchtrack (its kills): at the end of each second, hits so far /
 *   seconds so far (main) and that second's hits per second (raw). The last main point is kills/s.
 * - flicks: at each flick (see flickPoints), the mean flick time so far (main) and that flick's
 *   time (raw). The last main point is the flick time. Lower is better; the axis still starts at 0
 *   and is capped (see flickTop): a raw flick above the cap is drawn at the top edge.
 * - tracking: at the end of each second, on-target % so far (main) and that second's % (raw), y
 *   fixed 0..100. The last main point is the run's on-target %.
 * - clusters: the score so far (the seconds' score changes added up) at 0 and at the end of each
 *   second, no raw line: it rises with hits and drains with time. The last main point is the score.
 * Per-second graphs of runs longer than MAX_POINTS seconds join neighbouring seconds into one point
 * (rates over the joined time), so a low count per second does not read as noise between whole
 * numbers. Misses (clicking drills) sit at the centre of their second, or joined group.
 * The x axis covers at least a second: a run that ended at once has empty lines (no seconds) or a
 * short level line (under half a second) on it.
 */
export function graphModel(a: RunAnalysis): GraphModel {
  const kind: GraphKind = a.drill === 'tracking' ? 'tracking' : a.drill === 'flicks' ? 'flick' : a.drill === 'clusters' ? 'score' : 'rate';
  const tracking = kind === 'tracking';
  // The x axis covers at least a second (or the planned length, if shorter), so a run that ended
  // at once still gets a readable axis.
  const runS = a.endedAtMs > 0 ? a.endedAtMs / 1000 : 0;
  const endS = Math.max(runS, a.durationMs > 0 ? Math.min(1, a.durationMs / 1000) : 1);
  const perSecond: Pt[] = [];
  const running: Pt[] = [];
  const misses: { x: number; n: number }[] = [];
  const g = groupSize(a.seconds.length);
  const points: Pt[] = [];
  let msSoFar = 0;
  let hitsSoFar = 0;
  let onSoFar = 0;
  let scoreSoFar = 0;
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
      scoreSoFar += s.scoreDelta;
    }
    msSoFar += ms;
    hitsSoFar += hits;
    onSoFar += on;
    const x = (part[0].startMs + ms) / 1000;
    perSecond.push({ x, y: ms <= 0 ? 0 : tracking ? on / ms : (hits * 1000) / ms });
    running.push({ x, y: msSoFar <= 0 ? 0 : tracking ? onSoFar / msSoFar : (hitsSoFar * 1000) / msSoFar });
    points.push({ x, y: scoreSoFar });
    if (!tracking && miss > 0) misses.push({ x: (part[0].startMs + ms / 2) / 1000, n: miss });
  }

  let main: Pt[];
  let raw: Pt[];
  let dots: boolean;
  if (kind === 'flick') {
    raw = flickPoints(a);
    let sum = 0;
    main = raw.map((p, i) => {
      sum += p.y;
      return { x: p.x, y: sum / (i + 1) };
    });
    dots = main.length <= MAX_FLICK_DOTS;
  } else if (kind === 'score') {
    main = points.length === 0 ? [] : [{ x: 0, y: 0 }, ...points];
    raw = [];
    dots = a.seconds.length > 1 && a.seconds.length <= MAX_SECOND_DOTS;
  } else {
    main = running;
    raw = perSecond;
    dots = a.seconds.length > 1 && a.seconds.length <= MAX_SECOND_DOTS;
    // One bucket: a level line across the run rather than a lone point.
    if (main.length === 1) {
      main = [{ x: 0, y: main[0].y }, { x: runS, y: main[0].y }];
      raw = [];
    }
  }
  let top = 0;
  for (const p of main) if (p.y > top) top = p.y;
  for (const p of raw) if (p.y > top) top = p.y;
  if (kind === 'flick') top = flickTop(raw.map((p) => p.y), main.map((p) => p.y));
  const y = tracking ? { max: 100, ticks: [0, 50, 100] } : yAxis(top);
  if (kind === 'flick') raw = raw.map((p) => (p.y > y.max ? { x: p.x, y: y.max } : p));
  return { kind, label: LABELS[kind], group: g, endS, main, raw, dots, misses, yMax: y.max, yTicks: y.ticks, xTicks: xTicks(endS) };
}

/**
 * Tangents for a monotone cubic through the points (Fritsch-Carlson): zero at a local extreme or a
 * flat step, otherwise the mean of the neighbouring secant slopes, scaled down where needed so each
 * piece stays monotone. The curve then never leaves the range of the two points it joins. Points
 * must have strictly increasing x; equal x is treated as a flat step.
 */
export function monotoneTangents(xs: readonly number[], ys: readonly number[]): number[] {
  const n = xs.length;
  const t = new Array<number>(n).fill(0);
  if (n < 2) return t;
  const m: number[] = [];
  for (let k = 0; k < n - 1; k++) {
    const h = xs[k + 1] - xs[k];
    m.push(h > 0 ? (ys[k + 1] - ys[k]) / h : 0);
  }
  t[0] = m[0];
  t[n - 1] = m[n - 2];
  for (let k = 1; k < n - 1; k++) t[k] = m[k - 1] * m[k] <= 0 ? 0 : (m[k - 1] + m[k]) / 2;
  for (let k = 0; k < n - 1; k++) {
    if (m[k] === 0) {
      t[k] = 0;
      t[k + 1] = 0;
      continue;
    }
    const al = t[k] / m[k];
    const be = t[k + 1] / m[k];
    // A tangent pointing against the secant (possible at the ends) would overshoot: flatten it.
    if (al < 0) t[k] = 0;
    if (be < 0) t[k + 1] = 0;
    const s = al * al + be * be;
    if (s > 9) {
      const tau = 3 / Math.sqrt(s);
      t[k] = tau * al * m[k];
      t[k + 1] = tau * be * m[k];
    }
  }
  return t;
}

/** A smooth monotone curve (cubic Béziers) through the mapped points; a straight line for two, empty for none. */
export function curvePath(pts: readonly Pt[], sx: (v: number) => number, sy: (v: number) => number): string {
  if (pts.length === 0) return '';
  const xs = pts.map((p) => sx(p.x));
  const ys = pts.map((p) => sy(p.y));
  const t = monotoneTangents(xs, ys);
  let d = `M${round2(xs[0])} ${round2(ys[0])}`;
  for (let k = 0; k < xs.length - 1; k++) {
    const h = (xs[k + 1] - xs[k]) / 3;
    d += `C${round2(xs[k] + h)} ${round2(ys[k] + t[k] * h)} ${round2(xs[k + 1] - h)} ${round2(ys[k + 1] - t[k + 1] * h)} ${round2(xs[k + 1])} ${round2(ys[k + 1])}`;
  }
  return d;
}

/** The area under the curve down to `base` (a y in output units), closed; empty for fewer than 2 points. */
export function areaPath(pts: readonly Pt[], sx: (v: number) => number, sy: (v: number) => number, base: number): string {
  if (pts.length < 2) return '';
  return `${curvePath(pts, sx, sy)}L${round2(sx(pts[pts.length - 1].x))} ${round2(base)}L${round2(sx(pts[0].x))} ${round2(base)}Z`;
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

/**
 * Hit-map dots: clicks with a normalised offset, misses (and any hits) beyond the plot pulled to its edge.
 * `skipFirstHit` leaves out the first hit (flicks' opening centre hit, which is no flick), so the dots
 * are the same hits the bias cross and the error are computed from.
 */
export function mapDots(clicks: readonly ClickStat[], skipFirstHit = false): MapDot[] {
  const out: MapDot[] = [];
  let skip = skipFirstHit;
  for (const c of clicks) {
    if (skip && c.hit) {
      skip = false;
      continue;
    }
    if (c.nx === null || c.ny === null || !Number.isFinite(c.nx) || !Number.isFinite(c.ny)) continue;
    const p = clipToBox(c.nx, c.ny, HITMAP_EDGE);
    out.push({ x: p.x, y: p.y, hit: c.hit, clipped: p.clipped });
  }
  return out;
}

/** A step's sparkline: the graph's main line in a w x h box (no axes), `pad` px in from the edges; empty without points. */
export function sparkPath(a: RunAnalysis, w: number, h: number, pad = 2): string {
  const m = graphModel(a);
  if (m.main.length === 0) return '';
  return curvePath(m.main, linear(0, m.endS, pad, w - pad), linear(0, m.yMax, h - pad, pad));
}
