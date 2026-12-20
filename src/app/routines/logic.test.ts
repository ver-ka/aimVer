import { describe, expect, it } from 'vitest';
import { ROUTINES } from '../../preset';
import { RULES_VERSION, Run, SWITCH_RULES, anglesTo, type DrillId } from '../../sim';
import type { PlaylistResult, RunSummary } from '../../store';
import {
  ACCURACY_THRESHOLDS,
  SWITCHFLICK_KILLS_PER_SEC,
  currentLevel,
  doneToday,
  lastCellText,
  lastResult,
  levelOf,
  levelSuggestion,
  pickAt,
  routineResults,
  stepAccuracy,
  stepLine,
  suggestedRoutine,
  warmupRunIds,
} from './logic';

let seq = 0;
interface S {
  drill?: DrillId;
  acc?: number;
  score?: number;
  warmup?: boolean;
}

function result(presetId: string, at: string, steps: S[], over: Partial<PlaylistResult> = {}): PlaylistResult {
  seq++;
  const id = `p${String(seq).padStart(4, '0')}`;
  return {
    id,
    at,
    rules: RULES_VERSION,
    presetId,
    presetHash: `h-${presetId}`,
    presetName: presetId,
    preset: { id: presetId, name: presetId, steps: steps.map((s) => ({ drill: s.drill ?? 'gridshot', ...(s.warmup ? { warmup: true } : {}) })) } as unknown as PlaylistResult['preset'],
    seed: 1,
    steps: steps.map((s, i) => ({
      runId: `${id}-s${i}`,
      drill: s.drill ?? 'gridshot',
      plannedMs: 30000,
      endedAtMs: 30000,
      score: s.score ?? 100,
      hits: 1,
      shots: 1,
      accuracy: s.acc ?? 0.9,
    })),
    mouseId: 'm',
    mouseName: 'mouse',
    dpi: 800,
    cm360: 34,
    gameId: null,
    raw: true,
    ...over,
  };
}

function run(over: Partial<RunSummary> & { at: string }): RunSummary {
  seq++;
  return {
    id: `r${seq}`,
    drill: 'gridshot',
    durationMs: 30000,
    seed: 1,
    score: 1000,
    hits: 90,
    shots: 100,
    accuracy: 0.9,
    mouseId: 'm',
    mouseName: 'mouse',
    dpi: 800,
    cm360: 34,
    gameId: null,
    raw: true,
    rules: RULES_VERSION,
    ...over,
  };
}

const T = (n: number): string => new Date(Date.UTC(2026, 11, 1, 12, n)).toISOString();
const core = (l: number): string => `routine-core-${l}`;

describe('thresholds and stepAccuracy', () => {
  it('has the brief thresholds', () => {
    for (const d of ['gridshot', 'flicks', 'precision', 'clusters'] as const) expect(ACCURACY_THRESHOLDS[d]).toEqual({ up: 0.85, down: 0.7 });
    // switch flicking is judged by kills per second, not accuracy (accuracy follows button use)
    expect('switchflick' in ACCURACY_THRESHOLDS).toBe(false);
    expect(SWITCHFLICK_KILLS_PER_SEC).toEqual({ up: 1, down: 0.5 });
    expect(ACCURACY_THRESHOLDS.tracking).toEqual({ up: 0.65, down: 0.4 });
    expect(ACCURACY_THRESHOLDS.switchtrack).toEqual({ up: 0.8, down: 0.6 });
  });
  it('tracking reads its on-target score, others their accuracy', () => {
    expect(stepAccuracy('tracking', 64, 0)).toBe(0.64);
    expect(stepAccuracy('tracking', 150, 0)).toBe(1);
    expect(stepAccuracy('tracking', -5, 0)).toBe(0);
    expect(stepAccuracy('flicks', 4, 0.9)).toBe(0.9);
    expect(stepAccuracy('switchtrack', 4, 0.7)).toBe(0.7);
  });
});

