import {
  EYE,
  Run,
  TICK_MS,
  aimDir,
  anglesTo,
  angularRadiusDeg,
  applyEvent,
  createClusters,
  createFlicks,
  createGridshot,
  createPrecision,
  createSwitchFlick,
  createSwitchTrack,
  createTracking,
  rayHitsSphere,
  type Aim,
  type DrillFactory,
  type DrillId,
  type DrillLogic,
  type DrillParamsOf,
  type Modifiers,
  type RunConfig,
  type RunLog,
  type RunResult,
  type Target,
  type Vec3,
} from '../sim';
import type { Arcade } from '../sim/arcade/layer';

export interface SecondStat {
  /** Start of this bucket, ms from run start. */
  startMs: number;
  /** Length of this bucket in ms (1000 except possibly the last). */
  ms: number;
  hits: number;
  /** Misses in this bucket: shots - hits deltas, expired targets included. */
  misses: number;
  /**
   * Change of the drill's live score in this bucket: gridshot and precision points, clusters points
   * (hits, misses and its drain with time, so the changes so far add up to its score at the bucket's
   * end); 0 for flicks and tracking.
   */
  scoreDelta: number;
  /** Tracking only: on-target percent within this bucket, 0..100; null for other drills. */
  onTargetPct: number | null;
}

export interface ClickStat {
  t: number;
  hit: boolean;
  /**
   * Offset of the aim from the target centre, degrees: x positive = aim right of centre, y positive
   * = aim above centre. Measured in the target's own view frame, so hypot(dx, dy) is the true angle
   * between aim and centre.
   */
  dx: number;
  dy: number;
  /** Same, divided by the target's angular radius (1 = edge). null when there was no live target. */
  nx: number | null;
  ny: number | null;
}

export interface RunAnalysis {
  /** Deep-equals replay(log). */
  result: RunResult;
  drill: DrillId;
  /** Planned. */
  durationMs: number;
  endedAtMs: number;
  seconds: SecondStat[];
  /**
   * Hit times (ms) and the gap since the previous hit or run start (every hit, a first one at run
   * time 0 too, with gap 0; the kill-time numbers leave that one out). `flickMs` (flicks only) is the
   * time from the target's appearance to the hit, as the drill times a flick: an expired target's
   * lifetime is not counted in the next one. It is null for other drills and for the opening hit on
   * the centre target the aim starts on (the first hit, when no target expired before it).
   */
  kills: { t: number; gapMs: number; flickMs: number | null }[];
  clicks: ClickStat[];
  /** hits / (endedAtMs / 1000), 0 if none. */
  killsPerSec: number;
  /**
   * Mean kill gap, ms; flicks: mean flick time (the non-null `flickMs`, so without the opening hit).
   * A first kill at run time 0 (an opening shot from free aim) is left out: its gap is 0 ms by
   * construction. null if there are none.
   */
  meanKillMs: number | null;
  /**
   * Monkeytype consistency 0..100 of kill gaps (gridshot, precision, clusters; without a first kill at
   * run time 0, as meanKillMs), flick times (flicks, without the opening hit) or per-second on-target %
   * (tracking); null if fewer than 2 samples or a zero mean.
   */
  consistency: number | null;
  /** Mean of hypot(dx, dy) over hits, degrees (flicks: without the opening hit); null if none. */
  meanErrDeg: number | null;
  /** Mean normalised offset of hits (bias; flicks: without the opening hit); null if none. */
  bias: { nx: number; ny: number } | null;
  /** Tracking: longest continuous on-target stretch, seconds; null for other drills. */
  longestStreakS: number | null;
  /** Value of the best bucket: max hits (clicking) or max onTargetPct (tracking); null if no buckets. */
  bestSecond: number | null;
  /** Index into `seconds` of the best bucket (the first, on a tie); null if no buckets. */
  bestSecondIndex: number | null;
}

const DEG = 180 / Math.PI;
const RAD = Math.PI / 180;

/** The same factories Run registers. */
const FACTORIES: { [D in DrillId]: (cfg: RunConfig, rng: () => number, params: DrillParamsOf[D], mods: Modifiers, arcade?: Arcade | null) => DrillLogic } = {
  gridshot: createGridshot,
  flicks: createFlicks,
  precision: createPrecision,
  tracking: createTracking,
  clusters: createClusters,
  switchtrack: createSwitchTrack,
  switchflick: createSwitchFlick,
};

/**
 * Monkeytype's consistency of `xs`: 100 (1 - tanh(cv + cv^3/3 + cv^5/5)) with cv the coefficient
 * of variation (population stddev / mean), clamped to 0..100. null for fewer than 2 samples or a
 * zero mean.
 */
