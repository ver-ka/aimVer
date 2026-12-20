import { describe, expect, it } from 'vitest';
import { DRILL_IDS, CLUSTERS_CAP_MS, type RunLog } from '../sim';
import { analyzeRun } from '../stats';
import { PERCENTILE_MIN_TOTAL } from './boards';
import { beatsTopTooFar, holdsOverTop, inhuman, inhumanFrom, inputStats, type InputStats } from './plausibility';
import { humanRun, perfectRun, runCfg, scriptedSwitchFlickRun, scriptedSwitchTrackRun } from './testing';

const stats = (over: Partial<InputStats>): InputStats => ({ killTimes: [], killMs: [], moveTimes: [], moveSizes: [], ...over });

/** Kills every 300 ms from 300; each has a move just before it except those listed. */
function kills(count: number, bare: readonly number[]): InputStats {
  const killTimes = Array.from({ length: count }, (_, i) => 300 * (i + 1));
  const moveTimes = killTimes.filter((_, i) => !bare.includes(i)).map((t) => t - 10);
  return stats({ killTimes, killMs: killTimes.map(() => 300), moveTimes, moveSizes: moveTimes.map((_, i) => [i % 7, 3] as [number, number]) });
}

/** `log` with a missed click `afterMs` after each kill (the k-th, from 0, where `which(k)`). */
function withClicksAfterKills(log: RunLog, afterMs: number, which: (k: number) => boolean = () => true): RunLog {
  const out: [number, number, number, number][] = [];
  const killed = new Set(inputStats(log).killTimes);
  let k = 0;
  for (let i = 0; i < log.n; i++) {
    out.push([log.t[i], log.kind[i], log.dx[i], log.dy[i]]);
    if (log.kind[i] === 1 && killed.has(log.t[i]) && which(k++)) out.push([Math.round((log.t[i] + afterMs) * 1000) / 1000, 1, 0, 0]);
  }
  out.sort((a, b) => a[0] - b[0]);
  return {
    cfg: log.cfg,
    n: out.length,
    t: Float64Array.from(out, (e) => e[0]),
    kind: Uint8Array.from(out, (e) => e[1]),
    dx: Int32Array.from(out, (e) => e[2]),
    dy: Int32Array.from(out, (e) => e[3]),
  };
}

describe('inhumanFrom', () => {
  it('reaction: a median under 80 ms over 10 or more values', () => {
    const tenAt = (median: number) => [10, 20, 30, 40, median, median, 500, 600, 700, 800];
    expect(inhumanFrom(stats({ killMs: tenAt(79.9) }))).toBe('reaction');
    expect(inhumanFrom(stats({ killMs: tenAt(80) }))).toBeNull();
    expect(inhumanFrom(stats({ killMs: [70, 79.8, 10, 10, 10, 900, 900, 900, 900, 80] }))).toBe('reaction');
    expect(inhumanFrom(stats({ killMs: Array.from({ length: 9 }, () => 10) }))).toBeNull();
  });

  it('no_input: 5 kills in a row with no move since the kill before', () => {
    expect(inhumanFrom(kills(20, []))).toBeNull();
    expect(inhumanFrom(kills(20, [3, 4, 5, 6]))).toBeNull();
    expect(inhumanFrom(kills(20, [3, 4, 5, 6, 7]))).toBe('no_input');
    expect(inhumanFrom(kills(20, [0, 1, 2, 3, 4]))).toBe('no_input');
    expect(inhumanFrom(kills(20, [1, 2, 3, 4, 6, 7, 8, 9]))).toBeNull();
  });

  it('no_input: a move at the time of a kill counts for it, not for the next one', () => {
    const killTimes = [100, 200, 300, 400, 500, 600, 700];
    const at = (moveTimes: number[]) => stats({ killTimes, moveTimes, moveSizes: moveTimes.map((_, i) => [i, 1] as [number, number]) });
    expect(inhumanFrom(at([100, 200]))).toBe('no_input');
    expect(inhumanFrom(at([100, 200, 700]))).toBeNull();
  });

  it('uniform: 100 or more moves after time 0, all the same |dx| and |dy|', () => {
    const moves = (count: number, size: (i: number) => [number, number], from = 1) =>
      stats({ moveTimes: Array.from({ length: count }, (_, i) => from + i), moveSizes: Array.from({ length: count }, (_, i) => size(i)) });
    expect(inhumanFrom(moves(100, () => [2, -1]))).toBe('uniform');
    expect(inhumanFrom(moves(100, (i) => (i % 2 ? [2, -1] : [-2, 1])))).toBe('uniform');
    expect(inhumanFrom(moves(99, () => [2, -1]))).toBeNull();
    expect(inhumanFrom(moves(100, (i) => (i === 50 ? [3, -1] : [2, -1])))).toBeNull();
    expect(inhumanFrom(moves(100, (i) => (i === 50 ? [2, 0] : [2, -1])))).toBeNull();
    expect(inhumanFrom(moves(100, () => [2, -1], 0))).toBeNull();
  });

  it('checks in order reaction, no_input, uniform', () => {
    const all = stats({ killTimes: [1, 2, 3, 4, 5], killMs: Array.from({ length: 10 }, () => 1), moveTimes: [], moveSizes: [] });
    expect(inhumanFrom(all)).toBe('reaction');
    expect(inhumanFrom({ ...all, killMs: [] })).toBe('no_input');
  });
});

