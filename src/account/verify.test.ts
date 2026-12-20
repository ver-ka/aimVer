import { describe, expect, it } from 'vitest';
import { analyzeRun } from '../stats';
import { degPerCount } from '../sens';
import { SWITCH_RULES, LogWriter, mulberry32, packIncoming, replay, resolveParams, resolveVariant, Run, type ArcadeConfig, type DrillId, type Incoming, type RunConfig, type RunLog, type RunResult } from '../sim';
import { dailyConfig, type DailyToday } from '../daily/def';
import { K, countsTo, logOf, type Ev } from '../../e2e/scripts';
import { BOARDS } from './boards';
import { inhuman } from './plausibility';
import { parseRunSummary } from './summary';
import { badShape, ineligible, roomTiming, verifyDailyRun, verifyRoomRun, verifyRun, type RoomRoundCheck, type VerifyFailure } from './verify';
import { TICKET_EARLY_MS } from './ticket';
import { resolveRoomSettings, roundRunConfig, type RoundConfig } from '../rooms/settings';
import { arcadeRun, arcadeRunCfg, humanRun, humanRuns, perfectRun, runCfg, scriptedSwitchFlickRun, scriptedSwitchTrackRun, summaryFor, underTop } from './testing';

/** A log of `times` under cfg: moves of no counts, or clicks where `click(i)`. */
function logAt(cfg: RunConfig, times: ArrayLike<number>, click: (i: number) => boolean = () => false): RunLog {
  const n = times.length;
  const kind = new Uint8Array(n);
  for (let i = 0; i < n; i++) kind[i] = click(i) ? 1 : 0;
  return { cfg, n, t: Float64Array.from(times), dx: new Int32Array(n), dy: new Int32Array(n), kind };
}

/** `count` times from `from`, evenly over `span` ms (the last at from + span), on the microsecond grid. */
const spread = (count: number, from: number, span: number): number[] =>
  Array.from({ length: count }, (_, i) => Math.round((from + (count === 1 ? 0 : (i * span) / (count - 1))) * 1000) / 1000);

/** `log` with a move of no counts appended at `t`. */
function withMoveAt(log: RunLog, t: number): RunLog {
  const grow = <A extends Float64Array | Int32Array | Uint8Array>(a: A, v: number): A => {
    const out = new (a.constructor as new (n: number) => A)(log.n + 1);
    out.set(a.subarray(0, log.n));
    out[log.n] = v;
    return out;
  };
  return { cfg: log.cfg, n: log.n + 1, t: grow(log.t, t), dx: grow(log.dx, 0), dy: grow(log.dy, 0), kind: grow(log.kind, 0) };
}

function failure(r: ReturnType<typeof verifyRun> | ReturnType<typeof verifyDailyRun> | ReturnType<typeof verifyRoomRun>): VerifyFailure | null {
  return r.ok ? null : r.failure;
}

// Honest runs of 60 s (tracking above all) take a second or more to build: each is built once.
const honestRuns = new Map<string, ReturnType<typeof humanRun>>();
function honest(drill: DrillId, ms: number): ReturnType<typeof humanRun> {
  const key = `${drill} ${ms}`;
  let run = honestRuns.get(key);
  if (!run) honestRuns.set(key, (run = humanRun(runCfg(drill, ms, 11))));
  return run;
}

// Clusters cleared early: a perfect run at 120 ms a kill, built once.
let clearedRun: ReturnType<typeof perfectRun> | undefined;
const cleared = (): ReturnType<typeof perfectRun> => (clearedRun ??= perfectRun(runCfg('clusters', 120000, 5), 120));

describe('verifyRun: honest runs', { timeout: 30000 }, () => {
  it.each(BOARDS.map((b) => [b.drill, b.durationMs] as const))('%s %i verifies with the replayed numbers', (drill, ms) => {
    const run = honest(drill, ms);
    const r = verifyRun(summaryFor(run), run.log);
    expect(failure(r)).toBeNull();
    if (!r.ok) return;
    const res = replay(run.log);
    expect(r.result).toEqual(res);
    expect(r.analysis.result).toBe(r.result);
    expect(r.summary).toMatchObject({ drill, durationMs: ms, seed: 11, score: res.score, hits: res.hits, shots: res.shots, accuracy: res.accuracy });
    expect('endedAtMs' in r.summary).toBe(res.endedAtMs < ms);
  });

  it('clusters cleared early verifies with endedAtMs set, under the cap, and total recomputed', () => {
    const run = cleared();
    const r = verifyRun(summaryFor(run, { total: 99 }), run.log);
    expect(failure(r)).toBeNull();
    if (!r.ok) return;
    expect(r.summary.endedAtMs).toBe(replay(run.log).endedAtMs);
    expect(r.summary.endedAtMs).toBeLessThan(120000);
    expect(r.summary.total).toBe(150);
  });

  it('firstClusters and a stray total are dropped', () => {
    const run = honest('gridshot', 30000);
    const r = verifyRun({ ...summaryFor(run), total: 3, firstClusters: true }, run.log);
    expect(failure(r)).toBeNull();
    expect(r.ok && 'total' in r.summary).toBe(false);
    expect(r.ok && 'firstClusters' in r.summary).toBe(false);
  });
  it('humanRuns (the live suite picks one under a real board top): every one verifies and none looks inhuman, down to a few hits', () => {
    const cfg = runCfg('gridshot', 15000, 4242);
    const scores: number[] = [];
    for (const run of humanRuns(cfg)) {
      const r = verifyRun(summaryFor(run), run.log);
      expect(failure(r)).toBeNull();
      if (r.ok) expect(inhuman(run.log, r.analysis)).toBeNull();
      scores.push(run.result.score);
    }
    // The idle stretches bring the score down to a fraction of the plain runs'.
    expect(Math.min(...scores)).toBeLessThan(Math.max(...scores) / 5);
    expect(underTop(Math.min(...scores), Math.max(...scores) / 5)).toBe(true);
    expect(underTop(100, 90)).toBe(false);
    expect(underTop(99, 90)).toBe(true);
    expect(underTop(1e9, null)).toBe(true);
  });
});

