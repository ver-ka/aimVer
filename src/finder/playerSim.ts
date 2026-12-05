/**
 * Test support: what a simulated player (`player.ts`) is truly best at, and whole finder sessions played
 * by one through the app's own flow. Not used by the app.
 */
import type { FinderSession } from '../store/finder';
import { FLICK_MAX_DEG, FLICK_MIN_DEG, TARGET_RADII, warmupConfig, type BlockTrials } from './block';
import { estimate, type FinderEstimate } from './estimate';
import { DEFAULT_LENGTHS, POOLED_SESSIONS, currentStep, finishStep, newProgress, planFor, pooledSessions, sessionRecord, stepConfig, type FinderLengths } from './flow';
import { BETWEEN_BLOCKS_MS, planSession, type SessionPlan } from './plan';
import { SimPlayer, dpcOf, type PlayerProfile, type ProfileName } from './player';
import type { BlockLog } from './trials';
import { resultView } from './view';

const WE_FACTOR = 4.133;
/** Distance bands (equal log width over the flick range) of the reference throughput's conditions. */
export const REFERENCE_BANDS = 6;

/**
 * The reference throughput (bits/s): ISO 9241-9 as the standard states it, per condition. A condition is
 * one distance band and one target size; its effective width is 4.133 x the SD of its own endpoint
 * errors, its throughput the mean effective index of difficulty over its mean movement time, and the
 * result is the mean over the conditions. Meant for long runs (hundreds of flicks per condition), where
 * it needs no outlier rule and no pooling across distances.
 */
export function referenceThroughput(tr: Pick<BlockTrials, 'count' | 'distanceDeg' | 'mtMs' | 'errDeg' | 'radius'>): number {
  const sizes = TARGET_RADII.length;
  const cells = REFERENCE_BANDS * sizes;
  const n = new Float64Array(cells);
  const sum = new Float64Array(cells);
  const sq = new Float64Array(cells);
  const mt = new Float64Array(cells);
  const span = Math.log(FLICK_MAX_DEG / FLICK_MIN_DEG);
  const cellOf = (i: number): number => {
    const band = Math.min(REFERENCE_BANDS - 1, Math.max(0, Math.floor((REFERENCE_BANDS * Math.log(tr.distanceDeg[i] / FLICK_MIN_DEG)) / span)));
    return band * sizes + Math.max(0, TARGET_RADII.indexOf(tr.radius[i]));
  };
  for (let i = 0; i < tr.count; i++) {
    const c = cellOf(i);
    n[c]++;
    sum[c] += tr.errDeg[i];
    sq[c] += tr.errDeg[i] * tr.errDeg[i];
    mt[c] += tr.mtMs[i] / 1000;
  }
  const we = new Float64Array(cells);
  for (let c = 0; c < cells; c++) we[c] = n[c] < 2 ? NaN : WE_FACTOR * Math.sqrt(Math.max(0, sq[c] - (sum[c] * sum[c]) / n[c]) / (n[c] - 1));
  const id = new Float64Array(cells);
  for (let i = 0; i < tr.count; i++) {
    const c = cellOf(i);
    if (we[c] > 0) id[c] += Math.log2(tr.distanceDeg[i] / we[c] + 1);
  }
  let total = 0;
  let used = 0;
  for (let c = 0; c < cells; c++) {
    if (!(we[c] > 0) || !(mt[c] > 0)) continue;
    total += id[c] / mt[c];
    used++;
  }
  return used === 0 ? 0 : total / used;
}

export interface TruthPoint {
  cm360: number;
  /** Reference throughput of the outward flicks, bits/s. */
  throughput: number;
  flicks: number;
  hitRate: number;
  /** Mean time from the target's appearance to the click, ms. */
  mtMs: number;
  /** Mean time of a whole cycle (out and back), ms. */
  cycleMs: number;
}

/**
 * The player's expected throughput at each cm/360 with adaptation complete and no familiarity, session
 * or lapse effects: `flicks` free flicks (log-uniform distances, every size) per value, scored by
 * `referenceThroughput`. The same seed at every value, so neighbouring values share their targets.
 */
/** A truth run's warm-up is this long per flick wanted: room for the slowest player, without a huge trial buffer. */
const FLICK_ROOM_MS = 6000;