describe('inputStats and inhuman on logs', { timeout: 30000 }, () => {
  it('a perfect gridshot at 50 ms a kill reads as reaction', () => {
    expect(inhuman(perfectRun(runCfg('gridshot', 30000, 50), 50).log)).toBe('reaction');
  });

  it.each(DRILL_IDS)('an honest %s run passes', (drill) => {
    for (const seed of [1, 2, 3]) expect(inhuman(humanRun(runCfg(drill, drill === 'clusters' ? CLUSTERS_CAP_MS : 30000, seed), seed).log)).toBeNull();
  });

  it('kill gaps for clicking drills, without a first kill at time 0; none for tracking', () => {
    const p = perfectRun(runCfg('gridshot', 15000, 1), 200);
    const s = inputStats(p.log);
    expect(s.killTimes.length).toBe(p.result.hits);
    expect(s.killMs.every((ms) => ms === 200)).toBe(true);
    expect(s.moveTimes.length).toBe(Array.from(p.log.kind).filter((k) => k === 0).length);
    expect(s.moveSizes[0]).toEqual([p.log.dx[0], p.log.dy[0]]);
    expect(inputStats(humanRun(runCfg('tracking', 15000, 1)).log).killMs).toEqual([]);
  });

  it('flicks: appearance to the first click after it, hit or miss; the opening hit left out', () => {
    const p = perfectRun(runCfg('flicks', 30000, 1), 300);
    const s = inputStats(p.log);
    expect(s.killMs.length).toBe(p.result.hits - 1);
    expect(s.killMs.every((ms) => ms === 300)).toBe(true);
    expect(inhuman(p.log)).toBeNull();
    // A click 60 ms after each target appears, before the flick lands, is the first input.
    const spray = withClicksAfterKills(p.log, 60);
    expect(inputStats(spray).killMs.every((ms) => ms === 60)).toBe(true);
    expect(inhuman(spray)).toBe('reaction');
    // From 50 ms on a click counts; under it, it is the hit's own press bouncing and is passed over.
    expect(inputStats(withClicksAfterKills(p.log, 50)).killMs.every((ms) => ms === 50)).toBe(true);
    const chatter = withClicksAfterKills(p.log, 49.999);
    expect(inputStats(chatter).killMs.every((ms) => ms === 300)).toBe(true);
    expect(inhuman(chatter)).toBeNull();
  });

  it('flicks: an honest run with switch chatter after most hits is not held', () => {
    const run = humanRun(runCfg('flicks', 30000, 4), 4);
    const chatter = withClicksAfterKills(run.log, 12, (k) => k % 4 !== 0);
    expect(chatter.n - run.log.n).toBeGreaterThan(20);
    expect(inhuman(chatter)).toBeNull();
    // Without the chatter rule these would be most of the values, at 12 ms.
    expect(inputStats(chatter).killMs).toEqual(inputStats(run.log).killMs);
  });

  it('takes the analysis verifyRun made instead of simulating again', () => {
    const p = perfectRun(runCfg('gridshot', 30000, 50), 50);
    const a = analyzeRun(p.log);
    expect(inputStats(p.log, a)).toEqual(inputStats(p.log));
    expect(inhuman(p.log, a)).toBe('reaction');
  });
});