describe('verifyRun: refused', { timeout: 30000 }, () => {
  const run = honest('gridshot', 30000);
  const s = summaryFor(run);
  const withCfg = (over: Partial<RunConfig>): RunLog => ({ ...run.log, cfg: { ...run.log.cfg, ...over } });

  it('a changed number is a mismatch carrying both sets', () => {
    const res = replay(run.log);
    const r = verifyRun({ ...s, score: s.score + 1 }, run.log);
    expect(failure(r)).toEqual({
      kind: 'mismatch',
      submitted: { score: s.score + 1, hits: s.hits, shots: s.shots, accuracy: s.accuracy, endedAtMs: 30000 },
      replayed: { score: res.score, hits: res.hits, shots: res.shots, accuracy: res.accuracy, endedAtMs: 30000 },
    });
  });

  it("one hit's click removed from the log is a mismatch", () => {
    const hitT = analyzeRun(run.log).clicks.find((c) => c.hit)!.t;
    const i = Array.from(run.log.kind).findIndex((k, j) => k === 1 && run.log.t[j] === hitT);
    const keep = (a: ArrayLike<number>, C: { from(x: number[]): unknown }) => C.from(Array.from(a).filter((_, j) => j !== i));
    const log = {
      cfg: run.log.cfg,
      n: run.log.n - 1,
      t: keep(run.log.t, Float64Array) as Float64Array,
      dx: keep(run.log.dx, Int32Array) as Int32Array,
      dy: keep(run.log.dy, Int32Array) as Int32Array,
      kind: keep(run.log.kind, Uint8Array) as Uint8Array,
    };
    expect(failure(verifyRun(s, log))?.kind).toBe('mismatch');
  });

  it('endedAtMs must be the replay’s exactly when it ended early (S5)', () => {
    expect(failure(verifyRun({ ...s, endedAtMs: 29000 }, run.log))).toMatchObject({ kind: 'mismatch', submitted: { endedAtMs: 29000 }, replayed: { endedAtMs: 30000 } });
    const early = cleared();
    const es = summaryFor(early);
    const end = es.endedAtMs!;
    expect(failure(verifyRun({ ...es, endedAtMs: end + 2 }, early.log))?.kind).toBe('mismatch');
    const noEnd = { ...es };
    delete noEnd.endedAtMs;
    expect(failure(verifyRun(noEnd, early.log))).toMatchObject({ kind: 'mismatch', submitted: { endedAtMs: 120000 }, replayed: { endedAtMs: end } });
  });

  it('an event after a drill ended early is late; one inside the ending tick is not', () => {
    const run = cleared();
    const s = summaryFor(run);
    const last = run.log.t[run.log.n - 1];
    expect(last).toBeGreaterThanOrEqual(s.endedAtMs!);
    expect(last).toBeLessThan(s.endedAtMs! + 2);
    expect(failure(verifyRun(s, withMoveAt(run.log, s.endedAtMs! + 2)))).toEqual({ kind: 'shape', why: 'late' });
    expect(failure(verifyRun(s, withMoveAt(run.log, 60000)))).toEqual({ kind: 'shape', why: 'late' });
    expect(failure(verifyRun(s, withMoveAt(run.log, s.endedAtMs! + 1.999)))).toBeNull();
  });

  it('ineligible runs, each for its reason', () => {
    const p = resolveParams('gridshot');
    const why = (sum: typeof s, log: RunLog) => failure(verifyRun(sum, log));
    expect(why(s, withCfg({ params: { ...p, radius: 0.6 } }))).toEqual({ kind: 'ineligible', why: 'params' });
    expect(why(s, withCfg({ params: undefined }))).toEqual({ kind: 'ineligible', why: 'params' });
    expect(why(s, withCfg({ modifiers: { suddenDeath: true } }))).toEqual({ kind: 'ineligible', why: 'modifiers' });
    expect(why({ ...s, rules: 4 }, run.log)).toEqual({ kind: 'ineligible', why: 'rules' });
    // An older local summary without rules parses (history) but never verifies.
    const noRules: Record<string, unknown> = { ...s };
    delete noRules.rules;
    const parsed = parseRunSummary(noRules);
    expect(parsed).not.toBeNull();
    expect(why(parsed!, run.log)).toEqual({ kind: 'ineligible', why: 'rules' });
    expect(why({ ...s, playlistId: 'p' }, run.log)).toEqual({ kind: 'ineligible', why: 'playlist' });
    expect(why({ ...s, durationMs: 10000 }, withCfg({ durationMs: 10000 }))).toEqual({ kind: 'ineligible', why: 'length' });
    expect(why({ ...s, durationMs: 15000 }, run.log)).toEqual({ kind: 'ineligible', why: 'length' });
    expect(why({ ...s, cm360: 30 }, run.log)).toEqual({ kind: 'ineligible', why: 'sens' });
    expect(why({ ...s, seed: s.seed + 1 }, run.log)).toEqual({ kind: 'ineligible', why: 'drill' });
    expect(why({ ...s, drill: 'flicks' }, run.log)).toEqual({ kind: 'ineligible', why: 'drill' });

    const c = cleared();
    const cl = { ...c.log, cfg: { ...c.log.cfg, params: { ...c.log.cfg.params, perWave: 10 } as unknown as RunConfig['params'] } };
    expect(why(summaryFor(c), cl)).toEqual({ kind: 'ineligible', why: 'params' });
  });
});

describe('ineligible', () => {
  const cfg = runCfg('flicks', 15000, 4);
  const s = summaryFor(humanRun(cfg));

  it('passes an honest run', () => {
    expect(ineligible(s, cfg)).toBeNull();
  });

  it('checks in order drill, length, params, modifiers, rules, playlist, sens', () => {
    const all = { ...s, seed: 9, durationMs: 1, rules: 4, playlistId: 'p', cm360: 30 };
    const bad: RunConfig = { ...cfg, durationMs: 1, params: { radius: 9 }, modifiers: { suddenDeath: true } };
    expect(ineligible(all, bad)).toBe('drill');
    expect(ineligible({ ...all, seed: s.seed }, bad)).toBe('length');
    expect(ineligible({ ...all, seed: s.seed, durationMs: 15000 }, { ...bad, durationMs: 15000 })).toBe('params');
    expect(ineligible({ ...all, seed: s.seed, durationMs: 15000 }, { ...bad, durationMs: 15000, params: cfg.params })).toBe('modifiers');
    expect(ineligible({ ...all, seed: s.seed, durationMs: 15000 }, cfg)).toBe('rules');
    expect(ineligible({ ...all, seed: s.seed, durationMs: 15000, rules: s.rules }, cfg)).toBe('playlist');
    expect(ineligible({ ...s, cm360: 30 }, cfg)).toBe('sens');
  });

  it('params: a key outside the defaults, a missing default, a value not identical to the default', () => {
    const p = resolveParams('flicks');
    expect(ineligible(s, { ...cfg, params: { ...p, extra: 1 } as RunConfig['params'] })).toBe('params');
    const noRadius: Partial<typeof p> = { ...p };
    delete noRadius.radius;
    expect(ineligible(s, { ...cfg, params: noRadius })).toBe('params');
    expect(ineligible(s, { ...cfg, params: { ...p, minDeg: p.minDeg + 1e-12 } })).toBe('params');
    expect(ineligible(s, { ...cfg, params: [] as unknown as RunConfig['params'] })).toBe('params');
  });

  it('modifiers that resolve to none pass', () => {
    expect(ineligible(s, { ...cfg, modifiers: { suddenDeath: false, lifetimeMs: null } })).toBeNull();
    expect(ineligible(s, { ...cfg, modifiers: { lifetimeMs: 1e9 } })).toBeNull();
  });

  it('a board summary labelled with a twist or a daily is ineligible:modifiers', () => {
    expect(ineligible({ ...s, twist: 'tiny' }, cfg)).toBe('modifiers');
    expect(ineligible({ ...s, daily: 3 }, cfg)).toBe('modifiers');
    // before rules and playlist, as the config's modifiers
    expect(ineligible({ ...s, daily: 3, rules: 4, playlistId: 'p' }, cfg)).toBe('modifiers');
  });

  it('a board run with a room label is ineligible:modifiers', () => {
    expect(ineligible({ ...s, room: { id: '3f2b8c1e-4d5a-4b6c-8d7e-9f0a1b2c3d4e', round: 1 } }, cfg)).toBe('modifiers');
  });

  it('a variant on a board run is ineligible:modifiers', () => {
    expect(ineligible(s, { ...cfg, variant: { sizeMul: 0.6 } })).toBe('modifiers');
    expect(ineligible(s, { ...cfg, variant: { mirror: true } })).toBe('modifiers');
  });

  it('variant: {} alone is not ineligible (guard)', () => {
    expect(ineligible(s, { ...cfg, variant: {} })).toBeNull();
  });

  it('sens: degPerCount finite and positive, dpi and cm360 in bounds, degPerCount within 1e-9 relative', () => {
    expect(ineligible(s, { ...cfg, degPerCount: NaN })).toBe('sens');
    expect(ineligible(s, { ...cfg, degPerCount: 0 })).toBe('sens');
    expect(ineligible(s, { ...cfg, degPerCount: -cfg.degPerCount })).toBe('sens');
    expect(ineligible({ ...s, dpi: 49 }, { ...cfg, degPerCount: degPerCount(s.cm360, 49) })).toBe('sens');
    expect(ineligible({ ...s, cm360: 501 }, { ...cfg, degPerCount: degPerCount(501, s.dpi) })).toBe('sens');
    expect(ineligible(s, { ...cfg, degPerCount: cfg.degPerCount * (1 + 5e-10) })).toBeNull();
    expect(ineligible(s, { ...cfg, degPerCount: cfg.degPerCount * (1 + 2e-9) })).toBe('sens');
    expect(ineligible({ ...s, dpi: 1600, cm360: 17 }, cfg)).toBeNull();
  });
});