export function consistencyOf(xs: readonly number[]): number | null {
  const n = xs.length;
  if (n < 2) return null;
  let s = 0;
  for (const x of xs) s += x;
  const mean = s / n;
  if (!(mean !== 0) || !Number.isFinite(mean)) return null;
  let ss = 0;
  for (const x of xs) ss += (x - mean) * (x - mean);
  const cv = Math.sqrt(ss / n) / Math.abs(mean);
  const c = 100 * (1 - Math.tanh(cv + cv ** 3 / 3 + cv ** 5 / 5));
  return c < 0 ? 0 : c > 100 ? 100 : c;
}

/**
 * Offset of `aim` from the centre of `target`, degrees, in the target's view frame (the frame of a
 * camera aimed at its centre: x right, y up): the true angle between aim and centre, split along
 * those axes. nx, ny divide by the target's angular radius as seen from EYE.
 */
export function clickOffset(aim: Aim, target: Target): { dx: number; dy: number; nx: number | null; ny: number | null } {
  const c = anglesTo(target.x, target.y, target.z);
  const cy = Math.cos(c.yaw * RAD);
  const sy = Math.sin(c.yaw * RAD);
  const cp = Math.cos(c.pitch * RAD);
  const sp = Math.sin(c.pitch * RAD);
  // Forward, right and up of a view aimed at the centre (see aimDir; yaw grows to the left).
  const fx = -sy * cp;
  const fy = sp;
  const fz = -cy * cp;
  const rx = cy;
  const rz = -sy;
  const ux = sy * sp;
  const uy = cp;
  const uz = cy * sp;
  const d = aimDir(aim, { x: 0, y: 0, z: 0 });
  const a = d.x * rx + d.z * rz;
  const b = d.x * ux + d.y * uy + d.z * uz;
  const f = d.x * fx + d.y * fy + d.z * fz;
  const s = Math.hypot(a, b);
  const angle = Math.atan2(s, f) * DEG;
  const dx = s === 0 ? 0 : (angle * a) / s;
  const dy = s === 0 ? 0 : (angle * b) / s;
  const dist = Math.hypot(target.x - EYE.x, target.y - EYE.y, target.z - EYE.z);
  const rad = angularRadiusDeg(target.r, dist);
  return rad > 0 ? { dx, dy, nx: dx / rad, ny: dy / rad } : { dx, dy, nx: null, ny: null };
}

/** Per-raw-second accumulators; index k covers (1000k, 1000(k+1)] ms (time 0 and below go to 0). */
class Raw {
  hits: number[] = [];
  misses: number[] = [];
  score: number[] = [];
  onTicks: number[] = [];
  ticks: number[] = [];

  static index(t: number): number {
    return t > 0 ? Math.ceil(t / 1000) - 1 : 0;
  }

  add(arr: number[], t: number, v: number): void {
    if (v === 0) return;
    const k = Raw.index(t);
    while (arr.length <= k) arr.push(0);
    arr[k] += v;
  }
}

/**
 * Wraps a drill so every tick and click is observed as the drill sees it. Every call is passed
 * through unchanged, and the observer only reads the drill's side-effect-free getters, so the run
 * behaves exactly as an unwrapped one.
 */
