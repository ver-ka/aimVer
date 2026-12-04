import { describe, expect, it } from 'vitest';
import { analyzeRun } from '../stats';
import { degPerCount } from '../sens';
import { replay, resolveParams, type DrillId, type RunConfig, type RunLog } from '../sim';
import { BOARDS } from './boards';
import { badShape, ineligible, verifyRun, type VerifyFailure } from './verify';
import { humanRun, perfectRun, runCfg, summaryFor } from './testing';

/** A log of `times` alternating move and click, under cfg. */
function logAt(cfg: RunConfig, times: ArrayLike<number>): RunLog {
  const n = times.length;
  const kind = new Uint8Array(n);
  for (let i = 0; i < n; i++) kind[i] = i % 2;
  return { cfg, n, t: Float64Array.from(times), dx: new Int32Array(n), dy: new Int32Array(n), kind };
}

function failure(r: ReturnType<typeof verifyRun>): VerifyFailure | null {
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

describe('verifyRun: honest runs', { timeout: 30000 }, () => {
  it.each(BOARDS.map((b) => [b.drill, b.durationMs] as const))('%s %i verifies with the replayed numbers', (drill, ms) => {
    const run = honest(drill, ms);
    const r = verifyRun(summaryFor(run), run.log);
    expect(failure(r)).toBeNull();
    if (!r.ok) return;
    const res = replay(run.log);
    expect(r.result).toEqual(res);
    expect(r.summary).toMatchObject({ drill, durationMs: ms, seed: 11, score: res.score, hits: res.hits, shots: res.shots, accuracy: res.accuracy });
    expect('endedAtMs' in r.summary).toBe(res.endedAtMs < ms);
  });

  it('clusters cleared early verifies with endedAtMs set, under the cap, and total recomputed', () => {
    const run = perfectRun(runCfg('clusters', 120000, 5), 120);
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
    const early = perfectRun(runCfg('clusters', 120000, 5), 120);
    const es = summaryFor(early);
    const end = es.endedAtMs!;
    expect(failure(verifyRun({ ...es, endedAtMs: end + 2 }, early.log))?.kind).toBe('mismatch');
    const noEnd = { ...es };
    delete noEnd.endedAtMs;
    expect(failure(verifyRun(noEnd, early.log))).toMatchObject({ kind: 'mismatch', submitted: { endedAtMs: 120000 }, replayed: { endedAtMs: end } });
  });

  it('ineligible runs, each for its reason', () => {
    const p = resolveParams('gridshot');
    const why = (sum: typeof s, log: RunLog) => failure(verifyRun(sum, log));
    expect(why(s, withCfg({ params: { ...p, radius: 0.6 } }))).toEqual({ kind: 'ineligible', why: 'params' });
    expect(why(s, withCfg({ params: undefined }))).toEqual({ kind: 'ineligible', why: 'params' });
    expect(why(s, withCfg({ modifiers: { suddenDeath: true } }))).toEqual({ kind: 'ineligible', why: 'modifiers' });
    expect(why({ ...s, rules: 4 }, run.log)).toEqual({ kind: 'ineligible', why: 'rules' });
    expect(why({ ...s, playlistId: 'p' }, run.log)).toEqual({ kind: 'ineligible', why: 'playlist' });
    expect(why({ ...s, durationMs: 10000 }, withCfg({ durationMs: 10000 }))).toEqual({ kind: 'ineligible', why: 'length' });
    expect(why({ ...s, durationMs: 15000 }, run.log)).toEqual({ kind: 'ineligible', why: 'length' });
    expect(why({ ...s, cm360: 30 }, run.log)).toEqual({ kind: 'ineligible', why: 'sens' });
    expect(why({ ...s, seed: s.seed + 1 }, run.log)).toEqual({ kind: 'ineligible', why: 'drill' });
    expect(why({ ...s, drill: 'flicks' }, run.log)).toEqual({ kind: 'ineligible', why: 'drill' });

    const c = perfectRun(runCfg('clusters', 120000, 5), 120);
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

  it('kind: other than 0 or 1, or a click that moves', () => {
    const log = logAt(cfg60, [1, 2, 3]);
    log.kind[2] = 2;
    expect(badShape(log)).toBe('kind');
    const click = logAt(cfg60, [1, 2, 3]);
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

  it('checks in order arrays, kind, times, late, rate, peak', () => {
    const log = logAt(cfg60, [3, 2, 70000]);
    log.kind[0] = 5;
    expect(badShape(log)).toBe('kind');
    expect(badShape({ ...log, n: 4 })).toBe('arrays');
    log.kind[0] = 0;
    expect(badShape(log)).toBe('times');
  });

  it('verifyRun refuses a bad shape before replaying', () => {
    const run = honest('gridshot', 15000);
    const log = { ...run.log, t: run.log.t.slice() };
    log.t[5] = log.t[4] - 1;
    expect(failure(verifyRun(summaryFor(run), log))).toEqual({ kind: 'shape', why: 'times' });
  });
});
