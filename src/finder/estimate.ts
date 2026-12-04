import { throughputOf } from '../sim/fitts';
import { mulberry32 } from '../sim/rng';
import { summarise, type FlickDiagnostics } from './diagnostics';
import { BAD_BLOCK_WEIGHT, Fitter, flagBlocks, type Coeffs } from './fit';
import { CM360_MAX, CM360_MIN, type NextFrom } from './plan';

/** Bootstrap refits per estimate. */
export const REFITS = 1000;
/** The range: these percentiles over every refit's position (an 80% range); the estimate is the 50th. */
export const RANGE_LOW = 0.1;
export const RANGE_MID = 0.5;
export const RANGE_HIGH = 0.9;
/** A range reaching more than this fraction above or below the 50th percentile is a flat result. */
export const FLAT_SPREAD = 0.25;
/** A found result also needs at least this share of refits peaking inside the tested range; else flat. */
export const FOUND_IN_RANGE = 0.95;

/** What the estimate needs of a block: its sens, its place in its session, and its flicks in play order. */
export interface FinderBlockData {
  /** Place in its session's play order, from 0. */
  index: number;
  cm360: number;
  /** The leading flicks left out of the score. */
  unscored: number;
  distanceDeg: ArrayLike<number>;
  mtMs: ArrayLike<number>;
  errDeg: ArrayLike<number>;
  /** 1 hit, 0 miss. */
  hit: ArrayLike<number>;
  /** Diagnostics of the scored flicks, if kept (the per-sens rows use them). */
  diag?: readonly FlickDiagnostics[];
}

export interface FinderSessionData {
  blocks: readonly FinderBlockData[];
}

export interface BlockScore {
  session: number;
  index: number;
  cm360: number;
  /** Effective throughput over the scored flicks, bits/s. */
  throughput: number;
  missShare: number;
  flagged: boolean;
  weight: number;
}

export type FinderState = 'found' | 'edge' | 'flat';
export type EdgeSide = 'slower' | 'faster';

/** The result read from the refits' positions (see `classify`). */
export interface Classified {
  state: FinderState;
  /** Which end the best lies past, for an edge result. Slower is more cm/360. */
  edge: EdgeSide | null;
  /** cm/360: the bootstrap 50th percentile (found, flat), or the tested value at the edge (edge). */
  cm360: number;
  /** The 80% range, cm/360. An end whose percentile is past an edge is the tested bound, marked open. */
  low: number;
  high: number;
  lowOpen: boolean;
  highOpen: boolean;
  /**
   * Whether `continue` can run: false only for an edge already at CM360_MIN or CM360_MAX, where a
   * shifted session could test nothing further out.
   */
  canContinue: boolean;
}

export interface FinderEstimate extends Classified {
  refits: number;
  /** Refits that peaked within the tested range, and those past each end. */
  inRange: number;
  slower: number;
  faster: number;
  /** The lowest and highest cm/360 tested over the pooled sessions. */
  testedMin: number;
  testedMax: number;
  /** The fit on the data as played (not used for the state); x = ln(cm/360) - xMean, blockIndex - indexMean. vertexCm is NaN unless a < 0. */
  fit: { a: number; b: number; d: number; offsets: number[]; xMean: number; indexMean: number; vertexCm: number };
  blocks: BlockScore[];
  /** Where the next session centres (see nextPlan). */
  next: NextFrom;
}

export interface SensRow {
  cm360: number;
  blocks: number;
  /** Mean of its blocks' throughputs, bits/s. */
  throughput: number;
  corrections: number;
  overshootShare: number;
  /** Median click speed of its flicks, deg/s. */
  clickSpeed: number;
  settleMs: number;
  /** How many of its blocks are flagged. */
  flagged: number;
  /** The highest throughput row. */
  best: boolean;
}

function scoredCount(b: FinderBlockData): number {
  return Math.max(0, b.distanceDeg.length - Math.max(0, b.unscored));
}

/** Each block's throughput, miss share and flag, sessions in the order given, blocks in each session's order. */
export function blockScores(sessions: readonly FinderSessionData[]): BlockScore[] {
  const out: BlockScore[] = [];
  sessions.forEach((s, si) => {
    for (const b of s.blocks) {
      const k = Math.min(Math.max(0, b.unscored), b.distanceDeg.length);
      const m = scoredCount(b);
      let miss = 0;
      for (let i = k; i < b.hit.length; i++) if (b.hit[i] === 0) miss++;
      const dist = Float64Array.from(b.distanceDeg).subarray(k);
      const mt = Float64Array.from(b.mtMs).subarray(k);
      const err = Float64Array.from(b.errDeg).subarray(k);
      out.push({ session: si, index: b.index, cm360: b.cm360, throughput: throughputOf(m, dist, mt, err), missShare: m === 0 ? 1 : miss / m, flagged: false, weight: 1 });
    }
  });
  if (out.length === 0) return out;
  const flags = flagBlocks(
    out.map((b) => Math.log(b.cm360)), out.map((b) => b.session), out.map((b) => b.index), out.map((b) => b.throughput), out.map((b) => b.missShare), sessions.length,
  );
  out.forEach((b, i) => {
    b.flagged = flags[i];
    b.weight = flags[i] ? BAD_BLOCK_WEIGHT : 1;
  });
  return out;
}