describe('arcade configs are never boards or dailies', { timeout: 30000 }, () => {
  const arcade = { v: 1, win: 'score', slot: 0, roster: 2 } as const;

  it('noModifiers is false for a config with arcade', () => {
    const c = runCfg('flicks', 15000, 4);
    const s = summaryFor(humanRun(c));
    expect(ineligible(s, c)).toBeNull();
    expect(ineligible(s, { ...c, arcade })).toBe('modifiers');
  });

  it('notTheDaily is true for one', () => {
    const run = dailyRun(SHRINKING);
    const log = { ...run.log, cfg: { ...run.log.cfg, arcade } };
    expect(failure(verifyDailyRun(dailySummary(SHRINKING), run.log, SHRINKING))).toBeNull();
    expect(failure(verifyDailyRun(dailySummary(SHRINKING), log, SHRINKING))).toEqual({ kind: 'ineligible', why: 'daily' });
  });

  it('badShape does not flag arcade as an unknown key', () => {
    expect(badShape(logAt({ ...runCfg('gridshot', 60000, 1), arcade }, [1]))).toBeNull();
  });
});

describe('badShape', { timeout: 30000 }, () => {
  const cfg60 = runCfg('gridshot', 60000, 1);

  it('passes honest logs', () => {
    expect(badShape(honest('gridshot', 60000).log)).toBeNull();
    expect(badShape(honest('tracking', 60000).log)).toBeNull();
    expect(badShape(logAt(cfg60, []))).toBeNull();
  });

  it('arrays: one shorter than n', () => {
    const log = logAt(cfg60, [1, 2, 3]);
    expect(badShape({ ...log, dy: new Int32Array(2) })).toBe('arrays');
    expect(badShape({ ...log, n: 4 })).toBe('arrays');
    expect(badShape({ ...log, n: 1.5 })).toBe('arrays');
  });

  it('cfg: a key a RunConfig does not have', () => {
    expect(badShape(logAt({ ...cfg60, modifiers: {} }, [1]))).toBeNull();
    expect(badShape(logAt({ ...cfg60, extra: 1 } as RunConfig, [1]))).toBe('cfg');
  });

  it('a cfg with a variant key passes the shape\'s cfg check', () => {
    expect(badShape(logAt({ ...cfg60, variant: { mirror: true } }, [1]))).toBeNull();
  });

  it('kind: other than 0 to 5, or a click that moves', () => {
    const log = logAt(cfg60, [1, 2, 3]);
    log.kind[2] = 6;
    expect(badShape(log)).toBe('kind');
    const click = logAt(cfg60, [1, 2, 3], (i) => i === 1);
    expect(badShape(click)).toBeNull();
    click.dx[1] = 1;
    expect(badShape(click)).toBe('kind');
  });

  it('times: decreasing, negative or not finite', () => {
    expect(badShape(logAt(cfg60, [1, 3, 2]))).toBe('times');
    expect(badShape(logAt(cfg60, [-1, 3]))).toBe('times');
    expect(badShape(logAt(cfg60, [1, NaN]))).toBe('times');
    expect(badShape(logAt(cfg60, [1, Infinity]))).toBe('times');
    expect(badShape(logAt(cfg60, [1, 1, 1]))).toBeNull();
  });

  it('late: two events at or past the end, or one past the end + 1 s', () => {
    expect(badShape(logAt(cfg60, [1, 60000]))).toBeNull();
    expect(badShape(logAt(cfg60, [1, 61000]))).toBeNull();
    expect(badShape(logAt(cfg60, [60000, 60500]))).toBe('late');
    expect(badShape(logAt(cfg60, [60001, 60002]))).toBe('late');
    expect(badShape(logAt(cfg60, [1, 61001]))).toBe('late');
  });

  it('rate: n over 8000 per second of the run', () => {
    const cfg = runCfg('gridshot', 15000, 1);
    const ok = 8000 * 15;
    expect(badShape(logAt(cfg, Array.from({ length: ok }, (_, i) => (i * 15000) / ok)))).toBeNull();
    expect(badShape(logAt(cfg, Array.from({ length: ok + 1 }, (_, i) => (i * 15000) / (ok + 1))))).toBe('rate');
  });

  it('peak: more than 16000 events in any [t, t + 1000)', () => {
    const burst = (count: number, span: number) => logAt(cfg60, Array.from({ length: count }, (_, i) => 10000 + (i * span) / (count - 1)));
    expect(badShape(burst(16000, 999.999))).toBeNull();
    expect(badShape(burst(16001, 999.999))).toBe('peak');
    expect(badShape(burst(16001, 1000))).toBeNull();
  });

  it('clicks: more than 20 a second over the run, or more than 30 in any [t, t + 1000)', () => {
    const cfg = runCfg('gridshot', 15000, 1);
    const clicks = (times: number[]) => logAt(cfg, times, () => true);
    expect(badShape(clicks(spread(300, 0, 14999)))).toBeNull();
    expect(badShape(clicks(spread(301, 0, 14999)))).toBe('clicks');
    expect(badShape(clicks(spread(30, 5000, 999.999)))).toBeNull();
    expect(badShape(clicks(spread(31, 5000, 999.999)))).toBe('clicks');
    expect(badShape(clicks(spread(31, 5000, 1000)))).toBeNull();
    // Moves do not count toward it.
    expect(badShape(logAt(cfg, spread(31, 5000, 999.999), (i) => i < 30))).toBeNull();
  });

  it('checks in order cfg, arrays, kind, times, late, rate, peak, clicks', () => {
    const log = logAt(cfg60, [3, 2, 70000]);
    log.kind[0] = 5;
    expect(badShape(log)).toBe('kind');
    expect(badShape({ ...log, n: 4 })).toBe('arrays');
    expect(badShape({ ...log, n: 4, cfg: { ...cfg60, extra: 1 } as RunConfig })).toBe('cfg');
    log.kind[0] = 0;
    expect(badShape(log)).toBe('times');
    const busy = logAt(runCfg('gridshot', 15000, 1), spread(16001, 0, 999), () => true);
    expect(badShape(busy)).toBe('peak');
  });

  it('verifyRun refuses a bad shape before replaying', () => {
    const run = honest('gridshot', 15000);
    const log = { ...run.log, t: run.log.t.slice() };
    log.t[5] = log.t[4] - 1;
    expect(failure(verifyRun(summaryFor(run), log))).toEqual({ kind: 'shape', why: 'times' });
  });
});