function observe(
  inner: DrillLogic,
  drill: DrillId,
  raw: Raw,
  clicks: ClickStat[],
  kills: { t: number; spawnT: number; afterExpiry: boolean }[],
  streak: { cur: number; best: number },
): DrillLogic {
  const tracking = drill === 'tracking';
  // Points: gridshot and precision per hit, clusters per hit, per miss and per tick (its drain).
  const scored = drill === 'gridshot' || drill === 'precision' || drill === 'clusters';
  const dir: Vec3 = { x: 0, y: 0, z: 0 };
  let ticks = 0;
  let on = 0;
  // When the current target appeared (flicks: every hit and every expiry shows the next one), and
  // whether any target has expired yet.
  let spawnT = 0;
  let expired = false;

  return {
    targets: () => inner.targets(),
    onDown(t: number, aim: Aim): boolean {
      const h0 = inner.liveHits();
      const s0 = inner.liveShots();
      const sc0 = scored ? inner.liveScore() : 0;
      // Before the click changes anything: the target the drill will hit (the first whose sphere
      // the aim ray meets, as every drill checks them) and the nearest centre.
      const list = inner.targets();
      aimDir(aim, dir);
      let struck: Target | null = null;
      let nearest: Target | null = null;
      let bestCos = -Infinity;
      for (const tg of list) {
        if (struck === null && rayHitsSphere(dir, tg)) struck = tg;
        const dist = Math.hypot(tg.x - EYE.x, tg.y - EYE.y, tg.z - EYE.z);
        const cos = dist === 0 ? 1 : (dir.x * (tg.x - EYE.x) + dir.y * (tg.y - EYE.y) + dir.z * (tg.z - EYE.z)) / dist;
        if (cos > bestCos) {
          bestCos = cos;
          nearest = tg;
        }
      }
      const pickHit = struck ?? nearest;
      const offHit = pickHit ? clickOffset(aim, pickHit) : null;
      const offMiss = nearest === pickHit ? offHit : nearest ? clickOffset(aim, nearest) : null;

      const hit = inner.onDown(t, aim);

      const dh = inner.liveHits() - h0;
      const ds = inner.liveShots() - s0;
      raw.add(raw.hits, t, dh);
      raw.add(raw.misses, t, ds - dh);
      if (scored) raw.add(raw.score, t, inner.liveScore() - sc0);
      if (ds > 0 || hit) {
        const off = hit ? offHit : offMiss;
        clicks.push(off ? { t, hit, dx: off.dx, dy: off.dy, nx: off.nx, ny: off.ny } : { t, hit, dx: 0, dy: 0, nx: null, ny: null });
      }
      if (hit) {
        kills.push({ t, spawnT, afterExpiry: expired });
        spawnT = t;
      }
      return hit;
    },
    onTick(t: number, aim: Aim): void {
      if (tracking) {
        inner.onTick(t, aim);
        ticks++;
        // liveScore is 100 on / ticks; recover the whole count of on-target ticks.
        const nowOn = Math.round((inner.liveScore() * ticks) / 100);
        const thisOn = nowOn > on;
        on = nowOn;
        raw.add(raw.ticks, t, 1);
        if (thisOn) {
          raw.add(raw.onTicks, t, 1);
          streak.cur++;
          if (streak.cur > streak.best) streak.best = streak.cur;
        } else streak.cur = 0;
        return;
      }
      const h0 = inner.liveHits();
      const s0 = inner.liveShots();
      const sc0 = scored ? inner.liveScore() : 0;
      inner.onTick(t, aim);
      const dh = inner.liveHits() - h0;
      const ds = inner.liveShots() - s0;
      raw.add(raw.hits, t, dh);
      raw.add(raw.misses, t, ds - dh);
      if (scored) raw.add(raw.score, t, inner.liveScore() - sc0);
      // A shot on a tick with no hit is an expiry: the next target appears now.
      if (ds > dh) {
        spawnT = t;
        expired = true;
      }
      // The switching drills kill on ticks (their hold), not on clicks: each is a kill at this tick.
      for (let k = 0; k < dh; k++) {
        kills.push({ t, spawnT, afterExpiry: expired });
        spawnT = t;
      }
    },
    over: () => inner.over(),
    liveScore: () => inner.liveScore(),
    liveHits: () => inner.liveHits(),
    liveShots: () => inner.liveShots(),
    // The optional ones the drill has (an arcade run's Run reads liveOnTarget, lastHitId and scale), and only those.
    onUp: inner.onUp?.bind(inner),
    liveHealth: inner.liveHealth?.bind(inner),
    liveAccuracy: inner.liveAccuracy?.bind(inner),
    liveOnTarget: inner.liveOnTarget?.bind(inner),
    lastHitId: inner.lastHitId?.bind(inner),
    scale: inner.scale?.bind(inner),
    result: (durationMs: number) => inner.result(durationMs),
  };
}

/**
 * Replays `log` exactly as `replay` does (same calls, same order), with the drill wrapped by an
 * observer, and derives the result screen's numbers. Pure and deterministic.
 */