/**
 * The q-quantile of the first n values of `a`, sorted in place, by linear interpolation between order
 * statistics. Edge refits are -Infinity and +Infinity: a quantile on one, or between one and a finite
 * position, is past that edge.
 */
export function percentile(a: Float64Array, q: number, n = a.length): number {
  const s = a.subarray(0, n).sort();
  if (n === 0) return NaN;
  const pos = q * (n - 1);
  const lo = Math.floor(pos);
  const hi = Math.min(lo + 1, n - 1);
  const f = pos - lo;
  if (f === 0 || s[lo] === s[hi]) return s[lo];
  if (s[lo] === -Infinity) return -Infinity;
  if (s[hi] === Infinity) return Infinity;
  return s[lo] + (s[hi] - s[lo]) * f;
}

/**
 * The result from every refit's position, in cm/360: its in-range peak, or +Infinity past the slow
 * edge, -Infinity past the fast edge. `positions` is sorted in place. In order:
 * - edge: the 50th percentile is past an edge (that side; the value is the tested end);
 * - flat: the 10th or 90th percentile is past an edge, or the 10th-90th range reaches more than
 *   FLAT_SPREAD beyond the 50th either way;
 * - found: otherwise, provided at least FOUND_IN_RANGE of refits peak inside the tested range (else
 *   flat); the value is the 50th percentile.
 */
export function classify(positions: Float64Array, testedMin: number, testedMax: number): Classified {
  const n = positions.length;
  const p10 = percentile(positions, RANGE_LOW, n);
  const p50 = percentile(positions, RANGE_MID, n);
  const p90 = percentile(positions, RANGE_HIGH, n);
  const lowOpen = p10 === -Infinity;
  const highOpen = p90 === Infinity;
  const low = lowOpen ? testedMin : p10 === Infinity ? testedMax : p10;
  const high = highOpen ? testedMax : p90 === -Infinity ? testedMin : p90;
  if (p50 === Infinity || p50 === -Infinity) {
    const edge: EdgeSide = p50 === Infinity ? 'slower' : 'faster';
    const cm360 = edge === 'slower' ? testedMax : testedMin;
    const atBound = edge === 'slower' ? cm360 >= CM360_MAX * (1 - 1e-9) : cm360 <= CM360_MIN * (1 + 1e-9);
    return { state: 'edge', edge, cm360, low, high, lowOpen: lowOpen || p10 === Infinity, highOpen: highOpen || p90 === -Infinity, canContinue: !atBound };
  }
  let inside = 0;
  for (let i = 0; i < n; i++) if (Number.isFinite(positions[i])) inside++;
  const wide = lowOpen || highOpen || p90 > p50 * (1 + FLAT_SPREAD) || p10 < p50 * (1 - FLAT_SPREAD) || inside < FOUND_IN_RANGE * n;
  return { state: wide ? 'flat' : 'found', edge: null, cm360: p50, low, high, lowOpen, highOpen, canContinue: true };
}

/** Classifies a fit: its in-range peak's ln(cm/360), or which end the best lies at. */
function peakOf(f: Fitter, c: Coeffs): number | EdgeSide {
  const v = f.vertex(c);
  if (v >= f.xMin && v <= f.xMax) return v;
  // No peak in range: the better end of the curve (drift and offsets are the same at both ends).
  const lo = f.xMin - f.xMean;
  const hi = f.xMax - f.xMean;
  return c.a * lo * lo + c.b * lo > c.a * hi * hi + c.b * hi ? 'faster' : 'slower';
}

/**
 * The sens estimate over every given (completed) session, pooled with an offset per session:
 * - the fit on the blocks as played (bad blocks at half weight);
 * - REFITS bootstrap refits, each resampling every block's scored flicks with replacement,
 *   recomputing its throughput and refitting with the same weights. Each refit's position is its
 *   peak when a < 0 and the peak is in the tested range, else past the end its curve is higher at;
 * - the state, value and 80% range from the percentiles of every position (`classify`).
 * Seeded and deterministic. Null when there are no blocks or the fit cannot be solved.
 */