export function truthCurve(profile: PlayerProfile, cms: readonly number[], flicks: number, seed = 1): TruthPoint[] {
  const out: TruthPoint[] = [];
  const per = 2000;
  for (const cm of cms) {
    const all = { count: 0, distanceDeg: new Float64Array(flicks), mtMs: new Float64Array(flicks), errDeg: new Float64Array(flicks), radius: new Float64Array(flicks) };
    let hits = 0;
    let time = 0;
    for (let part = 0; all.count < flicks; part++) {
      const want = Math.min(per, flicks - all.count);
      const player = new SimPlayer(profile, (seed + Math.imul(part + 1, 0x9e3779b1)) >>> 0, true);
      const cfg = warmupConfig((seed ^ Math.imul(part + 1, 0x85ebca6b)) >>> 0, dpcOf(profile, cm), want * FLICK_ROOM_MS);
      const played = player.play(cfg, { log: false, maxFlicks: want });
      const tr = played.block.trials;
      for (let i = 0; i < tr.count; i++) {
        const k = all.count++;
        all.distanceDeg[k] = tr.distanceDeg[i];
        all.mtMs[k] = tr.mtMs[i];
        all.errDeg[k] = tr.errDeg[i];
        all.radius[k] = tr.radius[i];
        hits += tr.hit[i];
      }
      time += played.endMs;
    }
    let mt = 0;
    for (let i = 0; i < all.count; i++) mt += all.mtMs[i];
    out.push({ cm360: cm, throughput: referenceThroughput(all), flicks: all.count, hitRate: hits / all.count, mtMs: mt / all.count, cycleMs: time / all.count });
  }
  return out;
}

/** `count` values from `lo` to `hi`, evenly spaced in log. */
export function logGrid(lo: number, hi: number, count: number): number[] {
  const out: number[] = [];
  for (let i = 0; i < count; i++) out.push(lo * Math.exp((Math.log(hi / lo) * i) / (count - 1)));
  return out;
}

export interface TruthPeak {
  /** cm/360 of the highest expected throughput. */
  cm360: number;
  throughput: number;
  /** Share of the peak throughput lost at 0.65x and at 1.54x the peak (the outer values of a session centred on it). */
  lossFast: number;
  lossSlow: number;
}

/**
 * The peak of a truth curve: the grid's best point, refined by a cubic in ln(cm/360) fitted by least
 * squares to the points within `window` (a factor) of it, so the peak does not sit on a grid point or on
 * one point's noise. The losses are read off the same curve by linear interpolation in log.
 */
export function truthPeak(points: readonly TruthPoint[], window = 1.6): TruthPeak {
  let best = 0;
  for (let i = 1; i < points.length; i++) if (points[i].throughput > points[best].throughput) best = i;
  const x0 = Math.log(points[best].cm360);
  const xs: number[] = [];
  const ys: number[] = [];
  for (const pt of points) {
    const x = Math.log(pt.cm360) - x0;
    if (Math.abs(x) <= Math.log(window)) {
      xs.push(x);
      ys.push(pt.throughput);
    }
  }
  let peakX = 0;
  let peakY = points[best].throughput;
  if (xs.length >= 5) {
    const c = polyfit(xs, ys, 3);
    const f = (x: number) => c[0] + x * (c[1] + x * (c[2] + x * c[3]));
    const lo = Math.max(-Math.log(window), Math.log(points[0].cm360) - x0);
    const hi = Math.min(Math.log(window), Math.log(points[points.length - 1].cm360) - x0);
    peakY = -Infinity;
    for (let i = 0; i <= 400; i++) {
      const x = lo + ((hi - lo) * i) / 400;
      if (f(x) > peakY) {
        peakY = f(x);
        peakX = x;
      }
    }
  }
  const cm = Math.exp(x0 + peakX);
  const at = (v: number): number => {
    const x = Math.log(v);
    if (x <= Math.log(points[0].cm360)) return points[0].throughput;
    for (let i = 1; i < points.length; i++) {
      const a = Math.log(points[i - 1].cm360);
      const b = Math.log(points[i].cm360);
      if (x <= b) return points[i - 1].throughput + ((points[i].throughput - points[i - 1].throughput) * (x - a)) / (b - a);
    }
    return points[points.length - 1].throughput;
  };
  return { cm360: cm, throughput: peakY, lossFast: 1 - at(cm / 1.5376) / peakY, lossSlow: 1 - at(cm * 1.5376) / peakY };
}

/** Least-squares polynomial coefficients c[0] + c[1] x + ... of the given degree (normal equations, Gaussian elimination). */
export function polyfit(xs: readonly number[], ys: readonly number[], degree: number): number[] {
  const p = degree + 1;
  const m: number[][] = [];
  for (let r = 0; r < p; r++) {
    m.push(new Array<number>(p + 1).fill(0));
  }
  for (let i = 0; i < xs.length; i++) {
    const pow: number[] = [1];
    for (let k = 1; k < 2 * p; k++) pow.push(pow[k - 1] * xs[i]);
    for (let r = 0; r < p; r++) {
      for (let c = 0; c < p; c++) m[r][c] += pow[r + c];
      m[r][p] += pow[r] * ys[i];
    }
  }
  for (let col = 0; col < p; col++) {
    let piv = col;
    for (let r = col + 1; r < p; r++) if (Math.abs(m[r][col]) > Math.abs(m[piv][col])) piv = r;
    [m[col], m[piv]] = [m[piv], m[col]];
    const d = m[col][col];
    if (d === 0) return new Array<number>(p).fill(0);
    for (let c = col; c <= p; c++) m[col][c] /= d;
    for (let r = 0; r < p; r++) {
      if (r === col) continue;
      const f = m[r][col];
      for (let c = col; c <= p; c++) m[r][c] -= f * m[col][c];
    }
  }
  return m.map((row) => row[p]);
}