describe('warmupRunIds', () => {
  it('collects warm-up step run ids', () => {
    const r = result(core(1), T(0), [{ warmup: true }, {}, { warmup: true }]);
    expect(warmupRunIds([r])).toEqual(new Set([r.steps[0].runId, r.steps[2].runId]));
  });
  it('survives corrupt entries', () => {
    const a = result(core(1), T(0), [{}, {}]);
    (a as { preset: unknown }).preset = {};
    const b = result(core(1), T(1), [{ warmup: true }, {}, {}]);
    (b.preset as { steps: unknown[] }).steps.length = 1;
    const c = result(core(1), T(2), [{}]);
    (c as { preset: unknown }).preset = null;
    const d = result(core(1), T(3), [{}]);
    (d as { steps: unknown }).steps = undefined;
    expect(() => warmupRunIds([a, b, c, d])).not.toThrow();
    expect(warmupRunIds([a, c, d]).size).toBe(0);
    expect(warmupRunIds([b])).toEqual(new Set([b.steps[0].runId]));
  });
});

describe('routineResults and levelOf', () => {
  it('filters to the routine, of any rules, newest first', () => {
    const a = result(core(1), T(1), [{}]);
    const b = result(core(3), T(3), [{}]);
    const old = result(core(2), T(2), [{}], { rules: RULES_VERSION - 1 });
    const other = result('routine-tracking-1', T(4), [{}]);
    const custom = result('custom-x', T(5), [{}]);
    const out = routineResults([a, old, other, custom, b], 'core');
    expect(out.map((r) => r.id)).toEqual([b.id, old.id, a.id]);
  });
  it('a result of older rules still sets the level and done today', () => {
    const old = result(core(2), '2026-12-18T15:00:00.000Z', [{}], { rules: RULES_VERSION - 1 });
    const results = routineResults([old], 'core');
    expect(currentLevel(results, null)).toBe(2);
    expect(doneToday(results, Date.parse('2026-12-18T17:00:00.000Z'))).toBe(true);
  });
  it('skips results whose at does not parse, and empty entries', () => {
    const good = result(core(1), T(1), [{}]);
    const bad = result(core(2), 'nope', [{}]);
    const missing = result(core(2), T(2), [{}]);
    (missing as { at: unknown }).at = undefined;
    const out = routineResults([bad, good, missing, null as unknown as PlaylistResult], 'core');
    expect(out.map((r) => r.id)).toEqual([good.id]);
  });
  it('levelOf is the level or 1', () => {
    expect(levelOf(result(core(3), T(0), [{}]))).toBe(3);
    expect(levelOf(result('custom-x', T(0), [{}]))).toBe(1);
  });
});

describe('results of the old 45 s steps', () => {
  it('a 45 s result still sets the level and done today', () => {
    const old = result(core(2), '2026-12-18T15:00:00.000Z', [{ warmup: true }, {}, {}]);
    (old.preset as { steps: { durationMs?: number }[] }).steps.forEach((s) => (s.durationMs = 45000));
    old.presetHash = 'hash-of-the-45s-level';
    const results = routineResults([old], 'core');
    expect(currentLevel(results, null)).toBe(2);
    expect(doneToday(results, Date.parse('2026-12-18T17:00:00.000Z'))).toBe(true);
  });
});

describe('currentLevel', () => {
  const r2 = result(core(2), '2026-12-10T10:00:00.000Z', [{}]);
  it('no results: pick level, else 1', () => {
    expect(currentLevel([], { level: 3, at: T(0) })).toBe(3);
    expect(currentLevel([], null)).toBe(1);
  });
  it('no pick: the newest result', () => {
    expect(currentLevel([r2], null)).toBe(2);
  });
  it('a pick newer than the newest result wins', () => {
    expect(currentLevel([r2], { level: 3, at: '2026-12-11T00:00:00.000Z' })).toBe(3);
  });
  it('a result newer than the pick wins', () => {
    expect(currentLevel([r2], { level: 3, at: '2026-12-09T00:00:00.000Z' })).toBe(2);
  });
  it('a future-dated result beats the pick only until a newer pick', () => {
    const future = result(core(1), '2027-06-01T00:00:00.000Z', [{}]);
    expect(currentLevel([future, r2], { level: 3, at: '2026-12-18T00:00:00.000Z' })).toBe(1);
    expect(currentLevel([future, r2], { level: 3, at: '2027-06-02T00:00:00.000Z' })).toBe(3);
  });
  it('an unparsable at loses', () => {
    expect(currentLevel([r2], { level: 3, at: 'nope' })).toBe(2);
    const bad = result(core(1), 'nope', [{}]);
    expect(currentLevel([bad], { level: 3, at: '2026-12-09T00:00:00.000Z' })).toBe(3);
  });
  it('clamps to the routine level count', () => {
    const pg = result('routine-pre-game', T(0), [{}]);
    expect(currentLevel([pg], { level: 3, at: '2000-01-01T00:00:00.000Z' })).toBe(1);
    expect(currentLevel([], { level: 9, at: T(0) })).toBe(3);
  });
});