export function analyzeRun(log: RunLog): RunAnalysis {
  const cfg = log.cfg;
  const drill = cfg.drill;
  const base = FACTORIES[drill] as DrillFactory | undefined;
  if (!base) throw new Error(`drill not registered: ${drill}`);
  const raw = new Raw();
  const clicks: ClickStat[] = [];
  const killTimes: { t: number; spawnT: number; afterExpiry: boolean }[] = [];
  const streak = { cur: 0, best: 0 };
  const factory: DrillFactory = (c, rng, params, mods, arcade) => observe(base(c, rng, params, mods, arcade), drill, raw, clicks, killTimes, streak);

  const run = new Run(cfg, factory);
  for (let i = 0; i < log.n; i++) applyEvent(run, log, i);
  run.advance(cfg.durationMs);
  const result = run.result();

  const tracking = drill === 'tracking';
  const seconds = buckets(result.endedAtMs, raw, tracking);

  const flicks = drill === 'flicks';
  const kills: { t: number; gapMs: number; flickMs: number | null }[] = [];
  let prev = 0;
  killTimes.forEach((k, i) => {
    const opening = i === 0 && !k.afterExpiry;
    kills.push({ t: k.t, gapMs: k.t - prev, flickMs: flicks && !opening ? k.t - k.spawnT : null });
    prev = k.t;
  });
  // An opening kill at run time 0 (the first shot that started a run from free aim) took no time: its
  // 0 ms gap is left out of the kill-time numbers. Flicks leaves it out already (no flick time).
  const timed = kills.length > 0 && kills[0].t === 0 ? kills.slice(1) : kills;
  const gaps = flicks ? timed.flatMap((k) => (k.flickMs === null ? [] : [k.flickMs])) : timed.map((k) => k.gapMs);
  const meanKillMs = gaps.length === 0 ? null : gaps.reduce((a, b) => a + b, 0) / gaps.length;
  const killsPerSec = result.hits > 0 && result.endedAtMs > 0 ? result.hits / (result.endedAtMs / 1000) : 0;

  let errSum = 0;
  let nxSum = 0;
  let nySum = 0;
  let nHits = 0;
  let nNorm = 0;
  // Flicks: the opening hit is no flick (see kills).
  let skip = flicks && kills.length > 0 && kills[0].flickMs === null ? 1 : 0;
  for (const c of clicks) {
    if (!c.hit) continue;
    if (skip > 0) {
      skip--;
      continue;
    }
    nHits++;
    errSum += Math.hypot(c.dx, c.dy);
    if (c.nx !== null && c.ny !== null) {
      nNorm++;
      nxSum += c.nx;
      nySum += c.ny;
    }
  }

  const consistency = tracking ? consistencyOf(seconds.map((s) => s.onTargetPct ?? 0)) : consistencyOf(gaps);

  let bestSecond: number | null = null;
  let bestSecondIndex: number | null = null;
  seconds.forEach((s, i) => {
    const v = tracking ? (s.onTargetPct ?? 0) : s.hits;
    if (bestSecond === null || v > bestSecond) {
      bestSecond = v;
      bestSecondIndex = i;
    }
  });

  return {
    result,
    drill,
    durationMs: cfg.durationMs,
    endedAtMs: result.endedAtMs,
    seconds,
    kills,
    clicks,
    killsPerSec,
    meanKillMs,
    consistency,
    meanErrDeg: nHits === 0 ? null : errSum / nHits,
    bias: nNorm === 0 ? null : { nx: nxSum / nNorm, ny: nySum / nNorm },
    longestStreakS: tracking ? (streak.best * TICK_MS) / 1000 : null,
    bestSecond,
    bestSecondIndex,
  };
}

/**
 * Whole seconds up to `endedAtMs`; a final part of at least 500 ms is its own bucket, a shorter one
 * merges into the previous bucket (or is the only bucket when there is none).
 */
function buckets(endedAtMs: number, raw: Raw, tracking: boolean): SecondStat[] {
  if (!(endedAtMs > 0)) return [];
  const full = Math.floor(endedAtMs / 1000);
  const rem = endedAtMs - full * 1000;
  const n = rem >= 500 || full === 0 ? full + (rem > 0 ? 1 : 0) : full;
  const out: SecondStat[] = [];
  for (let k = 0; k < n; k++) out.push({ startMs: k * 1000, ms: 1000, hits: 0, misses: 0, scoreDelta: 0, onTargetPct: null });
  out[n - 1].ms = endedAtMs - (n - 1) * 1000;
  const onTicks = new Array<number>(n).fill(0);
  const ticks = new Array<number>(n).fill(0);
  const fold = (src: number[], apply: (k: number, v: number) => void) => {
    for (let r = 0; r < src.length; r++) if (src[r] !== 0) apply(r < n ? r : n - 1, src[r]);
  };
  fold(raw.hits, (k, v) => (out[k].hits += v));
  fold(raw.misses, (k, v) => (out[k].misses += v));
  fold(raw.score, (k, v) => (out[k].scoreDelta += v));
  if (tracking) {
    fold(raw.onTicks, (k, v) => (onTicks[k] += v));
    fold(raw.ticks, (k, v) => (ticks[k] += v));
    for (let k = 0; k < n; k++) out[k].onTargetPct = ticks[k] === 0 ? 0 : (100 * onTicks[k]) / ticks[k];
  }
  return out;
}
