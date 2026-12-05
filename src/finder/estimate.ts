import { mulberry32 } from '../sim/rng';
import { summarise, type FlickDiagnostics } from './diagnostics';
import { BAD_BLOCK_WEIGHT, Fitter, flagBlocks, type Coeffs } from './fit';
import { finderThroughput } from './throughput';
import { RETURN_WEIGHT } from './trials';
import { FINDER_RULES } from './block';
import { CM360_MAX, CM360_MIN, type NextFrom } from './plan';

/** Bootstrap refits per estimate. */
export const REFITS = 1000;
/** Percentiles over every refit's position, for the edge test: past an edge means past the tested range. */
export const RANGE_LOW = 0.1;
export const RANGE_MID = 0.5;
export const RANGE_HIGH = 0.9;
/** The range is an 80% Fieller interval for the peak: the normal quantile for 10% in each tail. */
export const FIELLER_Z = 1.2816;
/** A range reaching more than this fraction above or below the estimate is a flat result. */
export const FLAT_SPREAD = 0.25;
/** A found result also needs at least this share of refits peaking inside the tested range; else flat. */
export const FOUND_IN_RANGE = 0.95;
/**
 * Rolling weights: a pooled session k places from the newest weighs SESSION_DECAY^k in the fit and in
 * every refit. 1 weighs every pooled session alike: no decay tried (0.7, 0.8, 0.9) passed the bars set
 * before the acceptance run on the simulated players (rolling.long.test.ts; the spec's "As built"), so
 * the estimate stays a rolling window of the newest POOLED_SESSIONS, equally weighted.
 */
export const SESSION_DECAY = 1;

/** The weight of each of `n` pooled sessions, oldest first: decay^(n - 1 - i), the newest 1. */
export function sessionWeights(n: number, decay = SESSION_DECAY): number[] {
  return Array.from({ length: n }, (_, i) => decay ** (n - 1 - i));
}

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
  /** False for a block stopped at its cap before all its flicks and the return from the last; such a block is left out. */
  complete?: boolean;
  /** Diagnostics of the scored flicks, if kept (the per-sens rows use them). */
  diag?: readonly FlickDiagnostics[];
  /**
   * The return after each flick, entry k after flick k. Only data with no rules version (synthetic
   * sessions) may leave it out, and such a block is scored on its flicks alone; see `usableBlock`.
   */
  returns?: { distanceDeg: ArrayLike<number>; mtMs: ArrayLike<number>; errDeg: ArrayLike<number>; hit: ArrayLike<number> };
}

/** Buffers for one block's scored flicks and returns (or a resample of them), sized once. */
interface ScoreBuffers {
  dist: Float64Array;
  mt: Float64Array;
  err: Float64Array;
  scratch: Float64Array;
  clamped: Float64Array;
}

function newBuffers(m: number): ScoreBuffers {
  const f = () => new Float64Array(m);
  return { dist: f(), mt: f(), err: f(), scratch: f(), clamped: f() };
}

/** The block has a return for every flick, in every field. */
function hasReturns(b: FinderBlockData): boolean {
  const r = b.returns;
  const n = b.distanceDeg.length;
  return r !== undefined && r.distanceDeg.length === n && r.mtMs.length === n && r.errDeg.length === n;
}

/**
 * Block `b`'s score (as `blockThroughput`: its flicks' throughput and its returns', weighted) over
 * the scored flicks `picks[0..m-1]`, each counted from the first scored one; a pick takes a flick and
 * its return together. A block without returns (synthetic data only, see `usableBlock`) scores its
 * flicks alone. Allocates nothing.
 */
function scoreBlock(b: FinderBlockData, v: ScoreBuffers, picks: Int32Array): number {
  const k = Math.min(Math.max(0, b.unscored), b.distanceDeg.length);
  const m = scoredCount(b);
  for (let j = 0; j < m; j++) {
    const i = k + picks[j];
    v.dist[j] = b.distanceDeg[i];
    v.mt[j] = b.mtMs[i];
    v.err[j] = b.errDeg[i];
  }
  const out = finderThroughput(m, v.dist, v.mt, v.err, v.scratch, v.clamped);
  if (!hasReturns(b)) return out;
  const r = b.returns!;
  for (let j = 0; j < m; j++) {
    const i = k + picks[j];
    v.dist[j] = r.distanceDeg[i];
    v.mt[j] = r.mtMs[i];
    v.err[j] = r.errDeg[i];
  }
  return (1 - RETURN_WEIGHT) * out + RETURN_WEIGHT * finderThroughput(m, v.dist, v.mt, v.err, v.scratch, v.clamped);
}