describe('beatsTopTooFar', () => {
  it('more than 10% over a positive top', () => {
    expect(beatsTopTooFar(111, 100)).toBe(true);
    expect(beatsTopTooFar(110, 100)).toBe(false);
    expect(beatsTopTooFar(5, null)).toBe(false);
    expect(beatsTopTooFar(5, 0)).toBe(false);
  });
});

describe('holdsOverTop', () => {
  it('holds a run far over the top only on a board of 20 or more', () => {
    // The owner's gridshot 15: a friend's 2750 at #1, the owner's honest 8100.
    expect(PERCENTILE_MIN_TOTAL).toBe(20);
    expect(holdsOverTop(8100, { top: 2750, total: 1 })).toBe(false);
    expect(holdsOverTop(8100, { top: 2750, total: 19 })).toBe(false);
    expect(holdsOverTop(8100, { top: 2750, total: 20 })).toBe(true);
    expect(holdsOverTop(8100, { top: 2750, total: 400 })).toBe(true);
    // Under 1.1 × the top, held on no board.
    expect(holdsOverTop(3000, { top: 2750, total: 20 })).toBe(false);
    // An empty board, or a top of 0, holds nothing.
    expect(holdsOverTop(8100, { top: null, total: 0 })).toBe(false);
    expect(holdsOverTop(8100, { top: 0, total: 20 })).toBe(false);
  });
});

describe('the switching drills', () => {
  it('switchtrack has no reaction check: no kill times, and its kills are never fast enough to hold', () => {
    const run = scriptedSwitchTrackRun(2, 30000);
    expect(analyzeRun(run.log).kills.length).toBeGreaterThan(10);
    expect(inputStats(run.log).killMs).toEqual([]);
    expect(inhuman(run.log)).toBeNull();
  });

  it('switchflick has no reaction check either: no kill times, a script run is not held', () => {
    const run = scriptedSwitchFlickRun(2, 30000);
    const a = analyzeRun(run.log);
    expect(a.kills.length).toBeGreaterThan(10);
    expect(inputStats(run.log, a).killMs).toEqual([]);
    expect(inhuman(run.log, a)).toBeNull();
    // Kills every 40 ms are too fast for a hand, and a drill with no kill times cannot show it.
    expect(inhumanFrom(stats({ killMs: Array.from({ length: 12 }, () => 40) }))).toBe('reaction');
  });

  it('switchflick: more kills than floor(durationMs / holdMs) are inhuman', () => {
    const run = scriptedSwitchFlickRun(2, 30000);
    const a = analyzeRun(run.log);
    // 30000 / 200 = 150 kills at most: a hand, held on a target for holdMs each, cannot make more.
    const kills = (n: number) => ({ ...a, kills: Array.from({ length: n }, (_, i) => ({ t: i * 10, gapMs: 10, flickMs: null })) });
    expect(inhuman(run.log, kills(150))).toBeNull();
    expect(inhuman(run.log, kills(151))).toBe('reaction');
    // holdMs is the log's own: a run of a longer hold allows fewer
    const slow = { ...run.log, cfg: { ...run.log.cfg, params: { holdMs: 1000 } } };
    expect(inhuman(slow, kills(30))).toBeNull();
    expect(inhuman(slow, kills(31))).toBe('reaction');
  });
});
