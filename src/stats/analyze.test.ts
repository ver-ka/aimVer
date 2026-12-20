import { describe, expect, it } from 'vitest';
import {
  CLUSTERS_CAP_MS,
  DRILL_IDS,
  EYE,
  LogWriter,
  MODIFIER_BOUNDS,
  NO_MODIFIERS,
  Run,
  TICK_MS,
  anglesTo,
  angularRadiusDeg,
  clustersScore,
  isSwitchDrill,
  mulberry32,
  replay,
  trackingAim,
  type DrillId,
  type Modifiers,
  type RunConfig,
  type RunLog,
} from '../sim';
import { arcadeRun, arcadeRunCfg, humanRun, runCfg, scriptedSwitchTrackRun } from '../account/testing';
import { analyzeRun, clickOffset, consistencyOf, type RunAnalysis } from './analyze';

const MOD_SETS: [string, Partial<Modifiers>][] = [
  ['all off', { ...NO_MODIFIERS }],
  ['lifetime min', { lifetimeMs: MODIFIER_BOUNDS.lifetimeMs.min }],
  ['lifetime 1200', { lifetimeMs: 1200 }],
  ['shrink', { shrinkTo: 0.4 }],
  ['shrink fast', { shrinkTo: 0.2, lifetimeMs: 300 }],
  ['move', { moveDegPerSec: 15 }],
  ['move max', { moveDegPerSec: MODIFIER_BOUNDS.moveDegPerSec.max }],
  ['sudden death', { suddenDeath: true }],
  ['all', { lifetimeMs: 1500, shrinkTo: 0.5, moveDegPerSec: 20, suddenDeath: true }],
  ['all but sudden death', { lifetimeMs: 700, shrinkTo: 0.3, moveDegPerSec: 30 }],
];

/**
 * A seeded random log: aims at a random live target (or along the tracking path) with noise of
 * random size, clicks often. `weird` adds repeated, backward, NaN and past-the-end times.
 */
function fuzzLog(cfg: RunConfig, seed: number, weird = false): RunLog {
  const rand = mulberry32(seed);
  const run = new Run(cfg);
  const w = new LogWriter(cfg);
  let t = 0;
  const end = cfg.durationMs + 300;
  while (t < end) {
    t += 1 + Math.floor(rand() * 45);
    let te = t;
    if (weird) {
      const u = rand();
      if (u < 0.02) te = NaN;
      else if (u < 0.05) te = t - 30;
      else if (u < 0.08) te = t - (t % 1000);
    }
    let yaw: number;
    let pitch: number;
    if (cfg.drill === 'tracking') {
      ({ yaw, pitch } = trackingAim(cfg.seed, t + TICK_MS, cfg.params));
    } else {
      const ts = run.targets();
      // Clusters ends on its last kill with no targets left: keep sending input, aimed ahead.
      const tg = ts.length > 0 ? ts[Math.floor(rand() * ts.length)] : { x: 0, y: EYE.y, z: -10 };
      ({ yaw, pitch } = anglesTo(tg.x, tg.y, tg.z));
    }
    const noise = rand() < 0.25 ? 12 : 1.2;
    yaw += (rand() - 0.5) * noise;
    pitch += (rand() - 0.5) * noise;
    const dx = Math.round(-(yaw - run.aim.yaw) / cfg.degPerCount);
    const dy = Math.round(-(pitch - run.aim.pitch) / cfg.degPerCount);
    run.move(te, dx, dy);
    w.move(te, dx, dy);
    if (rand() < 0.45) {
      const td = rand() < 0.5 ? te : te + 1;
      run.down(td);
      w.down(td);
    }
    // A switching drill's hold ends now and then (no other drill draws here, so their logs are as before).
    if (isSwitchDrill(cfg.drill) && rand() < 0.2) {
      run.up(te + 2);
      w.up(te + 2);
    }
  }
  return w.finish();
}

const sum = (xs: number[]): number => xs.reduce((a, b) => a + b, 0);