describe('badShape: arcade', { timeout: 30000 }, () => {
  type RawEv = [t: number, kind: number, dx: number, dy: number];
  const KO: ArcadeConfig = { v: 1, win: 'knockout', slot: 0, roster: 3 };
  const cfgOf = (arcade: ArcadeConfig = KO): RunConfig => ({ ...runCfg('gridshot', 60000, 1), arcade });
  /** A log of raw events under `cfg`. */
  const raw = (cfg: RunConfig, evs: readonly RawEv[]): RunLog => ({
    cfg,
    n: evs.length,
    t: Float64Array.from(evs, (e) => e[0]),
    dx: Int32Array.from(evs, (e) => e[2]),
    dy: Int32Array.from(evs, (e) => e[3]),
    kind: Uint8Array.from(evs, (e) => e[1]),
  });
  const inc = (t: number, a: Partial<Incoming> = {}): RawEv => [t, 3, ...packIncoming({ from: 1, seq: 1, kind: 'tiny', level: 1, sentMs: 0, ...a })];
  const target = (t: number, slot: number): RawEv => [t, 2, slot, 0];
  const stop = (t: number): RawEv => [t, 4, 0, 0];
  const move = (t: number): RawEv => [t, 0, 5, -5];
  const down = (t: number): RawEv => [t, 1, 0, 0];

  it('passes honest arcade logs, knockout and score race', () => {
    const ko = arcadeRun(arcadeRunCfg('gridshot', 30000, 5, 'knockout'), 20000).log;
    expect(ko.kind.includes(4)).toBe(true);
    expect(badShape(ko)).toBeNull();
    expect(badShape(arcadeRun(arcadeRunCfg('tracking', 30000, 5, 'score', 2, 4)).log)).toBeNull();
    expect(badShape(raw(cfgOf(), [move(1), down(2), target(3, 1), inc(4), inc(5, { from: 2 }), target(6, 2), stop(7)]))).toBeNull();
  });

  it('a new kind without cfg.arcade', () => {
    const plain = runCfg('gridshot', 60000, 1);
    for (const ev of [target(1, 1), inc(1), stop(1)]) expect(badShape(raw(plain, [move(0), ev])), `kind ${ev[1]}`).toBe('arcade');
    // Above 4 is no kind at all, arcade or not.
    expect(badShape(raw(plain, [[1, 5, 0, 0]]))).toBe('kind');
    expect(badShape(raw(cfgOf(), [[1, 5, 0, 0]]))).toBe('kind');
  });

  it('a target slot out of range or the player\'s own', () => {
    expect(badShape(raw(cfgOf(), [target(1, 1), target(2, 2)]))).toBeNull();
    expect(badShape(raw(cfgOf(), [target(1, 0)]))).toBe('arcade');
    expect(badShape(raw(cfgOf(), [target(1, 3)]))).toBe('arcade');
    expect(badShape(raw(cfgOf(), [target(1, -1)]))).toBe('arcade');
    expect(badShape(raw(cfgOf({ ...KO, slot: 2 }), [target(1, 0), target(2, 1)]))).toBeNull();
    expect(badShape(raw(cfgOf({ ...KO, slot: 2 }), [target(1, 2)]))).toBe('arcade');
  });

  it('incoming from the player\'s own slot, or one outside the roster', () => {
    expect(badShape(raw(cfgOf(), [inc(1, { from: 1 }), inc(2, { from: 2 })]))).toBeNull();
    expect(badShape(raw(cfgOf(), [inc(1, { from: 0 })]))).toBe('arcade');
    expect(badShape(raw(cfgOf(), [inc(1, { from: 3 })]))).toBe('arcade');
    expect(badShape(raw(cfgOf(), [inc(1, { from: 7 })]))).toBe('arcade');
  });

  it('a bad level, a bad attack kind or seq 0: an incoming that does not unpack', () => {
    const [dx, dy] = packIncoming({ from: 1, seq: 1, kind: 'tiny', level: 1, sentMs: 0 });
    expect(badShape(raw(cfgOf(), [[1, 3, dx, dy]]))).toBeNull();
    expect(badShape(raw(cfgOf(), [[1, 3, 1 | (0 << 6), dy]]))).toBe('arcade');
    expect(badShape(raw(cfgOf(), [[1, 3, 1 | (5 << 6), dy]]))).toBe('arcade');
    expect(badShape(raw(cfgOf(), [[1, 3, 1 | (7 << 3) | (1 << 6), dy]]))).toBe('arcade');
    expect(badShape(raw(cfgOf(), [[1, 3, dx, 0]]))).toBe('arcade');
    expect(badShape(raw(cfgOf(), [[1, 3, -1, dy]]))).toBe('arcade');
  });

  it('sentMs not an integer in 0 to 2_000_000', () => {
    const [dx] = packIncoming({ from: 1, seq: 1, kind: 'tiny', level: 1, sentMs: 0 });
    expect(badShape(raw(cfgOf(), [inc(1, { sentMs: 2_000_000 })]))).toBeNull();
    expect(badShape(raw(cfgOf(), [[1, 3, dx, 2_000_001 * 1024 + 1]]))).toBe('arcade');
    expect(badShape(raw(cfgOf(), [[1, 3, dx, -1024 + 1]]))).toBe('arcade');
  });

  it('seq not strictly rising per sender', () => {
    expect(badShape(raw(cfgOf(), [inc(1, { seq: 1 }), inc(2, { seq: 3 }), inc(3, { from: 2, seq: 1 }), inc(4, { seq: 4 })]))).toBeNull();
    expect(badShape(raw(cfgOf(), [inc(1, { seq: 2 }), inc(2, { seq: 2 })]))).toBe('arcade');
    expect(badShape(raw(cfgOf(), [inc(1, { seq: 3 }), inc(2, { from: 2, seq: 5 }), inc(3, { seq: 2 })]))).toBe('arcade');
  });

  it('more than (roster − 1) × 120 incoming', () => {
    for (const roster of [2, 3, 8]) {
      const cap = (roster - 1) * 120;
      const many = (count: number): RawEv[] => Array.from({ length: count }, (_, i) => inc(i * 50, { from: 1 + (i % (roster - 1)), seq: 1 + Math.floor(i / (roster - 1)) }));
      const cfg = cfgOf({ ...KO, roster });
      expect(badShape(raw(cfg, many(cap))), `roster ${roster}`).toBeNull();
      expect(badShape(raw(cfg, many(cap + 1))), `roster ${roster}`).toBe('arcade');
    }
  });

  it('more than 2000 targets', () => {
    const many = (count: number): RawEv[] => Array.from({ length: count }, (_, i) => target(i * 25, 1 + (i % 2)));
    expect(badShape(raw(cfgOf(), many(2000)))).toBeNull();
    expect(badShape(raw(cfgOf(), many(2001)))).toBe('arcade');
  });

  it('a stop in a score race, two stops, or a stop that is not the last event', () => {
    expect(badShape(raw(cfgOf(), [move(1), stop(2)]))).toBeNull();
    expect(badShape(raw(cfgOf({ ...KO, win: 'score' }), [move(1), stop(2)]))).toBe('arcade');
    expect(badShape(raw(cfgOf(), [stop(1), stop(2)]))).toBe('arcade');
    expect(badShape(raw(cfgOf(), [stop(1), move(2)]))).toBe('arcade');
    expect(badShape(raw(cfgOf(), [stop(1), inc(2)]))).toBe('arcade');
  });

  it('non-zero dx or dy on a down or a stop, or dy on a target', () => {
    expect(badShape(raw(cfgOf(), [[1, 1, 1, 0]]))).toBe('arcade');
    expect(badShape(raw(cfgOf(), [[1, 1, 0, 1]]))).toBe('arcade');
    expect(badShape(raw(cfgOf(), [[1, 4, 1, 0]]))).toBe('arcade');
    expect(badShape(raw(cfgOf(), [[1, 4, 0, -1]]))).toBe('arcade');
    expect(badShape(raw(cfgOf(), [[1, 2, 1, 1]]))).toBe('arcade');
  });

  it('modifiers or a variant beside arcade', () => {
    expect(badShape(raw({ ...cfgOf(), modifiers: {} }, [move(1)]))).toBe('arcade');
    expect(badShape(raw({ ...cfgOf(), modifiers: { suddenDeath: true } }, [move(1)]))).toBe('arcade');
    expect(badShape(raw({ ...cfgOf(), variant: {} }, [move(1)]))).toBe('arcade');
    expect(badShape(raw({ ...cfgOf(), variant: { mirror: true } }, [move(1)]))).toBe('arcade');
  });

  it('a malformed arcade config', () => {
    const bad: unknown[] = [
      null,
      [],
      1,
      { ...KO, v: 2 },
      { ...KO, win: 'race' },
      { ...KO, roster: 1 },
      { ...KO, roster: 9 },
      { ...KO, roster: 2.5 },
      { ...KO, slot: -1 },
      { ...KO, slot: 3 },
      { ...KO, slot: 0.5 },
      { ...KO, slot: '0' },
      { v: 1, win: 'knockout', slot: 0 },
      { ...KO, extra: 1 },
    ];
    for (const arcade of bad) expect(badShape(raw({ ...runCfg('gridshot', 60000, 1), arcade } as RunConfig, [move(1)])), JSON.stringify(arcade)).toBe('arcade');
    for (const arcade of [{ ...KO, roster: 2, slot: 1 }, { ...KO, roster: 8, slot: 7 }, { ...KO, win: 'score' as const }]) expect(badShape(raw(cfgOf(arcade), [move(1)]))).toBeNull();
  });

  it('checks arcade after kind and before times', () => {
    expect(badShape(raw(cfgOf(), [target(2, 0), move(1)]))).toBe('arcade');
    expect(badShape(raw(cfgOf(), [target(2, 0), [3, 9, 0, 0]]))).toBe('kind');
    expect(badShape(raw({ ...cfgOf(), extra: 1 } as RunConfig, [target(2, 0)]))).toBe('cfg');
    expect(badShape(raw(cfgOf(), [target(2, 1), move(1)]))).toBe('times');
  });
});