describe('pickAt', () => {
  const now = Date.parse('2026-12-18T12:00:00.000Z');
  it('is now when every result is older', () => {
    expect(pickAt([result(core(2), '2026-12-18T11:00:00.000Z', [{}])], now)).toBe('2026-12-18T12:00:00.000Z');
    expect(pickAt([], now)).toBe('2026-12-18T12:00:00.000Z');
  });
  it('is just past a result stamped ahead by a fast clock, so the pick shows', () => {
    const future = result(core(1), '2026-12-18T12:05:00.000Z', [{}]);
    const at = pickAt([future, result(core(1), '2026-12-17T12:00:00.000Z', [{}])], now);
    expect(at).toBe('2026-12-18T12:05:00.001Z');
    expect(currentLevel([future], { level: 3, at })).toBe(3);
  });
  it('skips a result whose at does not parse', () => {
    expect(pickAt([result(core(1), 'nope', [{}])], now)).toBe('2026-12-18T12:00:00.000Z');
  });
});

describe('results with a switching step and no switching rules number', () => {
  // the stored results of before the switching rework: rules 5, no switchRules, a switching step in the core preset
  const withSwitch = (at: string) => {
    const r = result(core(2), at, [{ drill: 'gridshot', acc: 0.9 }, { drill: 'switchtrack', acc: 0.9 }, { drill: 'switchflick', acc: 0.9 }]);
    expect('switchRules' in r).toBe(false);
    return r;
  };
  it('still set the level and done today', () => {
    const results = routineResults([withSwitch('2026-12-18T15:00:00.000Z'), withSwitch('2026-12-17T15:00:00.000Z'), withSwitch('2026-12-16T15:00:00.000Z')], 'core');
    expect(currentLevel(results, null)).toBe(2);
    expect(doneToday(results, Date.parse('2026-12-18T17:00:00.000Z'))).toBe(true);
  });
  it('still count toward a level suggestion', () => {
    const rs = [withSwitch(T(3)), withSwitch(T(2)), withSwitch(T(1))];
    expect(levelSuggestion(rs, 2, 3)).toEqual({ kind: 'up', to: 3 });
  });
});

describe('old switching results are not judged on their switch flicking step', () => {
  // click-era: switch flicking carried click accuracy, not hold time, so it is not comparable to today's thresholds
  const oldFlick = (at: string, acc = 0.8, others: S[] = []) => result(core(2), at, [{ drill: 'switchflick', acc }, ...others]);
  const newFlick = (at: string, others: S[] = []) => result(core(2), at, [{ drill: 'switchflick', acc: 0.9, score: 40 }, ...others], { switchRules: SWITCH_RULES });
  it('three old results with only a click-era switch flicking step give no hint', () => {
    expect(levelSuggestion([oldFlick(T(3)), oldFlick(T(2)), oldFlick(T(1))], 2, 3)).toBeNull();
  });
  it('a mixed window judges the old result on its other steps only', () => {
    const g = [{ drill: 'gridshot' as const, acc: 0.9 }];
    // the old result's click-era 0.05 would have read weak; it is skipped, so the window is strong
    expect(levelSuggestion([newFlick(T(3), g), newFlick(T(2), g), oldFlick(T(1), 0.05, g)], 2, 3)).toEqual({ kind: 'up', to: 3 });
  });
});