/** Invariants every analysis must satisfy. */
function checkInvariants(log: RunLog, a: RunAnalysis): void {
  const r = a.result;
  expect(a.drill).toBe(log.cfg.drill);
  expect(a.durationMs).toBe(log.cfg.durationMs);
  expect(a.endedAtMs).toBe(r.endedAtMs);
  expect(sum(a.seconds.map((s) => s.ms))).toBe(r.endedAtMs);
  a.seconds.forEach((s, i) => {
    expect(s.startMs).toBe(i * 1000);
    if (i < a.seconds.length - 1) expect(s.ms).toBe(1000);
    else expect(s.ms === 1000 || (s.ms >= 500 && s.ms < 1500) || a.seconds.length === 1).toBe(true);
  });
  if (r.endedAtMs > 0) {
    expect(sum(a.seconds.map((s) => s.hits))).toBe(r.hits);
    expect(sum(a.seconds.map((s) => s.misses))).toBe(r.shots - r.hits);
  }
  expect(a.kills.length).toBe(r.hits);
  a.kills.forEach((k, i) => {
    if (log.cfg.drill !== 'flicks') expect(k.flickMs).toBeNull();
    else if (i > 0) {
      // Every flicks hit after the first is a flick, timed from a spawn at or after the previous hit.
      expect(k.flickMs).not.toBeNull();
      expect(k.flickMs!).toBeGreaterThanOrEqual(0);
      expect(k.flickMs!).toBeLessThanOrEqual(k.gapMs);
    }
  });
  if (isSwitchDrill(log.cfg.drill)) {
    // Kills come from the hold, on ticks: no click is a shot.
    expect(a.clicks).toEqual([]);
    expect(r.shots).toBe(r.hits);
    expect(r.accuracy).toBeGreaterThanOrEqual(0);
    expect(r.accuracy).toBeLessThanOrEqual(1);
  } else expect(a.clicks.filter((c) => c.hit).length).toBe(r.hits);
  expect(a.clicks.length).toBeLessThanOrEqual(r.shots);
  if (log.cfg.drill === 'tracking') {
    expect(a.clicks).toEqual([]);
    for (const s of a.seconds) {
      expect(s.onTargetPct).not.toBeNull();
      expect(s.onTargetPct!).toBeGreaterThanOrEqual(0);
      expect(s.onTargetPct!).toBeLessThanOrEqual(100);
    }
    expect(a.longestStreakS).not.toBeNull();
    expect(a.longestStreakS!).toBeLessThanOrEqual(r.endedAtMs / 1000);
  } else {
    for (const s of a.seconds) expect(s.onTargetPct).toBeNull();
    expect(a.longestStreakS).toBeNull();
    for (const c of a.clicks) if (c.hit) expect(Math.hypot(c.nx!, c.ny!)).toBeLessThanOrEqual(1 + 1e-9);
  }
  if (log.cfg.drill === 'gridshot' || log.cfg.drill === 'precision' || log.cfg.drill === 'clusters') {
    if (r.endedAtMs > 0) expect(sum(a.seconds.map((s) => s.scoreDelta))).toBeCloseTo(r.score, 9);
  } else for (const s of a.seconds) expect(s.scoreDelta).toBe(0);
  if (a.consistency !== null) {
    expect(a.consistency).toBeGreaterThanOrEqual(0);
    expect(a.consistency).toBeLessThanOrEqual(100);
  }
}

describe('analyzeRun result equals replay', () => {
  const cases = DRILL_IDS.flatMap((drill) =>
    MOD_SETS.flatMap(([name, modifiers]) => [1, 2, 3, 4, 5].map((k) => [drill, name, k, modifiers] as const)),
  );
  it.each(cases)('%s, %s, seed %i', (drill: DrillId, _name, k, modifiers) => {
    const rand = mulberry32(k * 7919 + drill.length * 31);
    const cfg: RunConfig = {
      drill,
      seed: Math.floor(rand() * 1e9),
      durationMs: 1000 + 100 * Math.floor(rand() * 70),
      degPerCount: 0.005 + rand() * 0.02,
      modifiers,
    };
    const log = fuzzLog(cfg, k);
    const a = analyzeRun(log);
    expect(a.result).toEqual(replay(log));
    checkInvariants(log, a);
    if (drill !== 'tracking' && !isSwitchDrill(drill)) expect(a.result.shots).toBeGreaterThan(0);
  });

  it.each(DRILL_IDS.flatMap((drill) => MOD_SETS.map(([name, m]) => [drill, name, m] as const)))(
    '%s, %s, with repeated, backward, NaN and late times',
    (drill, _name, modifiers) => {
      const cfg: RunConfig = { drill, seed: 99, durationMs: 4000, degPerCount: 0.01, modifiers };
      const log = fuzzLog(cfg, 1234, true);
      const a = analyzeRun(log);
      expect(a.result).toEqual(replay(log));
    },
  );

  it('ends early under sudden death in some fuzzed runs', () => {
    let early = 0;
    for (let k = 0; k < 20; k++) {
      const cfg: RunConfig = { drill: 'gridshot', seed: k, durationMs: 6000, degPerCount: 0.01, modifiers: { suddenDeath: true } };
      const log = fuzzLog(cfg, k + 100);
      const a = analyzeRun(log);
      expect(a.result).toEqual(replay(log));
      checkInvariants(log, a);
      if (a.endedAtMs < cfg.durationMs) early++;
    }
    expect(early).toBeGreaterThan(10);
  });
});

describe('analyzeRun of an arcade log', () => {
  const cases = [
    ['gridshot', 'knockout'],
    ['flicks', 'knockout'],
    ['precision', 'knockout'],
    ['tracking', 'knockout'],
    ['gridshot', 'score'],
    ['clusters', 'score'],
  ] as const;
  it.each(cases)("%s %s equals replay's result, including standing", (drill, win) => {
    const { log, result } = arcadeRun(arcadeRunCfg(drill, 20000, 9, win, 1, 3), win === 'knockout' ? 15000 : null);
    expect(log.kind.includes(3)).toBe(true);
    const a = analyzeRun(log);
    expect(a.result).toStrictEqual(replay(log));
    expect(a.result).toStrictEqual(result);
    if (win === 'knockout') expect(a.result.standing).toBeTypeOf('number');
    else expect('standing' in a.result).toBe(false);
  });
});