/** A profile's true best, from its truth curve. */
export interface Truth {
  /** cm/360 of the highest expected throughput (`truthPeak`). */
  cm360: number;
  /** The grid values within 1% of the peak's throughput: anything in [low, high] is as good as the best. */
  low: number;
  high: number;
  /** Share of the peak throughput lost 1.54x faster and 1.54x slower than the peak. */
  lossFast: number;
  lossSlow: number;
}

/** The truth runs: this grid, this many flicks per value, this seed. */
export const TRUTH_GRID: readonly number[] = logGrid(10, 120, 30);
export const TRUTH_FLICKS = 80000;
export const TRUTH_SEED = 7;

/** A profile's truth from its curve over TRUTH_GRID. */
export function truthOf(points: readonly TruthPoint[]): Truth {
  const peak = truthPeak(points);
  let low = Infinity;
  let high = -Infinity;
  for (const pt of points) {
    if (pt.throughput < 0.99 * peak.throughput) continue;
    low = Math.min(low, pt.cm360);
    high = Math.max(high, pt.cm360);
  }
  return { cm360: peak.cm360, low, high, lossFast: peak.lossFast, lossSlow: peak.lossSlow };
}

/**
 * Every profile's truth, pinned from `truthOf(truthCurve(profile, TRUTH_GRID, TRUTH_FLICKS, TRUTH_SEED))`
 * (minutes of simulation; the long test recomputes one at fewer flicks). None of these is set anywhere
 * in a profile: each comes out of the hand model. Most are plateaus, wide on the slow side (see low and
 * high), and sharp only where the pad or the wrist runs out.
 */
export const TRUTHS: Record<ProfileName, Truth> = {
  arm: { cm360: 67.7, low: 55.5, high: 85.2, lossFast: 0.021, lossSlow: 0.055 },
  wrist: { cm360: 44.8, low: 36.2, high: 55.5, lossFast: 0.021, lossSlow: 0.062 },
  beginner: { cm360: 75.2, low: 65.9, high: 85.2, lossFast: 0.048, lossSlow: 0.056 },
  pro: { cm360: 40.2, low: 30.5, high: 55.5, lossFast: 0.018, lossSlow: 0.012 },
  largePad: { cm360: 71.3, low: 55.5, high: 101.1, lossFast: 0.017, lossSlow: 0.012 },
  smallPad: { cm360: 44.3, low: 39.4, high: 50.9, lossFast: 0.043, lossSlow: 0.061 },
  office: { cm360: 52.8, low: 42.9, high: 78.2, lossFast: 0.024, lossSlow: 0.01 },
};

/** How a set of results (one per seed, at the same place in their chains) did against a truth. */
export interface Accuracy {
  n: number;
  found: number;
  flat: number;
  edge: number;
  /** Edge results that point from the tested range toward the truth. */
  edgeRight: number;
  /** Found and flat results whose 80% range (an open end reaching on) holds the true best. */
  covered: number;
  /** Found and flat results whose range reaches a value within 1% of the best. */
  nearBest: number;
  /** Mean and root mean square of ln(estimate / true best) over every result: the value the next session centres on. */
  bias: number;
  rms: number;
}

export function accuracy(results: readonly (FinderEstimate | null)[], truth: Truth): Accuracy {
  const a: Accuracy = { n: 0, found: 0, flat: 0, edge: 0, edgeRight: 0, covered: 0, nearBest: 0, bias: 0, rms: 0 };
  for (const e of results) {
    if (!e) continue;
    a.n++;
    const off = Math.log(e.cm360 / truth.cm360);
    a.bias += off;
    a.rms += off * off;
    if (e.state === 'edge') {
      a.edge++;
      if (e.edge === 'slower' ? truth.cm360 > e.testedMax / Math.sqrt(e.testedMax / e.testedMin) : truth.cm360 < e.testedMin * Math.sqrt(e.testedMax / e.testedMin)) a.edgeRight++;
      continue;
    }
    if (e.state === 'found') a.found++;
    else a.flat++;
    if ((e.lowOpen || e.low <= truth.cm360) && (e.highOpen || e.high >= truth.cm360)) a.covered++;
    if ((e.lowOpen || e.low <= truth.high) && (e.highOpen || e.high >= truth.low)) a.nearBest++;
  }
  if (a.n > 0) {
    a.bias /= a.n;
    a.rms = Math.sqrt(a.rms / a.n);
  }
  return a;
}