describe('cost of a maximal legal log', { timeout: 60000 }, () => {
  it('a clusters log at every budget verifies and is checked for plausibility in under 1 s', () => {
    // 8000 events a second over the 120 s cap, 20 of them clicks a second, moves of up to 3 counts.
    const ms = 120000;
    const n = (8000 * ms) / 1000;
    const clicks = (20 * ms) / 1000;
    const every = n / clicks;
    const rand = mulberry32(7);
    const t = new Float64Array(n);
    const dx = new Int32Array(n);
    const dy = new Int32Array(n);
    const kind = new Uint8Array(n);
    for (let i = 0; i < n; i++) {
      t[i] = Math.round((i * ms * 1000) / n) / 1000;
      if (i % every === every - 1) kind[i] = 1;
      else {
        dx[i] = Math.floor(rand() * 7) - 3;
        dy[i] = Math.floor(rand() * 7) - 3;
      }
    }
    const log: RunLog = { cfg: runCfg('clusters', ms, 9), n, t, dx, dy, kind };
    expect(badShape(log)).toBeNull();
    const s = summaryFor({ log, result: replay(log) });

    // The work, not the machine's load: this thread's CPU time. Under a loaded suite the wall clock
    // stretched the whole test to 2.6 s (it takes 0.3 s alone). Alone the timed part costs about 190 ms,
    // so the bound still catches a regression of five times.
    const c0 = process.threadCpuUsage();
    const r = verifyRun(s, log);
    const held = r.ok ? inhuman(log, r.analysis) : 'failed';
    const c = process.threadCpuUsage(c0);
    expect(failure(r)).toBeNull();
    expect(held).toBeNull();
    expect((c.user + c.system) / 1000).toBeLessThan(1000);
  });
});

// Dailies as the server fixes them: the day's drill, length, twist and seed.
const SHRINKING: DailyToday = { number: 4, date: '2026-12-04', drill: 'gridshot', durationMs: 30000, twist: 'shrinking', seed: 3_141_592_653 };
const TINY: DailyToday = { number: 5, date: '2026-12-05', drill: 'tracking', durationMs: 15000, twist: 'tiny', seed: 271_828 };
const MIRRORED: DailyToday = { number: 6, date: '2026-12-06', drill: 'clusters', durationMs: 120000, twist: 'mirrored', seed: 1_618_033 };

/** A move onto the nearest target then a click every gapMs, from a mirror Run: under mirrored aim the hand moves x the other way. */
function aimedRun(cfg: RunConfig, gapMs: number): { log: RunLog; result: RunResult } {
  const run = new Run(cfg);
  const xs = resolveVariant(cfg.variant).mirror ? -1 : 1;
  const evs: Ev[] = [];
  for (let i = 1; ; i++) {
    const t = Math.round(i * gapMs * 1000) / 1000;
    if (t >= cfg.durationMs) break;
    run.advance(t);
    if (run.finished) break;
    const tg = run.targets()[0];
    if (!tg) continue;
    const [dx, dy] = countsTo(run.aim, tg, cfg.degPerCount);
    run.move(t, dx * xs, dy);
    run.down(t);
    evs.push([t, 0, dx * xs, dy], [t, 1, 0, 0]);
  }
  return logOf(cfg, evs);
}

const dailyRuns = new Map<number, { log: RunLog; result: RunResult }>();
function dailyRun(d: DailyToday): { log: RunLog; result: RunResult } {
  let run = dailyRuns.get(d.number);
  if (!run) dailyRuns.set(d.number, (run = d.twist === 'mirrored' ? aimedRun(dailyConfig(d, K), 300) : humanRun(dailyConfig(d, K))));
  return run;
}
const dailySummary = (d: DailyToday, over = {}) => summaryFor(dailyRun(d), { daily: d.number, twist: d.twist, ...over });