/** Independent check of tracking: advance tick by tick and read the cumulative liveScore. */
function bruteTracking(log: RunLog): { pct: number[]; streakTicks: number } {
  const run = new Run(log.cfg);
  const end = log.cfg.durationMs;
  const onAt: boolean[] = [];
  let ticks = 0;
  let on = 0;
  const stepTo = (t: number) => {
    const target = Math.floor(Math.min(t, end) / TICK_MS);
    while (ticks < target) {
      ticks++;
      run.advance(ticks * TICK_MS);
      const nowOn = Math.round((run.liveScore() * ticks) / 100);
      onAt.push(nowOn > on);
      on = nowOn;
    }
  };
  for (let i = 0; i < log.n; i++) {
    stepTo(log.t[i]);
    if (log.kind[i] === 0) run.move(log.t[i], log.dx[i], log.dy[i]);
    else run.down(log.t[i]);
  }
  stepTo(end);
  let best = 0;
  let cur = 0;
  for (const o of onAt) {
    cur = o ? cur + 1 : 0;
    if (cur > best) best = cur;
  }
  const pct: number[] = [];
  const perSec = 1000 / TICK_MS;
  for (let s = 0; s * perSec < onAt.length; s++) {
    const slice = onAt.slice(s * perSec, (s + 1) * perSec);
    pct.push((100 * slice.filter(Boolean).length) / slice.length);
  }
  return { pct, streakTicks: best };
}

describe('a run started from free aim', () => {
  it('moves at run time 0 before the opening click analyse to the live result, the opening kill at 0', () => {
    for (const drill of DRILL_IDS) {
      const cfg: RunConfig = { drill, seed: 5, durationMs: 3000, degPerCount: 0.01 };
      const run = new Run(cfg);
      const w = new LogWriter(cfg);
      for (const [dx, dy] of [[4000, -9500], [-6000, 12000], [13, 7]] as const) {
        run.move(0, dx, dy);
        w.move(0, dx, dy);
      }
      const tg = run.targets()[0];
      const a = anglesTo(tg.x, tg.y, tg.z);
      const dx = Math.round(-(a.yaw - run.aim.yaw) / 0.01);
      const dy = Math.round(-(a.pitch - run.aim.pitch) / 0.01);
      run.move(0, dx, dy);
      w.move(0, dx, dy);
      run.down(0);
      w.down(0);
      for (let t = 10; t < 2500; t += 40) {
        run.move(t, 30, -10);
        w.move(t, 30, -10);
      }
      run.advance(cfg.durationMs);
      const live = run.result();
      const log = w.finish();
      const an = analyzeRun(log);
      expect(an.result, drill).toEqual(live);
      expect(replay(log), drill).toEqual(live);
      // A switching drill's opening press starts a hold, not a kill.
      if (drill === 'tracking' || isSwitchDrill(drill)) continue;
      expect(an.kills[0].t, drill).toBe(0);
      expect(an.clicks[0], drill).toMatchObject({ t: 0, hit: true });
    }
  });

  /** Free aim at 0, then a hit on the first listed target at each of `hitAt` (0 is the opening shot). */
  function hitsLog(cfg: RunConfig, hitAt: number[]): { log: RunLog; live: ReturnType<Run['result']> } {
    const run = new Run(cfg);
    const w = new LogWriter(cfg);
    run.move(0, 2500, -800);
    w.move(0, 2500, -800);
    for (const t of hitAt) {
      const tg = run.targets()[0];
      const a = anglesTo(tg.x, tg.y, tg.z);
      const dx = Math.round(-(a.yaw - run.aim.yaw) / cfg.degPerCount);
      const dy = Math.round(-(a.pitch - run.aim.pitch) / cfg.degPerCount);
      run.move(t, dx, dy);
      w.move(t, dx, dy);
      run.down(t);
      w.down(t);
    }
    run.advance(cfg.durationMs);
    return { log: w.finish(), live: run.result() };
  }

  it.each(['gridshot', 'precision', 'clusters'] as const)('%s: an opening kill at 0 is left out of the kill-time numbers, the score is not', (drill) => {
    const cfg: RunConfig = { drill, seed: 9, durationMs: 4000, degPerCount: 0.01 };
    const { log, live } = hitsLog(cfg, [0, 300, 700, 1300, 1500]);
    const a = analyzeRun(log);
    expect(a.result).toEqual(live);
    expect(replay(log)).toEqual(live);
    expect(live.hits).toBe(5);
    // Every hit is still listed, the opening one with its 0 ms gap.
    expect(a.kills.map((k) => k.t)).toEqual([0, 300, 700, 1300, 1500]);
    expect(a.kills.map((k) => k.gapMs)).toEqual([0, 300, 400, 600, 200]);
    const timed = [300, 400, 600, 200];
    expect(a.meanKillMs).toBeCloseTo(sum(timed) / 4, 9);
    expect(a.consistency).toBeCloseTo(consistencyOf(timed)!, 12);
    // Kills a second count every hit, over the run as it ran.
    expect(a.killsPerSec).toBeCloseTo(5 / (live.endedAtMs / 1000), 12);
    checkInvariants(log, a);
  });

  it('an opening kill alone leaves no kill time and no consistency', () => {
    const cfg: RunConfig = { drill: 'gridshot', seed: 9, durationMs: 3000, degPerCount: 0.01 };
    const { log } = hitsLog(cfg, [0]);
    const a = analyzeRun(log);
    expect(a.kills).toEqual([{ t: 0, gapMs: 0, flickMs: null }]);
    expect(a.meanKillMs).toBeNull();
    expect(a.consistency).toBeNull();
    expect(a.killsPerSec).toBeCloseTo(1 / 3, 12);
  });

  it('a first kill after run time 0 keeps its gap', () => {
    const cfg: RunConfig = { drill: 'gridshot', seed: 9, durationMs: 3000, degPerCount: 0.01 };
    const { log } = hitsLog(cfg, [1, 401, 1001]);
    const a = analyzeRun(log);
    expect(a.kills.map((k) => k.gapMs)).toEqual([1, 400, 600]);
    expect(a.meanKillMs).toBeCloseTo(1001 / 3, 9);
    expect(a.consistency).toBeCloseTo(consistencyOf([1, 400, 600])!, 12);
  });

  it('flicks: an opening hit at 0 is no flick, as before', () => {
    const cfg: RunConfig = { drill: 'flicks', seed: 9, durationMs: 3000, degPerCount: 0.01 };
    const { log } = hitsLog(cfg, [0, 350, 900]);
    const a = analyzeRun(log);
    expect(a.kills.map((k) => k.flickMs)).toEqual([null, 350, 550]);
    expect(a.meanKillMs).toBeCloseTo(450, 9);
    expect(a.consistency).toBeCloseTo(consistencyOf([350, 550])!, 12);
  });
});