export function estimate(sessions: readonly FinderSessionData[], opts: { seed?: number; refits?: number } = {}): FinderEstimate | null {
  const { seed = 1 } = opts;
  const refits = Math.max(1, Math.floor(opts.refits ?? REFITS));
  const blocks: FinderBlockData[] = [];
  const sess: number[] = [];
  sessions.forEach((s, si) => {
    for (const b of s.blocks) {
      blocks.push(b);
      sess.push(si);
    }
  });
  const n = blocks.length;
  if (n === 0) return null;
  const scores = blockScores(sessions);
  const x = blocks.map((b) => Math.log(b.cm360));
  const fitter = new Fitter(x, sess, blocks.map((b) => b.index), scores.map((b) => b.weight), sessions.length);
  const main: Coeffs = { a: 0, b: 0, d: 0, offsets: new Float64Array(sessions.length) };
  if (!fitter.fit(scores.map((b) => b.throughput), main)) return null;

  // Bootstrap, into buffers sized once.
  const rng = mulberry32(seed);
  let maxM = 0;
  for (const b of blocks) maxM = Math.max(maxM, scoredCount(b));
  const offs = blocks.map((b) => Math.min(Math.max(0, b.unscored), b.distanceDeg.length));
  const ms = blocks.map(scoredCount);
  const dist = blocks.map((b) => Float64Array.from(b.distanceDeg));
  const mt = blocks.map((b) => Float64Array.from(b.mtMs));
  const err = blocks.map((b) => Float64Array.from(b.errDeg));
  const rd = new Float64Array(maxM);
  const rm = new Float64Array(maxM);
  const re = new Float64Array(maxM);
  const y = new Float64Array(n);
  const c: Coeffs = { a: 0, b: 0, d: 0, offsets: new Float64Array(sessions.length) };
  const peaks = new Float64Array(refits);
  let inRange = 0;
  let slower = 0;
  let faster = 0;
  for (let r = 0; r < refits; r++) {
    for (let i = 0; i < n; i++) {
      const m = ms[i];
      const o = offs[i];
      for (let j = 0; j < m; j++) {
        const k = o + Math.floor(rng() * m);
        rd[j] = dist[i][k];
        rm[j] = mt[i][k];
        re[j] = err[i][k];
      }
      y[i] = throughputOf(m, rd, rm, re);
    }
    fitter.fit(y, c);
    const p = peakOf(fitter, c);
    if (p === 'slower') slower++;
    else if (p === 'faster') faster++;
    else inRange++;
    peaks[r] = p === 'slower' ? Infinity : p === 'faster' ? -Infinity : Math.exp(p);
  }

  let testedMin = Infinity;
  let testedMax = -Infinity;
  for (const b of blocks) {
    testedMin = Math.min(testedMin, b.cm360);
    testedMax = Math.max(testedMax, b.cm360);
  }
  const vertex = fitter.vertex(main);
  const result = classify(peaks, testedMin, testedMax);
  return {
    ...result,
    refits,
    inRange,
    slower,
    faster,
    testedMin,
    testedMax,
    fit: { a: main.a, b: main.b, d: main.d, offsets: Array.from(main.offsets), xMean: fitter.xMean, indexMean: fitter.indexMean, vertexCm: Number.isNaN(vertex) ? NaN : Math.exp(vertex) },
    blocks: scores,
    next: result.state === 'edge' ? { state: 'edge', edge: result.edge as EdgeSide, edgeCm: result.cm360 } : { state: result.state, estimate: result.cm360 },
  };
}

/** One row per tested cm/360, ascending: mean throughput, the diagnostics of its flicks pooled, and the best (highest throughput) marked. */
export function sensRows(sessions: readonly FinderSessionData[]): SensRow[] {
  const scores = blockScores(sessions);
  const all: FinderBlockData[] = sessions.flatMap((s) => [...s.blocks]);
  const byCm = new Map<number, number[]>();
  all.forEach((b, i) => {
    const list = byCm.get(b.cm360);
    if (list) list.push(i);
    else byCm.set(b.cm360, [i]);
  });
  const rows: SensRow[] = [...byCm.entries()]
    .sort((a, b) => a[0] - b[0])
    .map(([cm, idx]) => {
      const diag = summarise(idx.flatMap((i) => [...(all[i].diag ?? [])]));
      let tp = 0;
      for (const i of idx) tp += scores[i].throughput;
      return {
        cm360: cm,
        blocks: idx.length,
        throughput: tp / idx.length,
        corrections: diag.corrections,
        overshootShare: diag.overshootShare,
        clickSpeed: diag.clickSpeed,
        settleMs: diag.settleMs,
        flagged: idx.filter((i) => scores[i].flagged).length,
        best: false,
      };
    });
  let best = -1;
  rows.forEach((r, i) => {
    if (best < 0 || r.throughput > rows[best].throughput) best = i;
  });
  if (best >= 0) rows[best].best = true;
  return rows;
}