describe('playing the switching routine at a good level', () => {
  // Real switch flicking sims on the routine's own level-1 params: the button is held for the whole run, and the
  // aim snaps to a target `travelMs` after the last kill (or the start), then stays on it until it dies.
  const step = ROUTINES.find((r) => r.id === 'switching')!.levels[0].steps[1];
  function play(travelMs: number, seed: number): { killsPerSec: number; accuracy: number } {
    const cfg = { drill: 'switchflick' as const, seed, durationMs: 30000, degPerCount: 0.01, params: step.params as never };
    const run = new Run(cfg);
    run.down(1);
    let kills = 0;
    let freeAt = 1 + travelMs;
    for (let t = 8; t < cfg.durationMs; t += 8) {
      run.advance(t);
      if (run.liveScore() > kills) {
        kills = run.liveScore();
        freeAt = t + travelMs;
      }
      if (t >= freeAt) {
        const tg = run.targets()[0];
        const want = anglesTo(tg.x, tg.y, tg.z);
        run.move(t, Math.round(-(want.yaw - run.aim.yaw) / 0.01), Math.round(-(want.pitch - run.aim.pitch) / 0.01));
      }
    }
    run.up(cfg.durationMs - 1);
    run.advance(cfg.durationMs);
    const r = run.result();
    return { killsPerSec: r.score / 30, accuracy: stepAccuracy('switchflick', r.score, r.accuracy) };
  }
  const asResults = (p: { killsPerSec: number; accuracy: number }, level: number) =>
    [3, 2, 1].map((n) =>
      result(`routine-switching-${level}`, T(n), [{ drill: 'switchflick', acc: p.accuracy, score: p.killsPerSec * 30 }, { drill: 'switchtrack', acc: 0.8 }], { switchRules: SWITCH_RULES }),
    );

  it('a quick hand (about 1 kill/s) is told to go up; a slow one (about 0.5 or less) to go down', () => {
    const fast = play(700, 3);
    const slow = play(2000, 3);
    expect(fast.killsPerSec).toBeGreaterThanOrEqual(1);
    expect(slow.killsPerSec).toBeLessThanOrEqual(0.5);
    expect(levelSuggestion(asResults(fast, 1), 1, 3)).toEqual({ kind: 'up', to: 2 });
    expect(levelSuggestion(asResults(slow, 2), 2, 3)).toEqual({ kind: 'down', to: 1 });
  });
});

describe('switch flicking is judged by kills per second', () => {
  const at = (kps: number, acc: number, level: number) =>
    [3, 2, 1].map((n) => result(`routine-switching-${level}`, T(n), [{ drill: 'switchflick', acc, score: kps * 30 }], { switchRules: SWITCH_RULES }));
  it('a press-per-target style (accuracy 1.0, 0.3 kills/s) is told down, not up', () => {
    expect(levelSuggestion(at(0.3, 1, 2), 2, 3)).toEqual({ kind: 'down', to: 1 });
  });
  it('1.0 kills/s is strong whatever the accuracy; just under is not', () => {
    expect(levelSuggestion(at(1, 0.05, 1), 1, 3)).toEqual({ kind: 'up', to: 2 });
    expect(levelSuggestion(at(0.99, 1, 1), 1, 3)).toBeNull();
  });
  it('0.5 kills/s is not weak; just under is', () => {
    expect(levelSuggestion(at(0.5, 0.05, 2), 2, 3)).toBeNull();
    expect(levelSuggestion(at(0.49, 1, 2), 2, 3)).toEqual({ kind: 'down', to: 1 });
  });
  it('divides by the seconds the step ran', () => {
    const r = (n: number) => result(`routine-switching-1`, T(n), [{ drill: 'switchflick', acc: 0.1, score: 30 }], { switchRules: SWITCH_RULES });
    const rs = [3, 2, 1].map(r);
    for (const x of rs) x.steps[0].endedAtMs = 60000; // 30 kills in 60 s is 0.5/s
    expect(levelSuggestion(rs, 1, 3)).toBeNull();
  });
});