describe('tracking', () => {
  it.each([1, 2, 3])('per-second on-target and longest streak match a tick-by-tick replay (seed %i)', (k) => {
    const cfg: RunConfig = { drill: 'tracking', seed: k * 13, durationMs: 6000, degPerCount: 0.01 };
    const log = fuzzLog(cfg, k);
    const a = analyzeRun(log);
    const brute = bruteTracking(log);
    expect(a.seconds.map((s) => s.onTargetPct)).toEqual(brute.pct);
    expect(a.longestStreakS).toBe((brute.streakTicks * TICK_MS) / 1000);
    expect(a.bestSecond).toBe(Math.max(...brute.pct));
    expect(a.longestStreakS!).toBeGreaterThan(0);
    // Per-second percentages average to the run's (every second has the same number of ticks).
    expect(sum(brute.pct) / brute.pct.length).toBeCloseTo(a.result.onTargetPct!, 9);
  });

  it('has no clicks, kills or hit numbers', () => {
    const a = analyzeRun(fuzzLog({ drill: 'tracking', seed: 5, durationMs: 3000, degPerCount: 0.01 }, 9));
    expect(a.clicks).toEqual([]);
    expect(a.kills).toEqual([]);
    expect(a.killsPerSec).toBe(0);
    expect(a.meanKillMs).toBeNull();
    expect(a.meanErrDeg).toBeNull();
    expect(a.bias).toBeNull();
    expect(a.consistency).not.toBeNull();
  });
});

/** Builds a log from a script of [t, dx, dy] moves and [t] clicks. */
function scripted(cfg: RunConfig, events: ([number, number, number] | [number])[]): RunLog {
  const w = new LogWriter(cfg);
  for (const e of events) {
    if (e.length === 3) w.move(e[0], e[1], e[2]);
    else w.down(e[0]);
  }
  return w.finish();
}

describe('click offsets', () => {
  // Flicks opens with the centre target straight ahead, where the aim starts.
  const cfg: RunConfig = { drill: 'flicks', seed: 1, durationMs: 2000, degPerCount: 0.001 };
  const ang = angularRadiusDeg(0.35, 14);

  it('a click on the centre has zero offset', () => {
    const a = analyzeRun(scripted(cfg, [[10]]));
    expect(a.clicks).toHaveLength(1);
    const c = a.clicks[0];
    expect(c.hit).toBe(true);
    expect(Math.abs(c.dx)).toBeLessThan(1e-9);
    expect(Math.abs(c.dy)).toBeLessThan(1e-9);
    expect(Math.abs(c.nx!)).toBeLessThan(1e-9);
  });

  it('aim moved right of centre (mouse right) gives dx > 0', () => {
    const a = analyzeRun(scripted(cfg, [[5, 100, 0], [10]]));
    const c = a.clicks[0];
    expect(c.hit).toBe(true);
    expect(c.dx).toBeCloseTo(0.1, 9);
    expect(Math.abs(c.dy)).toBeLessThan(1e-9);
    expect(c.nx).toBeCloseTo(0.1 / ang, 9);
  });

  it('aim moved above centre (mouse forward) gives dy > 0', () => {
    const a = analyzeRun(scripted(cfg, [[5, 0, -100], [10]]));
    const c = a.clicks[0];
    expect(c.dy).toBeCloseTo(0.1, 9);
    expect(Math.abs(c.dx)).toBeLessThan(1e-9);
    expect(c.ny).toBeCloseTo(0.1 / ang, 9);
  });

  it('a miss right of the target has nx > 1', () => {
    const a = analyzeRun(scripted(cfg, [[5, 2000, 0], [10]]));
    const c = a.clicks[0];
    expect(c.hit).toBe(false);
    expect(c.dx).toBeCloseTo(2, 9);
    expect(c.nx!).toBeGreaterThan(1);
  });

  it('measures the true angle off-axis: an edge is 1 whatever the target pitch', () => {
    // Target 25 deg up and 30 deg left; aim along its local right axis exactly at the edge.
    const dist = 10;
    const yaw = 30;
    const pitch = 25;
    const D = Math.PI / 180;
    const tg = {
      id: 1,
      x: EYE.x - Math.sin(yaw * D) * Math.cos(pitch * D) * dist,
      y: EYE.y + Math.sin(pitch * D) * dist,
      z: EYE.z - Math.cos(yaw * D) * Math.cos(pitch * D) * dist,
      r: 0.5,
    };
    const edge = angularRadiusDeg(0.5, dist);
    const above = clickOffset({ yaw, pitch: pitch + edge }, tg);
    expect(above.dy).toBeCloseTo(edge, 9);
    expect(above.ny).toBeCloseTo(1, 9);
    // A pure yaw change at this pitch moves the aim by less than the yaw delta, and to the right.
    const right = clickOffset({ yaw: yaw - 1, pitch }, tg);
    expect(right.dx).toBeGreaterThan(0);
    expect(right.dx).toBeLessThan(1);
    expect(right.dx).toBeCloseTo(Math.acos(Math.cos(pitch * D) ** 2 * Math.cos(D) + Math.sin(pitch * D) ** 2) / D, 3);
  });

  it('invariant: every hit lies within its target (normalised offset at most 1)', () => {
    const g: RunConfig = { drill: 'gridshot', seed: 4, durationMs: 3000, degPerCount: 0.01 };
    const a = analyzeRun(fuzzLog(g, 77));
    expect(a.clicks.some((c) => c.hit)).toBe(true);
    for (const c of a.clicks) if (c.hit) expect(Math.hypot(c.nx!, c.ny!)).toBeLessThanOrEqual(1 + 1e-9);
  });
});