export interface FinderSessionData {
  /** FINDER_RULES when played; a session under other rules is left out. Synthetic data may omit it. */
  rules?: number;
  blocks: readonly FinderBlockData[];
}

export interface BlockScore {
  session: number;
  index: number;
  cm360: number;
  /** The block's score over its scored flicks and their returns (`blockThroughput`), bits/s. */
  throughput: number;
  missShare: number;
  flagged: boolean;
  /** Its session's weight (`sessionWeights`). */
  sessionWeight: number;
  /** Its weight in the fit: its session's weight, halved when flagged (BAD_BLOCK_WEIGHT). */
  weight: number;
}

export type FinderState = 'found' | 'edge' | 'flat';
export type EdgeSide = 'slower' | 'faster';

/** The result read from the refits' positions (see `classify`). */
export interface Classified {
  state: FinderState;
  /** Which end the best lies past, for an edge result. Slower is more cm/360. */
  edge: EdgeSide | null;
  /**
   * cm/360: the fitted peak (found; flat when the fit peaks in range), else the refits' 50th percentile
   * or the tested range's middle (flat), or the tested value at the edge (edge).
   */
  cm360: number;
  /**
   * The 80% range, cm/360: the Fieller interval for the peak. An end beyond the tested range, or a
   * range with no bound at all, shows as the tested end, marked open.
   */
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
  fit: { a: number; b: number; d: number; offsets: number[]; xMean: number; indexMean: number; vertexCm: number; vaa: number; vbb: number; vab: number };
  blocks: BlockScore[];
  /** Each pooled session's weight, oldest first (`sessionWeights`). Results stored before rolling weights lack it. */
  sessionWeights?: number[];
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

/**
 * Each block's throughput, miss share, flag and weight, sessions in the order given, blocks in each
 * session's order. `weights` gives each session's weight (every one 1 when left out).
 */
export function blockScores(sessions: readonly FinderSessionData[], weights?: readonly number[]): BlockScore[] {
  const out: BlockScore[] = [];
  sessions.forEach((s, si) => {
    for (const b of s.blocks) {
      const k = Math.min(Math.max(0, b.unscored), b.distanceDeg.length);
      const m = scoredCount(b);
      let miss = 0;
      for (let i = k; i < b.hit.length; i++) if (b.hit[i] === 0) miss++;
      const picks = new Int32Array(m);
      for (let j = 0; j < m; j++) picks[j] = j;
      const sessionWeight = weights?.[si] ?? 1;
      out.push({ session: si, index: b.index, cm360: b.cm360, throughput: scoreBlock(b, newBuffers(m), picks), missShare: m === 0 ? 1 : miss / m, flagged: false, sessionWeight, weight: sessionWeight });
    }
  });
  if (out.length === 0) return out;
  const flags = flagBlocks(
    out.map((b) => Math.log(b.cm360)), out.map((b) => b.session), out.map((b) => b.index), out.map((b) => b.throughput), out.map((b) => b.missShare), sessions.length,
  );
  out.forEach((b, i) => {
    b.flagged = flags[i];
    b.weight = (flags[i] ? BAD_BLOCK_WEIGHT : 1) * b.sessionWeight;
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

/** The fit on the data as played, and the refits' covariance of a and b (x centred on xMean). */
export interface PeakStats {
  a: number;
  b: number;
  vaa: number;
  vbb: number;
  vab: number;
  xMean: number;
}

/**
 * The 80% Fieller interval for the peak, in cm/360: every v with (b + 2av)^2 <= z^2 Var(b + 2av), the
 * peak test inverted, using the refits' covariance. Null when that set has no bounds (a is not
 * clearly away from 0); then nothing can be said about where the peak is.
 */
export function fieller(st: PeakStats, z = FIELLER_Z): { lo: number; hi: number } | null {
  const z2 = z * z;
  const A = 4 * (st.a * st.a - z2 * st.vaa);
  const B = 4 * (st.a * st.b - z2 * st.vab);
  const C = st.b * st.b - z2 * st.vbb;
  if (!(A > 0)) return null;
  const disc = Math.max(0, B * B - 4 * A * C);
  const r = Math.sqrt(disc);
  return { lo: Math.exp(st.xMean + (-B - r) / (2 * A)), hi: Math.exp(st.xMean + (-B + r) / (2 * A)) };
}

/**
 * The result. `positions` holds every refit's position in cm/360 (its in-range peak, or +Infinity past
 * the slow edge, -Infinity past the fast edge) and is sorted in place; `st` gives the Fieller range.
 * In order:
 * - edge: the refits' 50th percentile is past an edge and the opposite tail (10th for slower, 90th for
 *   faster) is not past the other edge; the value is the tested end. A 50th past an edge with the
 *   other tail open is flat: the data point both ways.
 * - found: the fit peaks (a < 0) inside the tested range, the Fieller range is bounded and inside the
 *   tested range and within FLAT_SPREAD of the peak either way, and at least FOUND_IN_RANGE of refits
 *   peak inside the tested range; the value is the fitted peak.
 * - flat: otherwise.
 */
export function classify(positions: Float64Array, testedMin: number, testedMax: number, st: PeakStats): Classified {
  const n = positions.length;
  const p10 = percentile(positions, RANGE_LOW, n);
  const p50 = percentile(positions, RANGE_MID, n);
  const p90 = percentile(positions, RANGE_HIGH, n);
  const f = fieller(st);
  const lowOpen = f === null || f.lo < testedMin;
  const highOpen = f === null || f.hi > testedMax;
  const low = lowOpen ? testedMin : Math.min(f.lo, testedMax);
  const high = highOpen ? testedMax : Math.max(f.hi, testedMin);
  const range = { low, high, lowOpen, highOpen };
  if (p50 === Infinity && p10 !== -Infinity) {
    return { state: 'edge', edge: 'slower', cm360: testedMax, ...range, canContinue: testedMax < CM360_MAX * (1 - 1e-9) };
  }
  if (p50 === -Infinity && p90 !== Infinity) {
    return { state: 'edge', edge: 'faster', cm360: testedMin, ...range, canContinue: testedMin > CM360_MIN * (1 + 1e-9) };
  }
  const v = st.a < 0 ? Math.exp(st.xMean - st.b / (2 * st.a)) : NaN;
  const peaks = v >= testedMin && v <= testedMax;
  let inside = 0;
  for (let i = 0; i < n; i++) if (Number.isFinite(positions[i])) inside++;
  const found =
    peaks && f !== null && !lowOpen && !highOpen && f.hi <= v * (1 + FLAT_SPREAD) && f.lo >= v * (1 - FLAT_SPREAD) && inside >= FOUND_IN_RANGE * n;
  const cm360 = peaks ? v : Number.isFinite(p50) ? p50 : Math.sqrt(testedMin * testedMax);
  return { state: found ? 'found' : 'flat', edge: null, cm360, ...range, canContinue: true };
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
 * Whether a block of a session under `rules` can go into a fit: complete, with at least two scored
 * flicks and a return for every flick. The returns are part of the score, and a block scored on its
 * flicks alone would sit on another scale in the same fit. Only a session with no rules version
 * (synthetic data) may hold blocks with no `returns` at all; returns that do not match the flicks are
 * never usable. The one rule for the estimate (`usableSessions`) and for what counts as a pooled
 * session (`pooledSessions`).
 */
export function usableBlock(b: FinderBlockData, rules: number | undefined): boolean {
  if (b.complete === false || scoredCount(b) < 2) return false;
  return hasReturns(b) || (rules === undefined && b.returns === undefined);
}

/**
 * What can be pooled: sessions of the current FINDER_RULES (or with none given), and in them only
 * the blocks `usableBlock` passes. Sessions left with no block are dropped.
 */
export function usableSessions(sessions: readonly FinderSessionData[]): FinderSessionData[] {
  const out: FinderSessionData[] = [];
  for (const s of sessions) {
    if (s.rules !== undefined && s.rules !== FINDER_RULES) continue;
    const blocks = s.blocks.filter((b) => usableBlock(b, s.rules));
    if (blocks.length > 0) out.push(blocks.length === s.blocks.length ? s : { ...s, blocks });
  }
  return out;
}

/**
 * The sens estimate over the given sessions (see `usableSessions`, oldest first), pooled with an offset
 * per session:
 * - the fit on the blocks as played, each block weighted by its session (`sessionWeights` with `decay`,
 *   SESSION_DECAY by default; 1 weighs every session alike) and halved when bad;
 * - REFITS bootstrap refits, each resampling every block's scored flicks with replacement (a flick
 *   and its return together), recomputing its score as the block's own is computed (winsorising the
 *   resample) and refitting with the same weights. Each
 *   refit's position is its peak when a < 0 and the peak is in the tested range, else past the end its
 *   curve is higher at; the refits also give the covariance of a and b;
 * - the state, value and 80% range (`classify`).
 * Seeded and deterministic. Null when no block is usable or the fit cannot be solved.
 */
export function estimate(
  input: readonly FinderSessionData[], opts: { seed?: number; refits?: number; decay?: number } = {},
): FinderEstimate | null {
  const { seed = 1, decay = SESSION_DECAY } = opts;
  const refits = Math.max(1, Math.floor(opts.refits ?? REFITS));
  const sessions = usableSessions(input);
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
  const weights = sessionWeights(sessions.length, decay);
  const scores = blockScores(sessions, weights);
  const x = blocks.map((b) => Math.log(b.cm360));
  const fitter = new Fitter(x, sess, blocks.map((b) => b.index), scores.map((b) => b.weight), sessions.length);
  const main: Coeffs = { a: 0, b: 0, d: 0, offsets: new Float64Array(sessions.length) };
  if (!fitter.fit(scores.map((b) => b.throughput), main)) return null;

  // Bootstrap, into buffers sized once.
  const rng = mulberry32(seed);
  let maxM = 0;
  for (const b of blocks) maxM = Math.max(maxM, scoredCount(b));
  const ms = blocks.map(scoredCount);
  const buffers = newBuffers(maxM);
  const picks = new Int32Array(maxM);
  const y = new Float64Array(n);
  const c: Coeffs = { a: 0, b: 0, d: 0, offsets: new Float64Array(sessions.length) };
  const peaks = new Float64Array(refits);
  let inRange = 0;
  let slower = 0;
  let faster = 0;
  let sa = 0;
  let sb = 0;
  let saa = 0;
  let sbb = 0;
  let sab = 0;
  for (let r = 0; r < refits; r++) {
    for (let i = 0; i < n; i++) {
      const m = ms[i];
      for (let j = 0; j < m; j++) picks[j] = Math.floor(rng() * m);
      y[i] = scoreBlock(blocks[i], buffers, picks);
    }
    fitter.fit(y, c);
    // Deviations from the main fit keep the sums well conditioned.
    const da = c.a - main.a;
    const db = c.b - main.b;
    sa += da;
    sb += db;
    saa += da * da;
    sbb += db * db;
    sab += da * db;
    const p = peakOf(fitter, c);
    if (p === 'slower') slower++;
    else if (p === 'faster') faster++;
    else inRange++;
    peaks[r] = p === 'slower' ? Infinity : p === 'faster' ? -Infinity : Math.exp(p);
  }
  const dof = Math.max(1, refits - 1);
  const stats: PeakStats = {
    a: main.a,
    b: main.b,
    vaa: (saa - (sa * sa) / refits) / dof,
    vbb: (sbb - (sb * sb) / refits) / dof,
    vab: (sab - (sa * sb) / refits) / dof,
    xMean: fitter.xMean,
  };

  let testedMin = Infinity;
  let testedMax = -Infinity;
  for (const b of blocks) {
    testedMin = Math.min(testedMin, b.cm360);
    testedMax = Math.max(testedMax, b.cm360);
  }
  const vertex = fitter.vertex(main);
  const result = classify(peaks, testedMin, testedMax, stats);
  return {
    ...result,
    refits,
    inRange,
    slower,
    faster,
    testedMin,
    testedMax,
    fit: { a: main.a, b: main.b, d: main.d, offsets: Array.from(main.offsets), xMean: fitter.xMean, indexMean: fitter.indexMean, vertexCm: Number.isNaN(vertex) ? NaN : Math.exp(vertex), vaa: stats.vaa, vbb: stats.vbb, vab: stats.vab },
    blocks: scores,
    sessionWeights: weights,
    next: result.state === 'edge' ? { state: 'edge', edge: result.edge as EdgeSide, edgeCm: result.cm360 } : { state: result.state, estimate: result.cm360 },
  };
}

/** One row per tested cm/360, ascending: mean throughput, the diagnostics of its flicks pooled, and the best (highest throughput) marked. */
export function sensRows(input: readonly FinderSessionData[]): SensRow[] {
  const sessions = usableSessions(input);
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