describe('levelSuggestion', () => {
  const strong = (at: string, level = 2) => result(core(level), at, [{ acc: 0.85 }, { drill: 'flicks', acc: 0.9 }]);
  const weak = (at: string, level = 2) => result(core(level), at, [{ acc: 0.69 }, { drill: 'flicks', acc: 0.9 }]);
  it('three strong at the exact up thresholds go up', () => {
    const rs = [strong(T(3)), strong(T(2)), strong(T(1))];
    expect(levelSuggestion(rs, 2, 3)).toEqual({ kind: 'up', to: 3 });
  });
  it('tracking 64 is not strong and 65 is', () => {
    const t = (score: number, at: string) => result(core(2), at, [{ drill: 'tracking', score, acc: 0 }]);
    expect(levelSuggestion([t(64, T(3)), t(65, T(2)), t(65, T(1))], 2, 3)).toBeNull();
    expect(levelSuggestion([t(65, T(3)), t(65, T(2)), t(65, T(1))], 2, 3)).toEqual({ kind: 'up', to: 3 });
  });
  it('switchtrack up threshold 0.8', () => {
    const t = (acc: number, at: string) => result(core(2), at, [{ drill: 'switchtrack', acc }], { switchRules: SWITCH_RULES });
    expect(levelSuggestion([t(0.8, T(3)), t(0.8, T(2)), t(0.79, T(1))], 2, 3)).toBeNull();
    expect(levelSuggestion([t(0.8, T(3)), t(0.8, T(2)), t(0.8, T(1))], 2, 3)).toEqual({ kind: 'up', to: 3 });
  });
  it('two strong give null; the top level gives null', () => {
    expect(levelSuggestion([strong(T(2)), strong(T(1))], 2, 3)).toBeNull();
    expect(levelSuggestion([strong(T(3), 3), strong(T(2), 3), strong(T(1), 3)], 3, 3)).toBeNull();
  });
  it('only the 3 newest at the level count; other levels are skipped', () => {
    const rs = [strong(T(5)), strong(T(4), 1), strong(T(3)), strong(T(2)), weak(T(1))];
    expect(levelSuggestion(rs, 2, 3)).toEqual({ kind: 'up', to: 3 });
    expect(levelSuggestion([weak(T(5)), strong(T(4)), strong(T(3)), strong(T(2))], 2, 3)).toBeNull();
  });
  it('counts only results of the current rules', () => {
    const oldStrong = (at: string) => result(core(2), at, [{ acc: 0.95 }], { rules: RULES_VERSION - 1 });
    expect(levelSuggestion([oldStrong(T(3)), oldStrong(T(2)), oldStrong(T(1))], 2, 3)).toBeNull();
    expect(levelSuggestion([oldStrong(T(4)), strong(T(3)), strong(T(2)), strong(T(1))], 2, 3)).toEqual({ kind: 'up', to: 3 });
  });
  it('a step of an unknown drill is not judged, and never throws', () => {
    const odd = (at: string) => result(core(2), at, [{ drill: 'nosuchdrill' as DrillId, acc: 0 }, { acc: 0.95 }]);
    expect(() => levelSuggestion([odd(T(3)), odd(T(2)), odd(T(1))], 2, 3)).not.toThrow();
    expect(levelSuggestion([odd(T(3)), odd(T(2)), odd(T(1))], 2, 3)).toEqual({ kind: 'up', to: 3 });
    const allOdd = (at: string) => result(core(2), at, [{ drill: 'nosuchdrill' as DrillId, acc: 0 }]);
    expect(levelSuggestion([allOdd(T(3)), allOdd(T(2)), allOdd(T(1))], 2, 3)).toBeNull();
  });
  it('a result whose steps are not a list is not judged, and never throws', () => {
    const broken = strong(T(4));
    (broken as { steps: unknown }).steps = undefined;
    const rs = [broken, strong(T(3)), strong(T(2))];
    expect(() => levelSuggestion(rs, 2, 3)).not.toThrow();
    expect(levelSuggestion(rs, 2, 3)).toBeNull();
  });
  it('three weak go down, never below 1', () => {
    const rs = [weak(T(3)), weak(T(2)), weak(T(1))];
    expect(levelSuggestion(rs, 2, 3)).toEqual({ kind: 'down', to: 1 });
    expect(levelSuggestion([weak(T(3), 1), weak(T(2), 1), weak(T(1), 1)], 1, 3)).toBeNull();
  });
  it('weak is at least half of the steps below down; 0.70 is not below', () => {
    const half = (at: string) => result(core(2), at, [{ acc: 0.69 }, { acc: 0.7 }]);
    expect(levelSuggestion([half(T(3)), half(T(2)), half(T(1))], 2, 3)).toEqual({ kind: 'down', to: 1 });
    const fine = (at: string) => result(core(2), at, [{ acc: 0.7 }, { acc: 0.7 }]);
    expect(levelSuggestion([fine(T(3)), fine(T(2)), fine(T(1))], 2, 3)).toBeNull();
    const third = (at: string) => result(core(2), at, [{ acc: 0.69 }, { acc: 0.7 }, { acc: 0.7 }]);
    expect(levelSuggestion([third(T(3)), third(T(2)), third(T(1))], 2, 3)).toBeNull();
  });
  it('a warm-up step at 0% does not make a run weak or stop it being strong', () => {
    const w = (at: string) => result(core(2), at, [{ warmup: true, acc: 0 }, { acc: 0.9 }, { acc: 0.9 }]);
    const rs = [w(T(3)), w(T(2)), w(T(1))];
    expect(levelSuggestion(rs, 2, 3)).toEqual({ kind: 'up', to: 3 });
    const w2 = (at: string) => result(core(2), at, [{ warmup: true, acc: 0 }, { acc: 0.9 }, { acc: 0.75 }]);
    expect(levelSuggestion([w2(T(3)), w2(T(2)), w2(T(1))], 2, 3)).toBeNull();
  });
});