describe('edge cases', () => {
  it('no events at all', () => {
    for (const drill of DRILL_IDS) {
      const log = scripted({ drill, seed: 3, durationMs: 3000, degPerCount: 0.01 }, []);
      const a = analyzeRun(log);
      expect(a.result).toEqual(replay(log));
      expect(a.seconds).toHaveLength(3);
      expect(a.kills).toEqual([]);
      expect(a.clicks).toEqual([]);
      expect(a.killsPerSec).toBe(0);
      expect(a.meanKillMs).toBeNull();
      expect(a.meanErrDeg).toBeNull();
      expect(a.bias).toBeNull();
      if (drill === 'tracking') {
        expect(a.consistency).not.toBeNull();
        expect(a.bestSecond).not.toBeNull();
      } else {
        expect(a.consistency).toBeNull();
        expect(a.bestSecond).toBe(0);
        expect(a.seconds.every((s) => s.hits === 0 && s.misses === 0 && s.scoreDelta === 0)).toBe(true);
      }
    }
  });

  it('only misses', () => {
    const events: ([number, number, number] | [number])[] = [[5, 0, -9000]];
    for (let i = 1; i <= 10; i++) events.push([i * 250]);
    const log = scripted({ drill: 'gridshot', seed: 3, durationMs: 3000, degPerCount: 0.01 }, events);
    const a = analyzeRun(log);
    expect(a.result).toEqual(replay(log));
    expect(a.result.hits).toBe(0);
    expect(a.result.shots).toBe(10);
    expect(a.seconds.map((s) => s.misses)).toEqual([4, 4, 2]);
    expect(a.clicks).toHaveLength(10);
    expect(a.clicks.every((c) => !c.hit && c.nx !== null && c.dy > 0)).toBe(true);
    expect(a.kills).toEqual([]);
    expect(a.meanKillMs).toBeNull();
    expect(a.consistency).toBeNull();
    expect(a.meanErrDeg).toBeNull();
    expect(a.bias).toBeNull();
    expect(a.bestSecond).toBe(0);
  });

  it('sudden death ending early keeps a final part of at least 0.5 s as its own second', () => {
    const log = scripted({ drill: 'gridshot', seed: 3, durationMs: 10000, degPerCount: 0.01, modifiers: { suddenDeath: true } }, [
      [5, 0, -9000],
      [2600],
    ]);
    const a = analyzeRun(log);
    expect(a.result).toEqual(replay(log));
    expect(a.endedAtMs).toBe(2600);
    expect(a.seconds.map((s) => [s.startMs, s.ms])).toEqual([[0, 1000], [1000, 1000], [2000, 600]]);
    expect(a.seconds[2].misses).toBe(1);
  });

  it('sudden death merges a final part under 0.5 s into the previous second', () => {
    const log = scripted({ drill: 'precision', seed: 3, durationMs: 10000, degPerCount: 0.01, modifiers: { suddenDeath: true } }, [
      [5, 0, -9000],
      [2300],
    ]);
    const a = analyzeRun(log);
    expect(a.result).toEqual(replay(log));
    expect(a.endedAtMs).toBe(2300);
    expect(a.seconds.map((s) => [s.startMs, s.ms])).toEqual([[0, 1000], [1000, 1300]]);
    expect(a.seconds[1].misses).toBe(1);
  });

  it('sudden death within the first half second gives one short second', () => {
    const log = scripted({ drill: 'gridshot', seed: 3, durationMs: 10000, degPerCount: 0.01, modifiers: { suddenDeath: true } }, [
      [5, 0, -9000],
      [300],
    ]);
    const a = analyzeRun(log);
    expect(a.seconds.map((s) => [s.startMs, s.ms, s.misses])).toEqual([[0, 300, 1]]);
  });

  it('a 1 second run', () => {
    for (const drill of DRILL_IDS) {
      const cfg: RunConfig = { drill, seed: 8, durationMs: 1000, degPerCount: 0.01 };
      const log = fuzzLog(cfg, 3);
      const a = analyzeRun(log);
      expect(a.result).toEqual(replay(log));
      expect(a.seconds).toHaveLength(1);
      expect(a.seconds[0].ms).toBe(1000);
      checkInvariants(log, a);
      if (drill === 'tracking') expect(a.consistency).toBeNull();
    }
  });

  it('lifetime expiries with no clicks are misses without click positions', () => {
    const log = scripted({ drill: 'gridshot', seed: 3, durationMs: 3000, degPerCount: 0.01, modifiers: { lifetimeMs: 300 } }, []);
    const a = analyzeRun(log);
    expect(a.result).toEqual(replay(log));
    expect(a.result.shots).toBeGreaterThan(5);
    expect(sum(a.seconds.map((s) => s.misses))).toBe(a.result.shots);
    expect(a.seconds.every((s) => s.misses > 0)).toBe(true);
    expect(a.clicks).toEqual([]);
  });
});