/** The countdown before every step, as the app plays it. */
const COUNTDOWN_MS = BETWEEN_BLOCKS_MS;

export interface PlayedSession {
  /** As the app would store it; `result` is filled in by `simulate`. */
  session: FinderSession;
  /** Play time with the countdowns, ms: the session's length for the player. */
  playMs: number;
}

/** What a simulation may vary: nothing by default (the app's own lengths, refits, ratio, weights and pool). */
export interface SimOptions {
  lengths?: FinderLengths;
  /** Bootstrap refits per estimate. */
  refits?: number;
  /** The geometric step between test values, in place of the plan's own. */
  ratio?: number;
  /** The estimate's session decay, in place of SESSION_DECAY. */
  decay?: number;
  /** Sessions pooled, in place of POOLED_SESSIONS. */
  pooled?: number;
  /** After each session the player takes the result's `use` value as their own cm/360, when there is one. */
  adopt?: boolean;
}

/**
 * One finder session played by a fresh `SimPlayer` through the app's own flow (`flow.ts`): the warm-up
 * at the player's own cm/360, then the plan's blocks, each at its own degPerCount, each logged and
 * turned into the stored record.
 */
export function playSession(profile: PlayerProfile, playerSeed: number, plan: SessionPlan, opts: SimOptions = {}, id = 'sim'): PlayedSession {
  const player = new SimPlayer(profile, playerSeed);
  const progress = newProgress(plan, profile.currentCm, opts.lengths ?? DEFAULT_LENGTHS);
  let playMs = 0;
  for (let step = currentStep(progress); step !== null; step = currentStep(progress)) {
    const cfg = stepConfig(progress, step, (cm) => dpcOf(profile, cm));
    const played = player.play(cfg);
    playMs += COUNTDOWN_MS + (step.kind === 'warmup' ? cfg.durationMs : played.endMs);
    finishStep(progress, step, played.log as BlockLog, played.block.result().complete, true);
  }
  const session = sessionRecord(progress, { id, at: new Date(0).toISOString(), mouseId: 'sim', dpi: profile.dpi, gameId: null });
  return { session, playMs };
}

export interface SimulatedSession extends PlayedSession {
  /** The estimate over this session and the ones pooled before it, as the result screen shows it. */
  est: FinderEstimate | null;
  /** What `use` would set (found: the estimate; flat: the kept or nearest value), or null (edge). */
  useCm360: number | null;
}

function mix(seed: number, k: number, salt: number): number {
  return (Math.imul(seed ^ salt, 0x9e3779b1) ^ Math.imul(k + 1, 0x85ebca6b)) >>> 0;
}

/**
 * `count` sessions in a row by one player, as the app chains them: the first centred on the player's
 * own cm/360, each later one where the last result points (`planFor`), each estimate pooled over the
 * newest sessions (`pooledSessions`) with the session's seed. The player keeps their own cm/360
 * throughout, unless `opts.adopt`: then after each session they take what `use` would set, when it
 * sets anything (a copy of the profile changes; `profile` is not touched).
 */
export function simulate(profile: PlayerProfile, seed: number, count: number, opts: SimOptions = {}): SimulatedSession[] {
  const out: SimulatedSession[] = [];
  const stored: FinderSession[] = [];
  const max = opts.pooled ?? POOLED_SESSIONS;
  let player = profile;
  for (let k = 0; k < count; k++) {
    let plan = planFor(player.currentCm, pooledSessions(stored, null, max), mix(seed, k, 0x51ed270b));
    if (opts.ratio !== undefined) plan = planSession(plan.centre, opts.ratio, plan.seed);
    const played = playSession(player, mix(seed, k, 0x2545f491), plan, opts, `sim-${seed}-${k}`);
    // Sessions sort by time in the store; give them a rising one.
    played.session.at = new Date(k * 1000).toISOString();
    const est = estimate(pooledSessions([...stored, played.session], null, max), { seed: plan.seed, refits: opts.refits, decay: opts.decay });
    played.session.result = est;
    stored.push(played.session);
    const useCm360 = est ? resultView(est, [], { gameId: null, dpi: player.dpi, cm360: player.currentCm }, stored.length).useCm360 : null;
    out.push({ ...played, est, useCm360 });
    if (opts.adopt && useCm360 !== null) player = { ...player, currentCm: useCm360 };
  }
  return out;
}