describe('doneToday', () => {
  const now = Date.parse('2026-12-18T15:00:00.000Z');
  it('compares Eastern days', () => {
    expect(doneToday([result(core(1), '2026-12-18T05:00:00.000Z', [{}])], now)).toBe(true);
    expect(doneToday([result(core(1), '2026-12-18T04:59:00.000Z', [{}])], now)).toBe(false);
    expect(doneToday([], now)).toBe(false);
  });
  it('a result whose at does not parse is not today, and never throws', () => {
    const bad = result(core(1), 'nope', [{}]);
    expect(() => doneToday([bad], now)).not.toThrow();
    expect(doneToday([bad, result(core(1), '2026-12-18T05:00:00.000Z', [{}])], now)).toBe(true);
  });
});

describe('suggestedRoutine', () => {
  const now = Date.parse('2026-12-16T15:00:00.000Z'); // Wednesday
  const coreToday = result(core(1), '2026-12-16T14:00:00.000Z', [{}]);
  const skillRun = (drill: DrillId, sec: number, at = '2026-12-15T15:00:00.000Z', id?: string) => run({ drill, durationMs: sec * 1000, at, ...(id ? { id } : {}) });

  it('no core today gives core', () => {
    expect(suggestedRoutine([], [], now)).toEqual({ id: 'core', reason: 'not done today' });
  });
  it('core done, all zero gives tracking', () => {
    expect(suggestedRoutine([coreToday], [], now)).toEqual({ id: 'tracking', reason: 'least played this week' });
  });
  it('core done, switching least gives switching (maps drills through skills)', () => {
    const runs = [skillRun('tracking', 60), skillRun('gridshot', 30), skillRun('precision', 30), skillRun('switchflick', 10), skillRun('switchtrack', 10)];
    expect(suggestedRoutine([coreToday], runs, now)).toEqual({ id: 'switching', reason: 'least played this week' });
  });
  it('ties go tracking, clicking, switching', () => {
    const runs = [skillRun('tracking', 30), skillRun('gridshot', 30)];
    expect(suggestedRoutine([coreToday], runs, now)?.id).toBe('switching');
    const runs2 = [skillRun('switchflick', 30)];
    expect(suggestedRoutine([coreToday], runs2, now)?.id).toBe('tracking');
  });
  it('core played today under older rules counts as done', () => {
    const oldCore = result(core(1), '2026-12-16T14:00:00.000Z', [{}], { rules: RULES_VERSION - 1 });
    expect(suggestedRoutine([oldCore], [], now)).toEqual({ id: 'tracking', reason: 'least played this week' });
    const oldTr = result('routine-tracking-1', '2026-12-16T13:00:00.000Z', [{ drill: 'tracking' }], { rules: RULES_VERSION - 1 });
    expect(suggestedRoutine([oldCore, oldTr], [], now)).toBeNull();
  });
  it('null when the focus routine is done today', () => {
    const tr = result('routine-tracking-1', '2026-12-16T13:00:00.000Z', [{ drill: 'tracking' }]);
    expect(suggestedRoutine([coreToday, tr], [], now)).toBeNull();
  });
  it('a run at 23:59 Sunday and one at 00:01 Monday are in different weeks', () => {
    const mon = Date.parse('2026-12-14T06:00:00.000Z');
    const coreMon = result(core(1), '2026-12-14T05:30:00.000Z', [{}]);
    const runs = [
      run({ drill: 'tracking', durationMs: 20000, at: '2026-12-14T05:01:00.000Z' }), // Mon 00:01 ET: counted
      run({ drill: 'gridshot', durationMs: 99000, at: '2026-12-14T04:59:00.000Z' }), // Sun 23:59 ET: last week
      run({ drill: 'switchflick', durationMs: 30000, at: '2026-12-14T05:02:00.000Z' }),
    ];
    expect(suggestedRoutine([coreMon], runs, mon)).toEqual({ id: 'clicking', reason: 'least played this week' });
  });
  it('a warm-up run is not counted', () => {
    const pl = result(core(1), '2026-12-16T14:00:00.000Z', [{ warmup: true }, {}]);
    const warmRun = run({ drill: 'tracking', durationMs: 50000, at: '2026-12-15T15:00:00.000Z', id: pl.steps[0].runId });
    const runs = [warmRun, skillRun('gridshot', 30), skillRun('switchflick', 30)];
    expect(suggestedRoutine([pl], runs, now)).toEqual({ id: 'tracking', reason: 'least played this week' });
  });
  it('uses endedAtMs when a run ended early', () => {
    const runs = [run({ drill: 'tracking', durationMs: 60000, endedAtMs: 5000, at: '2026-12-15T15:00:00.000Z' }), skillRun('gridshot', 10), skillRun('switchflick', 10)];
    expect(suggestedRoutine([coreToday], runs, now)?.id).toBe('tracking');
  });
});