describe('kills and derived numbers', () => {
  it('kill gaps run from the previous hit or the run start', () => {
    // Flicks: the aim starts on the centre target, so a click at 400 hits; a second click
    // there misses (the next target is an outer one).
    const log = scripted({ drill: 'flicks', seed: 2, durationMs: 2000, degPerCount: 0.01 }, [[400], [900]]);
    const a = analyzeRun(log);
    // The opening centre hit is no flick: no flick time, and left out of the flick numbers.
    expect(a.kills).toEqual([{ t: 400, gapMs: 400, flickMs: null }]);
    expect(a.meanKillMs).toBeNull();
    expect(a.killsPerSec).toBeCloseTo(0.5, 12);
    expect(a.consistency).toBeNull();
    expect(a.clicks.map((c) => c.hit)).toEqual([true, false]);
    expect(a.meanErrDeg).toBeNull();
    expect(a.bias).toBeNull();
  });

  it('flicks with lifetime: a flick is timed from its target appearing, not from the previous hit', () => {
    // Hits at 201 (the opening centre hit), 401, 3001 and 3151; between 401 and 3001 the centre
    // target and then an outer one expire unhit, each after 1000 ms.
    const cfg: RunConfig = { drill: 'flicks', seed: 6, durationMs: 4000, degPerCount: 0.01, modifiers: { lifetimeMs: 1000 } };
    const mirror = new Run(cfg);
    const w = new LogWriter(cfg);
    for (const t of [201, 401, 3001, 3151]) {
      mirror.advance(t - 1);
      const tg = mirror.targets()[0];
      const c = anglesTo(tg.x, tg.y, tg.z);
      const dx = Math.round(-(c.yaw - mirror.aim.yaw) / cfg.degPerCount);
      const dy = Math.round(-(c.pitch - mirror.aim.pitch) / cfg.degPerCount);
      mirror.move(t - 1, dx, dy);
      w.move(t - 1, dx, dy);
      mirror.down(t);
      w.down(t);
    }
    const log = w.finish();
    const a = analyzeRun(log);
    expect(a.result).toEqual(replay(log));
    expect(a.result.hits).toBe(4);
    expect(a.result.shots).toBe(6);
    expect(a.kills.map((k) => k.t)).toEqual([201, 401, 3001, 3151]);
    expect(a.kills.map((k) => k.gapMs)).toEqual([201, 200, 2600, 150]);
    const f = a.kills.map((k) => k.flickMs);
    expect(f[0]).toBeNull();
    expect(f[1]).toBe(200);
    // The centre target appears when the outer one expires, 2000 ms (to the tick) after the hit at 401.
    expect(Math.abs(f[2]! - 600)).toBeLessThanOrEqual(TICK_MS);
    expect(f[3]).toBe(150);
    const times = [f[1]!, f[2]!, f[3]!];
    expect(a.meanKillMs).toBeCloseTo(sum(times) / 3, 9);
    expect(a.meanKillMs!).toBeLessThan(400);
    expect(a.consistency).toBeCloseTo(consistencyOf(times)!, 12);
    expect(a.consistency!).toBeGreaterThan(30);
    // Error and bias over the same three flicks.
    const flickHits = a.clicks.filter((c) => c.hit).slice(1);
    expect(a.meanErrDeg).toBeCloseTo(sum(flickHits.map((c) => Math.hypot(c.dx, c.dy))) / 3, 12);
    expect(a.bias!.nx).toBeCloseTo(sum(flickHits.map((c) => c.nx!)) / 3, 12);
  });

  it('flicks: the first hit is a flick when a target expired before it', () => {
    // The centre target expires at 1000 unhit; the outer one that replaces it is hit at 1300.
    const cfg: RunConfig = { drill: 'flicks', seed: 6, durationMs: 3000, degPerCount: 0.01, modifiers: { lifetimeMs: 1000 } };
    const mirror = new Run(cfg);
    mirror.advance(1299);
    const tg = mirror.targets()[0];
    const c = anglesTo(tg.x, tg.y, tg.z);
    const dx = Math.round(-c.yaw / cfg.degPerCount);
    const dy = Math.round(-c.pitch / cfg.degPerCount);
    const a = analyzeRun(scripted(cfg, [[1299, dx, dy], [1300]]));
    expect(a.result.hits).toBe(1);
    expect(a.kills).toHaveLength(1);
    expect(a.kills[0].gapMs).toBe(1300);
    expect(Math.abs(a.kills[0].flickMs! - 300)).toBeLessThanOrEqual(TICK_MS);
    expect(a.meanKillMs).toBe(a.kills[0].flickMs);
    expect(a.meanErrDeg).not.toBeNull();
  });

  it('flick times are null for the other drills', () => {
    const a = analyzeRun(fuzzLog({ drill: 'gridshot', seed: 11, durationMs: 3000, degPerCount: 0.01 }, 5));
    expect(a.kills.length).toBeGreaterThan(0);
    expect(a.kills.every((k) => k.flickMs === null)).toBe(true);
  });

  it('derives the summary numbers from kills and clicks', () => {
    const log = fuzzLog({ drill: 'gridshot', seed: 11, durationMs: 5000, degPerCount: 0.01 }, 5);
    const a = analyzeRun(log);
    const gaps = a.kills.map((k) => k.gapMs);
    let prev = 0;
    for (const k of a.kills) {
      expect(k.gapMs).toBeCloseTo(k.t - prev, 9);
      prev = k.t;
    }
    expect(a.meanKillMs).toBeCloseTo(sum(gaps) / gaps.length, 9);
    expect(a.killsPerSec).toBeCloseTo(a.result.hits / (a.endedAtMs / 1000), 12);
    expect(a.consistency).toBeCloseTo(consistencyOf(gaps)!, 12);
    const hits = a.clicks.filter((c) => c.hit);
    expect(a.meanErrDeg).toBeCloseTo(sum(hits.map((c) => Math.hypot(c.dx, c.dy))) / hits.length, 12);
    expect(a.bias!.nx).toBeCloseTo(sum(hits.map((c) => c.nx!)) / hits.length, 12);
    expect(a.bias!.ny).toBeCloseTo(sum(hits.map((c) => c.ny!)) / hits.length, 12);
    expect(a.bestSecond).toBe(Math.max(...a.seconds.map((s) => s.hits)));
    expect(a.seconds[a.bestSecondIndex!].hits).toBe(a.bestSecond);
  });
});