describe('verifyDailyRun', { timeout: 30000 }, () => {
  it.each([SHRINKING, TINY, MIRRORED])('a daily run verifies: $twist $drill', (d) => {
    const run = dailyRun(d);
    expect(run.result.score).toBeGreaterThan(0);
    const r = verifyDailyRun(dailySummary(d), run.log, d);
    expect(failure(r)).toBeNull();
    if (!r.ok) return;
    expect(r.result).toEqual(replay(run.log));
    expect(r.summary).toMatchObject({ drill: d.drill, durationMs: d.durationMs, seed: d.seed, score: r.result.score, daily: d.number, twist: d.twist });
  });

  it('the verified summary keeps daily and twist', () => {
    const r = verifyDailyRun(dailySummary(MIRRORED), dailyRun(MIRRORED).log, MIRRORED);
    expect(r.ok && [r.summary.daily, r.summary.twist]).toEqual([6, 'mirrored']);
    expect(r.ok && r.summary.endedAtMs).toBeLessThan(120000);
    expect(r.ok && r.summary.total).toBe(150);
  });

  it('a daily run never verifies as a board run', () => {
    expect(failure(verifyRun(dailySummary(SHRINKING), dailyRun(SHRINKING).log))).toEqual({ kind: 'ineligible', why: 'modifiers' });
    const plain = dailySummary(SHRINKING);
    delete plain.daily;
    delete plain.twist;
    expect(failure(verifyRun(plain, dailyRun(SHRINKING).log))).toEqual({ kind: 'ineligible', why: 'modifiers' });
  });

  describe('a daily refuses', () => {
    const d = SHRINKING;
    const run = dailyRun(d);
    const s = dailySummary(d);
    const cfg = run.log.cfg;
    const withCfg = (over: Partial<RunConfig>): RunLog => ({ ...run.log, cfg: { ...cfg, ...over } });
    const why = (sum: typeof s, log: RunLog, day: DailyToday = d) => failure(verifyDailyRun(sum, log, day));
    const DAILY = { kind: 'ineligible', why: 'daily' };

    it('a drill, length or seed not the day\'s (the log and summary agreeing)', () => {
      expect(why({ ...s, drill: 'flicks' }, withCfg({ drill: 'flicks', params: resolveParams('flicks') }))).toEqual(DAILY);
      expect(why({ ...s, durationMs: 60000 }, withCfg({ durationMs: 60000 }))).toEqual(DAILY);
      expect(why({ ...s, durationMs: 15000 }, withCfg({ durationMs: 15000 }))).toEqual(DAILY);
      expect(why({ ...s, seed: d.seed + 1 }, withCfg({ seed: d.seed + 1 }))).toEqual(DAILY);
    });

    it('a ticket of another day: its seed, number or twist', () => {
      expect(why(s, run.log, { ...d, seed: d.seed + 1 })).toEqual(DAILY);
      expect(why(s, run.log, { ...d, number: d.number + 1 })).toEqual(DAILY);
      expect(why(s, run.log, { ...d, twist: 'moving' })).toEqual(DAILY);
      expect(why(s, run.log, { ...d, drill: 'flicks' })).toEqual(DAILY);
      expect(why(s, run.log, { ...d, durationMs: 60000 })).toEqual(DAILY);
    });

    it('a day that is no daily: the flashlight, a twist the drill does not take, an unknown twist', () => {
      expect(why({ ...s, twist: 'flashlight' }, withCfg({ modifiers: undefined }), { ...d, twist: 'flashlight' })).toEqual(DAILY);
      const tr = dailyRun(TINY);
      const shrunk = { ...TINY, twist: 'shrinking' as const };
      expect(why(dailySummary(TINY, { twist: 'shrinking' }), { ...tr.log, cfg: { ...tr.log.cfg, variant: undefined, modifiers: { shrinkTo: 0.4 } } }, shrunk)).toEqual(DAILY);
      expect(why({ ...s, twist: 'nope' as never }, run.log, { ...d, twist: 'nope' as never })).toEqual(DAILY);
    });

    it('params not the drill\'s exact defaults', () => {
      const p = resolveParams('gridshot');
      expect(why(s, withCfg({ params: { ...p, radius: p.radius + 1e-9 } }))).toEqual(DAILY);
      expect(why(s, withCfg({ params: undefined }))).toEqual(DAILY);
      expect(why(s, withCfg({ params: { ...p, extra: 1 } as RunConfig['params'] }))).toEqual(DAILY);
    });

    it('modifiers not exactly the twist\'s', () => {
      expect(why(s, withCfg({ modifiers: undefined }))).toEqual(DAILY);
      expect(why(s, withCfg({ modifiers: { shrinkTo: 0.5 } }))).toEqual(DAILY);
      expect(why(s, withCfg({ modifiers: { shrinkTo: 0.4, lifetimeMs: 2000 } }))).toEqual(DAILY);
      // one the twist does not call for
      expect(why(s, withCfg({ modifiers: { shrinkTo: 0.4, suddenDeath: true } }))).toEqual(DAILY);
      expect(why(s, withCfg({ modifiers: { shrinkTo: 0.4, moveDegPerSec: 12 } }))).toEqual(DAILY);
      // the same modifiers written out in full resolve the same, so the replay is the same run
      expect(why(s, withCfg({ modifiers: { shrinkTo: 0.4, lifetimeMs: 1500, suddenDeath: false } }))).toBeNull();
    });

    it('a variant not exactly the twist\'s', () => {
      expect(why(s, withCfg({ variant: { sizeMul: 0.6 } }))).toEqual(DAILY);
      expect(why(s, withCfg({ variant: { mirror: true } }))).toEqual(DAILY);
      expect(why(s, withCfg({ variant: {} }))).toBeNull();
      const tr = dailyRun(TINY);
      const ts = dailySummary(TINY);
      const tcfg = (over: Partial<RunConfig>): RunLog => ({ ...tr.log, cfg: { ...tr.log.cfg, ...over } });
      expect(why(ts, tcfg({ variant: undefined }), TINY)).toEqual(DAILY);
      expect(why(ts, tcfg({ variant: { sizeMul: 0.5 } }), TINY)).toEqual(DAILY);
      expect(why(ts, tcfg({ variant: { sizeMul: 0.6, mirror: true } }), TINY)).toEqual(DAILY);
      const mr = dailyRun(MIRRORED);
      expect(why(dailySummary(MIRRORED), { ...mr.log, cfg: { ...mr.log.cfg, variant: { mirror: true, sizeMul: 0.6 } } }, MIRRORED)).toEqual(DAILY);
      expect(why(dailySummary(MIRRORED), { ...mr.log, cfg: { ...mr.log.cfg, variant: undefined } }, MIRRORED)).toEqual(DAILY);
    });

    it('a summary labelled with another day or twist, or none', () => {
      expect(why({ ...s, daily: 5 }, run.log)).toEqual(DAILY);
      expect(why({ ...s, twist: 'moving' }, run.log)).toEqual(DAILY);
      const bare = { ...s };
      delete bare.daily;
      expect(why(bare, run.log)).toEqual(DAILY);
      const noTwist = { ...s };
      delete noTwist.twist;
      expect(why(noTwist, run.log)).toEqual(DAILY);
    });

    it('the summary must match the log first, then the house rules hold as on the boards', () => {
      expect(why({ ...s, seed: s.seed + 1 }, run.log)).toEqual({ kind: 'ineligible', why: 'drill' });
      expect(why({ ...s, drill: 'flicks' }, run.log)).toEqual({ kind: 'ineligible', why: 'drill' });
      expect(why({ ...s, durationMs: 15000 }, run.log)).toEqual({ kind: 'ineligible', why: 'length' });
      expect(why({ ...s, rules: 4 }, run.log)).toEqual({ kind: 'ineligible', why: 'rules' });
      expect(why({ ...s, playlistId: 'p' }, run.log)).toEqual({ kind: 'ineligible', why: 'playlist' });
      expect(why({ ...s, cm360: 30 }, run.log)).toEqual({ kind: 'ineligible', why: 'sens' });
    });

    it('then the shape and the replay, as verifyRun', () => {
      const log = { ...run.log, t: run.log.t.slice() };
      log.t[5] = log.t[4] - 1;
      expect(why(s, log)).toEqual({ kind: 'shape', why: 'times' });
      expect(why({ ...s, score: s.score + 1 }, run.log)?.kind).toBe('mismatch');
    });
  });
});

// Rooms: a round as the server stores it, played on roundRunConfig with the round's seed.
const ROOM_ID = '3f2b8c1e-4d5a-4b6c-8d7e-9f0a1b2c3d4e';
function builtinRound(drill: DrillId, durationMs: number, twist: 'tiny' | 'mirrored' | null): RoundConfig {
  const s = resolveRoomSettings({ drill, durationMs, twist, match: 'one' }, '2026-12-09T00:00:00Z');
  if (!s || s === 'one_drill') throw new Error('round');
  return s.config;
}
const GRID_TINY = builtinRound('gridshot', 30000, 'tiny');
const TRACK_MIRRORED = builtinRound('tracking', 15000, 'mirrored');
// A custom step: precision with edited params and a lifetime modifier.
const CUSTOM_PRECISION: RoundConfig = {
  drill: 'precision',
  durationMs: 30000,
  params: { ...resolveParams('precision'), live: 4, radius: 0.2 },
  modifiers: { lifetimeMs: 1500 },
};

const roomRuns = new Map<RoundConfig, { log: RunLog; result: RunResult }>();
function roomRun(c: RoundConfig, seed: number): { log: RunLog; result: RunResult } {
  let run = roomRuns.get(c);
  if (!run) {
    const cfg = roundRunConfig(c, seed, K);
    roomRuns.set(c, (run = resolveVariant(cfg.variant).mirror ? aimedRun(cfg, 300) : humanRun(cfg)));
  }
  return run;
}
const check = (config: RoundConfig, over: Partial<RoomRoundCheck> = {}): RoomRoundCheck => ({ roomId: ROOM_ID, round: 2, config, seed: 777, seat: null, ...over });
const roomSummary = (run: { log: RunLog; result: RunResult }, over = {}) => summaryFor(run, { room: { id: ROOM_ID, round: 2 }, ...over });