describe('lastResult', () => {
  const a = result(core(1), T(1), [{}]);
  const b = result(core(1), T(2), [{}]);
  const old = result(core(1), T(3), [{}], { rules: RULES_VERSION - 1 });
  const hash = `h-${core(1)}`;
  it('is the newest current result with the hash, skipping excludeId', () => {
    const list = [old, b, a];
    expect(lastResult(list, hash)?.id).toBe(b.id);
    expect(lastResult(list, hash, b.id)?.id).toBe(a.id);
    expect(lastResult(list, 'nope')).toBeNull();
    expect(lastResult([a], hash, a.id)).toBeNull();
  });
});

describe('stepLine', () => {
  it('shows last when there is one', () => {
    expect(stepLine('flicks', 4.21, 0.91, { score: 3.98, accuracy: 0.88 })).toBe('flicks 4.21 · 91% · last 3.98 · 88%');
  });
  it('omits last otherwise', () => {
    expect(stepLine('flicks', 4.21, 0.91, null)).toBe('flicks 4.21 · 91%');
  });
  it('tracking shows on-target as the percent', () => {
    expect(stepLine('tracking', 62.34, 0, { score: 50, accuracy: 0 })).toBe('tracking 62.3 · 62% · last 50.0 · 50%');
  });
});

describe('lastCellText', () => {
  it('is the last figure and accuracy; tracking its on-target % alone', () => {
    expect(lastCellText('flicks', { score: 3.98, scoreText: '3.98', accuracy: 0.88 })).toBe('3.98 · 88%');
    expect(lastCellText('tracking', { score: 48.1, scoreText: '48.1', accuracy: 0 })).toBe('48.1%');
  });
});

describe('routines sanity', () => {
  it('core has levels', () => expect(ROUTINES.find((r) => r.id === 'core')!.levels.length).toBe(3));
});