describe('clusters', () => {
  /** Hits every target in list order, every `gap` ms; a certain miss after every 11th hit. Stops at `kills` or the run's end. */
  function clearLog(cfg: RunConfig, kills: number, gap: number): RunLog {
    const run = new Run(cfg);
    const w = new LogWriter(cfg);
    let t = 0;
    const send = (dx: number, dy: number, down: boolean) => {
      t += gap / 2;
      run.move(t, dx, dy);
      w.move(t, dx, dy);
      if (!down) return;
      run.down(t);
      w.down(t);
    };
    for (let i = 0; i < kills && !run.finished; i++) {
      const tg = run.targets()[0];
      const a = anglesTo(tg.x, tg.y, tg.z);
      send(Math.round(-(a.yaw - run.aim.yaw) / cfg.degPerCount), Math.round(-(a.pitch - run.aim.pitch) / cfg.degPerCount), true);
      if (i % 11 === 10) send(0, -1e6, true);
    }
    return w.finish();
  }

  it('analysis equals replay for a run that clears all 150, and ends at the last kill', () => {
    const cfg: RunConfig = { drill: 'clusters', seed: 8, durationMs: CLUSTERS_CAP_MS, degPerCount: 0.01 };
    const log = clearLog(cfg, 150, 260);
    const a = analyzeRun(log);
    const r = replay(log);
    expect(a.result).toEqual(r);
    checkInvariants(log, a);
    expect(r.hits).toBe(150);
    expect(r.shots).toBe(150 + 13);
    expect(r.endedAtMs).toBeLessThan(cfg.durationMs);
    expect(a.endedAtMs).toBe(r.endedAtMs);
    expect(a.durationMs).toBe(CLUSTERS_CAP_MS);
    expect(a.kills).toHaveLength(150);
    expect(a.kills[149].t).toBeLessThanOrEqual(r.endedAtMs + TICK_MS);
    expect(a.killsPerSec).toBeCloseTo(150 / (r.endedAtMs / 1000), 12);
    expect(a.clicks.filter((c) => !c.hit)).toHaveLength(13);
    expect(a.meanKillMs).not.toBeNull();
    expect(a.consistency).not.toBeNull();
    // +10 a hit, -5 a miss, -10 a second.
    expect(r.score).toBe(Math.round(1500 - 65 - r.endedAtMs / 100));
    expect(r.score).toBeGreaterThan(0);
    scoreSoFar(a);
  });

  /** The score so far at the end of every second: the changes add up to the score as it then stood, and to the run's score. */
  function scoreSoFar(a: RunAnalysis): void {
    let sofar = 0;
    let hits = 0;
    let misses = 0;
    for (const s of a.seconds) {
      sofar += s.scoreDelta;
      hits += s.hits;
      misses += s.misses;
      expect(sofar).toBe(clustersScore(hits, misses, s.startMs + s.ms));
    }
    expect(sofar).toBe(a.result.score);
  }

  it('analysis equals replay at the cap, for custom params and fuzzed input', () => {
    const capped: RunConfig = { drill: 'clusters', seed: 3, durationMs: CLUSTERS_CAP_MS, degPerCount: 0.01, params: { total: 300, radius1: 0.1, radius2: 0.15, radius3: 0.05 } };
    const log = clearLog(capped, 60, 1000);
    const a = analyzeRun(log);
    expect(a.result).toEqual(replay(log));
    checkInvariants(log, a);
    expect(a.endedAtMs).toBe(CLUSTERS_CAP_MS);
    expect(a.seconds).toHaveLength(120);
    scoreSoFar(a);
    // Seconds without a kill drain it.
    expect(a.seconds.some((s) => s.scoreDelta < 0)).toBe(true);
    expect(a.result.score).toBe(clustersScore(60, 5, CLUSTERS_CAP_MS));
    let ended = 0;
    for (let k = 0; k < 6; k++) {
      const total = 12 + 15 * k;
      const cfg: RunConfig = { drill: 'clusters', seed: 40 + k, durationMs: 4000 + 1000 * k, degPerCount: 0.01, params: { total } };
      const fuzzed = fuzzLog(cfg, k);
      const b = analyzeRun(fuzzed);
      expect(b.result).toEqual(replay(fuzzed));
      checkInvariants(fuzzed, b);
      if (b.result.hits === total) ended++;
    }
    // Some fuzzed runs reach their count and end early, with input still arriving after.
    expect(ended).toBeGreaterThan(0);
  });
});