describe('verifyRoomRun', { timeout: 30000 }, () => {
  it.each([
    ['gridshot tiny', GRID_TINY],
    ['tracking mirrored', TRACK_MIRRORED],
    ['a custom precision step', CUSTOM_PRECISION],
  ] as const)('a room run verifies: %s', (_, config) => {
    const run = roomRun(config, 777);
    expect(run.result.score).toBeGreaterThan(0);
    const r = verifyRoomRun(roomSummary(run), run.log, check(config));
    expect(failure(r)).toBeNull();
    if (!r.ok) return;
    expect(r.result).toEqual(replay(run.log));
    expect(r.summary).toMatchObject({ drill: config.drill, durationMs: config.durationMs, seed: 777, score: r.result.score, room: { id: ROOM_ID, round: 2 } });
    expect(r.summary.twist).toBeUndefined();
  });

  it('a room run never verifies as a board run', () => {
    const run = roomRun(GRID_TINY, 777);
    expect(failure(verifyRun(roomSummary(run), run.log))).toEqual({ kind: 'ineligible', why: 'modifiers' });
  });

  describe('a room run refuses', () => {
    const run = roomRun(GRID_TINY, 777);
    const s = roomSummary(run);
    const why = (sum: RunSummaryT, log: RunLog, r: RoomRoundCheck = check(GRID_TINY)) => failure(verifyRoomRun(sum, log, r));
    const withCfg = (over: Partial<RunConfig>): RunLog => ({ ...run.log, cfg: { ...run.log.cfg, ...over } });
    const room = { kind: 'ineligible', why: 'room' };

    it('a wrong seed, drill or length', () => {
      expect(why(s, run.log, check(GRID_TINY, { seed: 778 }))).toEqual(room);
      expect(why(s, run.log, check({ ...GRID_TINY, drill: 'flicks', params: resolveParams('flicks') }))).toEqual(room);
      expect(why(s, run.log, check({ ...GRID_TINY, durationMs: 60000 }))).toEqual(room);
    });

    it('one param off by 0.01', () => {
      const params = { ...resolveParams('gridshot'), radius: 0.51 };
      expect(why(s, withCfg({ params }))).toEqual(room);
      expect(why(s, run.log, check({ ...GRID_TINY, params }))).toEqual(room);
    });

    it('an extra param key', () => {
      expect(why(s, withCfg({ params: { ...resolveParams('gridshot'), extra: 1 } as RunConfig['params'] }))).toEqual(room);
    });

    it("the twist's variant removed", () => {
      const log = withCfg({});
      delete log.cfg.variant;
      expect(why(s, log)).toEqual(room);
    });

    it('a modifier added', () => {
      expect(why(s, withCfg({ modifiers: { moveDegPerSec: 12 } }))).toEqual(room);
    });

    it('summary.room.round off by one, a different room.id, no room, a twist label', () => {
      expect(why({ ...s, room: { id: ROOM_ID, round: 3 } }, run.log)).toEqual(room);
      expect(why({ ...s, room: { id: ROOM_ID, round: 1 } }, run.log)).toEqual(room);
      expect(why({ ...s, room: { id: '00000000-0000-4000-8000-000000000000', round: 2 } }, run.log)).toEqual(room);
      const none = { ...s };
      delete none.room;
      expect(why(none, run.log)).toEqual(room);
      expect(why({ ...s, twist: 'tiny' }, run.log)).toEqual(room);
      expect(why({ ...s, daily: 5 }, run.log)).toEqual(room);
    });

    it('a custom step with params not exactly the round\'s', () => {
      const prun = roomRun(CUSTOM_PRECISION, 777);
      const ps = roomSummary(prun);
      const r = check(CUSTOM_PRECISION);
      expect(why(ps, prun.log, check({ ...CUSTOM_PRECISION, params: resolveParams('precision') }))).toEqual(room);
      expect(why(ps, prun.log, check({ ...CUSTOM_PRECISION, modifiers: { lifetimeMs: 1600 } }))).toEqual(room);
      expect(why(ps, prun.log, r)).toBeNull();
    });

    it('rules: an old rules version; sens: a degPerCount that is not the summary\'s', () => {
      expect(why({ ...s, rules: s.rules - 1 }, run.log)).toEqual({ kind: 'ineligible', why: 'rules' });
      expect(why(s, withCfg({ degPerCount: run.log.cfg.degPerCount * 1.01 }))).toEqual({ kind: 'ineligible', why: 'sens' });
    });

    it('an edited log or a forged score: mismatch', () => {
      expect(why({ ...s, score: s.score + 1 }, run.log)?.kind).toBe('mismatch');
      const kind = Uint8Array.from(run.log.kind);
      const i = kind.findIndex((k) => k === 1);
      const t = Float64Array.from(run.log.t);
      // The first click becomes a move of no counts: one shot fewer.
      kind[i] = 0;
      expect(why(s, { ...run.log, t, kind })?.kind).toBe('mismatch');
    });
  });
});

describe('verifyRoomRun: arcade round', { timeout: 30000 }, () => {
  const roundOf = (win: 'score' | 'knockout'): RoundConfig => {
    const s = resolveRoomSettings({ drill: 'gridshot', durationMs: 60000, twist: null, match: 'one', arcade: { win } }, '2026-12-09T00:00:00Z');
    if (!s || s === 'one_drill') throw new Error('round');
    return s.config;
  };
  const round = roundOf('knockout');
  const SEAT = { slot: 1, roster: 3 };
  const room = { kind: 'ineligible', why: 'room' };
  const run = arcadeRun(arcadeRunCfg('gridshot', 60000, 777, 'knockout', SEAT.slot, SEAT.roster), 40000);
  const s = roomSummary(run, { standing: run.result.standing });
  const withArcade = (arcade: unknown): RunLog => ({ ...run.log, cfg: { ...run.log.cfg, arcade } as RunConfig });
  const why = (log: RunLog, r: RoomRoundCheck) => failure(verifyRoomRun(s, log, r));
  const good = { v: 1, win: 'knockout', ...SEAT };

  it('a matching seat verifies', () => {
    expect(why(run.log, check(round, { seat: SEAT }))).toBeNull();
  });
  it('is not the round when cfg.arcade is missing for an arcade round', () => {
    const log = { ...run.log, cfg: { ...run.log.cfg } };
    delete log.cfg.arcade;
    expect(why(log, check(round, { seat: SEAT }))).toEqual(room);
  });
  it('is not the round when a classic round meets cfg.arcade', () => {
    expect(why(run.log, check({ ...round, arcade: undefined }, { seat: SEAT }))).toEqual(room);
    const classic = { ...round };
    delete classic.arcade;
    expect(why(run.log, check(classic))).toEqual(room);
  });
  it('is not the round when win, slot, roster or v differ, or an extra key is there', () => {
    const r = check(round, { seat: SEAT });
    for (const bad of [{ ...good, win: 'score' }, { ...good, slot: 0 }, { ...good, roster: 4 }, { ...good, v: 2 }, { ...good, extra: 1 }]) {
      expect(why(withArcade(bad), r)).toEqual(room);
    }
  });
  it('is not the round when the round has arcade and the seat is null or off the roster', () => {
    expect(why(run.log, check(round, { seat: null }))).toEqual(room);
    expect(why(run.log, check(round, { seat: { slot: -1, roster: 3 } }))).toEqual(room);
    expect(why(run.log, check(round, { seat: { slot: 2, roster: 3 } }))).toEqual(room);
  });
  it('is not the round when the round is a score race and the log a knockout', () => {
    expect(why(run.log, check(roundOf('score'), { seat: SEAT }))).toEqual(room);
  });
  it('standing: the summary must carry the replay standing exactly', () => {
    const standing = run.result.standing;
    expect(standing).toBeTypeOf('number');
    const f = (over: object) => failure(verifyRoomRun({ ...s, ...over }, run.log, check(round, { seat: SEAT })));
    expect(f({})).toBeNull();
    expect(f({ standing: (standing as number) + 1 })?.kind).toBe('mismatch');
    expect(f({ standing: undefined })?.kind).toBe('mismatch');
  });
});