describe('consistencyOf', () => {
  it('is 100 for identical samples', () => {
    expect(consistencyOf([200, 200, 200])).toBe(100);
  });

  it('follows the Monkeytype formula on the coefficient of variation', () => {
    const xs = [100, 300];
    const cv = 100 / 200;
    expect(consistencyOf(xs)).toBeCloseTo(100 * (1 - Math.tanh(cv + cv ** 3 / 3 + cv ** 5 / 5)), 12);
  });

  it('is null for fewer than 2 samples or a zero mean, and never below 0', () => {
    expect(consistencyOf([])).toBeNull();
    expect(consistencyOf([5])).toBeNull();
    expect(consistencyOf([0, 0, 0])).toBeNull();
    const c = consistencyOf([0, 0, 0, 0, 1000])!;
    expect(c).toBeGreaterThanOrEqual(0);
    expect(c).toBeLessThan(1);
  });
});

describe('performance', () => {
  /** 120 s with an event every 2-5 ms and a click every ~40 ms. */
  function busyLog(drill: DrillId, modifiers?: Partial<Modifiers>): RunLog {
    const cfg: RunConfig = { drill, seed: 42, durationMs: 120000, degPerCount: 0.01, modifiers };
    const rand = mulberry32(7);
    const w = new LogWriter(cfg, 60000);
    for (let t = 1; t < cfg.durationMs; t += 2 + Math.floor(rand() * 4)) {
      w.move(t, Math.round((rand() - 0.5) * 40), Math.round((rand() - 0.5) * 40));
      if (rand() < 0.08) w.down(t);
    }
    return w.finish();
  }

  it.each([
    ['gridshot', undefined],
    ['flicks', undefined],
    ['precision', { lifetimeMs: 800, shrinkTo: 0.5, moveDegPerSec: 20 }],
    ['tracking', undefined],
    ['clusters', undefined],
  ] as const)('a busy 120 s %s run analyses quickly', (drill, modifiers) => {
    const log = busyLog(drill, modifiers);
    expect(log.n).toBeGreaterThan(25000);
    analyzeRun(log); // warm up
    // The work, not the machine's load: this thread's CPU time, which the suite's other files and other
    // processes do not stretch as they stretch the wall clock. Alone the slowest drill (precision) costs
    // about 70 ms, so the bound still catches a regression of seven times.
    const c0 = process.threadCpuUsage();
    const a = analyzeRun(log);
    const c = process.threadCpuUsage(c0);
    const ms = (c.user + c.system) / 1000;
    expect(a.result).toEqual(replay(log));
    expect(a.seconds).toHaveLength(120);
    expect(ms).toBeLessThan(500);
  });
});

describe('the switching drills', () => {
  it('switchtrack has kills at their tick times and no clicks', () => {
    const { log, result } = scriptedSwitchTrackRun(4, 30000);
    const a = analyzeRun(log);
    expect(result.score).toBeGreaterThan(5);
    expect(a.kills).toHaveLength(result.score);
    for (const k of a.kills) expect(k.t % TICK_MS).toBe(0);
    expect(a.clicks).toEqual([]);
    expect(a.seconds.reduce((n, s) => n + s.hits, 0)).toBe(result.score);
    expect(a.seconds.reduce((n, s) => n + s.misses, 0)).toBe(0);
    expect(a.meanErrDeg).toBeNull();
  });

  it('analyzeRun(log).result deep-equals replay(log), for a scripted run of each', () => {
    const track = scriptedSwitchTrackRun(6, 30000).log;
    const flick = humanRun(runCfg('switchflick', 30000, 6)).log;
    for (const log of [track, flick]) {
      expect(analyzeRun(log).result).toEqual(replay(log));
    }
  });

  it('switchflick, like switchtrack, has no clicks, no misses and no hit map', () => {
    const { log, result } = humanRun(runCfg('switchflick', 30000, 6));
    const a = analyzeRun(log);
    expect(result.score).toBeGreaterThan(5);
    expect(a.kills).toHaveLength(result.score);
    expect(a.clicks).toEqual([]);
    expect(a.seconds.reduce((n, s) => n + s.hits, 0)).toBe(result.score);
    expect(a.seconds.reduce((n, s) => n + s.misses, 0)).toBe(0);
    expect(a.meanErrDeg).toBeNull();
  });
});