describe('verifyRun: standing', () => {
  it('a standing the replay does not have is a mismatch', () => {
    const run = humanRun(runCfg('gridshot', 15000, 7));
    expect(failure(verifyRun(summaryFor(run, { standing: 5 }), run.log))?.kind).toBe('mismatch');
    expect(failure(verifyRun(summaryFor(run), run.log))).toBeNull();
  });
});

type RunSummaryT = ReturnType<typeof summaryFor>;

describe('roomTiming', () => {
  const goAt = 1_000_000;
  const ended = 30000;
  const deadline = goAt + 45000;
  it('too soon before the run could have ended, less TICKET_EARLY_MS; late after the deadline', () => {
    expect(TICKET_EARLY_MS).toBe(2000);
    expect(roomTiming(goAt, ended, deadline, goAt + ended - 2001)).toBe('too_soon');
    expect(roomTiming(goAt, ended, deadline, goAt + ended - 2000)).toBe('ok');
    expect(roomTiming(goAt, ended, deadline, deadline)).toBe('ok');
    expect(roomTiming(goAt, ended, deadline, deadline + 1)).toBe('late');
  });
});

describe('switchtrack: releases', { timeout: 30000 }, () => {
  it('a scripted switchtrack run verifies with its score', () => {
    const run = scriptedSwitchTrackRun(11, 30000);
    expect([...run.log.kind].filter((k) => k === 5).length).toBeGreaterThan(2);
    expect(run.result.score).toBeGreaterThan(0);
    const r = verifyRun(summaryFor(run), run.log);
    expect(failure(r)).toBeNull();
    if (!r.ok) return;
    expect(r.summary).toMatchObject({ drill: 'switchtrack', score: run.result.score, hits: run.result.score, shots: run.result.score });
    expect(r.analysis.clicks).toEqual([]);
  });

  it('an EV_UP in a gridshot log is refused, in an arcade log too', () => {
    const run = honest('gridshot', 60000);
    const up = withMoveAt(run.log, 59000);
    up.kind[up.n - 1] = 5;
    expect(badShape(up)).toBe('kind');
    expect(failure(verifyRun(summaryFor(run), up))).toEqual({ kind: 'shape', why: 'kind' });
    const precision = withMoveAt(honest('precision', 30000).log, 29000);
    precision.kind[precision.n - 1] = 5;
    expect(badShape(precision)).toBe('kind');
  });

  it('on a switchtrack log a release must carry no counts, and kinds 2 to 4 and an arcade cfg are refused', () => {
    const { log } = scriptedSwitchTrackRun(3);
    expect(badShape(log)).toBeNull();
    const i = [...log.kind].indexOf(5);
    expect(i).toBeGreaterThan(0);
    const counted = { ...log, dx: Int32Array.from(log.dx) };
    counted.dx[i] = 1;
    expect(badShape(counted)).toBe('kind');
    for (const k of [2, 3, 4]) {
      const bad = { ...log, kind: Uint8Array.from(log.kind) };
      bad.kind[i] = k;
      expect(badShape(bad)).toBe('arcade');
    }
    expect(badShape({ ...log, cfg: { ...log.cfg, arcade: { v: 1, win: 'score', slot: 0, roster: 3 } } })).toBe('arcade');
  });
});

describe('the switching drills: house rules and releases', { timeout: 30000 }, () => {
  const runs = {
    switchtrack: () => scriptedSwitchTrackRun(11, 30000),
    switchflick: () => scriptedSwitchFlickRun(11, 30000),
  } as const;

  it.each(['switchtrack', 'switchflick'] as const)('%s: a scripted run verifies, with switchRules on the verified summary', (drill) => {
    const run = runs[drill]();
    expect([...run.log.kind].filter((k) => k === 5).length).toBeGreaterThan(2);
    expect(run.result.score).toBeGreaterThan(5);
    const r = verifyRun(summaryFor(run), run.log);
    expect(failure(r)).toBeNull();
    if (!r.ok) return;
    expect(r.summary).toMatchObject({ drill, score: run.result.score, hits: run.result.score, shots: run.result.score, switchRules: SWITCH_RULES });
    expect(r.analysis.clicks).toEqual([]);
  });

  it.each(['switchtrack', 'switchflick'] as const)('%s: a summary without switchRules, or of another number, is refused as rules before any replay', (drill) => {
    const run = runs[drill]();
    const s = summaryFor(run);
    const old: Record<string, unknown> = { ...s };
    delete old.switchRules;
    expect(ineligible(old as unknown as typeof s, run.log.cfg)).toBe('rules');
    expect(ineligible({ ...s, switchRules: SWITCH_RULES + 1 }, run.log.cfg)).toBe('rules');
    expect(ineligible({ ...s, switchRules: 1 }, run.log.cfg)).toBe('rules');
    expect(ineligible(s, run.log.cfg)).toBeNull();
    expect(failure(verifyRun(old as unknown as typeof s, run.log))).toEqual({ kind: 'ineligible', why: 'rules' });
  });

  it('an AVL1-era switchflick log (clicks, no releases) from older rules is refused as rules and does not throw', () => {
    const cfg = runCfg('switchflick', 15000, 4);
    const w = new LogWriter(cfg);
    for (let t = 300; t < 14000; t += 400) {
      w.move(t, 40, -10);
      w.down(t + 1);
    }
    const log = w.finish();
    const old = summaryFor({ log, result: replay(log) });
    delete (old as { switchRules?: number }).switchRules;
    expect(() => verifyRun(old, log)).not.toThrow();
    expect(failure(verifyRun(old, log))).toEqual({ kind: 'ineligible', why: 'rules' });
  });

  it('a gridshot summary never gains switchRules, even one that arrives with it', () => {
    const run = honest('gridshot', 60000);
    const plain = verifyRun(summaryFor(run), run.log);
    expect(failure(plain)).toBeNull();
    if (plain.ok) expect('switchRules' in plain.summary).toBe(false);
    const stray = verifyRun(summaryFor(run, { switchRules: SWITCH_RULES }), run.log);
    expect(failure(stray)).toBeNull();
    if (stray.ok) expect('switchRules' in stray.summary).toBe(false);
  });

  it('a release is accepted on a switchflick log with no counts; with counts, or as kinds 2 to 4, it is not', () => {
    const { log } = scriptedSwitchFlickRun(3);
    expect(badShape(log)).toBeNull();
    const i = [...log.kind].indexOf(5);
    expect(i).toBeGreaterThan(0);
    const counted = { ...log, dx: Int32Array.from(log.dx) };
    counted.dx[i] = 1;
    expect(badShape(counted)).toBe('kind');
    for (const k of [2, 3, 4]) {
      const bad = { ...log, kind: Uint8Array.from(log.kind) };
      bad.kind[i] = k;
      expect(badShape(bad)).toBe('arcade');
    }
    expect(badShape({ ...log, cfg: { ...log.cfg, arcade: { v: 1, win: 'score', slot: 0, roster: 3 } } })).toBe('arcade');
  });
});
