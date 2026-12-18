import { describe, expect, it } from 'vitest';
import { CLUSTERS_CAP_MS } from '../sim';
import { BOARDS, boardSegments, isBoard, PAGE_SIZE, parseBoard, percentileOf, rankRuns, topLabel, type RankableRun } from './boards';

const run = (o: Partial<RankableRun>): RankableRun => ({
  userId: 'u1', runId: 'r1', score: 100, accuracy: 0.9, cm360: 30, at: '2026-12-01T00:00:00.000Z', hasLog: true, ...o,
});

describe('boards', () => {
  it('has 19 boards', () => {
    expect(BOARDS.length).toBe(19);
    expect(PAGE_SIZE).toBe(100);
    expect(BOARDS[12]).toEqual({ drill: 'clusters', durationMs: CLUSTERS_CAP_MS });
  });
  it('BOARDS has the six new boards after clusters', () => {
    expect(BOARDS.slice(13)).toEqual([15000, 30000, 60000].flatMap((durationMs) => [{ drill: 'switchtrack', durationMs }]).concat([15000, 30000, 60000].map((durationMs) => ({ drill: 'switchflick', durationMs }))));
    expect(parseBoard(['switchtrack', '30'], 60000)).toEqual({ drill: 'switchtrack', durationMs: 30000 });
    expect(parseBoard(['switchflick'], 15000)).toEqual({ drill: 'switchflick', durationMs: 15000 });
    expect(parseBoard(['switchflick', '45'], 60000)).toBeNull();
  });
  it('isBoard', () => {
    expect(isBoard({ drill: 'gridshot', durationMs: 30000 })).toBe(true);
    expect(isBoard({ drill: 'gridshot', durationMs: 10000 })).toBe(false);
    expect(isBoard({ drill: 'clusters', durationMs: 30000 })).toBe(false);
    expect(isBoard({ drill: 'nope', durationMs: 30000 })).toBe(false);
  });
  it('parseBoard', () => {
    expect(parseBoard(['gridshot', '30'], 60000)).toEqual({ drill: 'gridshot', durationMs: 30000 });
    expect(parseBoard([], 60000)).toEqual({ drill: 'gridshot', durationMs: 60000 });
    expect(parseBoard(undefined, 60000)).toEqual({ drill: 'gridshot', durationMs: 60000 });
    expect(parseBoard(['flicks'], 15000)).toEqual({ drill: 'flicks', durationMs: 15000 });
    expect(parseBoard(['clusters'], 60000)).toEqual({ drill: 'clusters', durationMs: CLUSTERS_CAP_MS });
    expect(parseBoard(['clusters', '150'], 60000)).toEqual({ drill: 'clusters', durationMs: CLUSTERS_CAP_MS });
    expect(parseBoard(['clusters', '120'], 60000)).toBeNull();
    expect(parseBoard(['gridshot', '45'], 60000)).toBeNull();
    expect(parseBoard(['nope'], 60000)).toBeNull();
    expect(parseBoard(['gridshot', '30', 'x'], 60000)).toBeNull();
    expect(parseBoard(['gridshot', '30.0'], 60000)).toBeNull();
    expect(parseBoard(['gridshot', '030'], 60000)).toBeNull();
  });
  it('boardSegments round-trips', () => {
    expect(boardSegments({ drill: 'gridshot', durationMs: 30000 })).toEqual(['gridshot', '30']);
    expect(boardSegments({ drill: 'clusters', durationMs: CLUSTERS_CAP_MS })).toEqual(['clusters', '150']);
    for (const b of BOARDS) expect(parseBoard(boardSegments(b), 60000)).toEqual(b);
  });
});

describe('rankRuns', () => {
  it('keeps a player best run', () => {
    const r = rankRuns([run({ runId: 'a', score: 5 }), run({ runId: 'b', score: 9 })], null);
    expect(r).toHaveLength(1);
    expect(r[0]).toMatchObject({ runId: 'b', rank: 1 });
  });
  it('ties: earlier at, then smaller runId', () => {
    const r = rankRuns([
      run({ userId: 'a', runId: 'z', at: '2026-12-02T00:00:00.000Z' }),
      run({ userId: 'b', runId: 'y', at: '2026-12-01T00:00:00.000Z' }),
      run({ userId: 'c', runId: 'x', at: '2026-12-01T00:00:00.000Z' }),
    ], null);
    expect(r.map((x) => x.userId)).toEqual(['c', 'b', 'a']);
    expect(r.map((x) => x.rank)).toEqual([1, 2, 3]);
  });
  it('same player tie keeps earlier run', () => {
    const r = rankRuns([run({ runId: 'b', at: '2026-12-02T00:00:00.000Z' }), run({ runId: 'a', at: '2026-12-03T00:00:00.000Z' })], null);
    expect(r[0].runId).toBe('b');
  });
  it('since drops earlier, keeps equal', () => {
    const since = '2026-12-01T00:00:00.000Z';
    const r = rankRuns([
      run({ userId: 'a', runId: 'old', score: 999, at: '2026-11-30T23:59:59.999Z' }),
      run({ userId: 'a', runId: 'in', score: 1, at: since }),
      run({ userId: 'b', runId: 'older', score: 50, at: '2026-11-01T00:00:00.000Z' }),
    ], since);
    expect(r).toHaveLength(1);
    expect(r[0]).toMatchObject({ userId: 'a', runId: 'in', rank: 1 });
  });
  it('compares instants, not strings, across +00:00 and Z forms', () => {
    const since = '2026-12-01T00:00:00Z';
    const r = rankRuns([
      run({ userId: 'a', runId: 'b', at: '2026-12-01T00:00:00+00:00' }),
      run({ userId: 'b', runId: 'a', at: '2026-12-01T00:00:00.000Z' }),
      run({ userId: 'c', runId: 'c', at: '2026-11-30T23:59:59.999Z' }),
      run({ userId: 'd', runId: 'd', score: 100, at: '2026-12-01T00:00:00.500+00:00' }),
    ], since);
    expect(r.map((x) => x.userId)).toEqual(['b', 'a', 'd']);
  });
  it('rankRuns leaves out runs at or after until', () => {
    const since = '2026-12-01T00:00:00.000Z';
    const until = '2027-01-01T00:00:00.000Z';
    const r = rankRuns([
      run({ userId: 'a', runId: 'at-until', score: 999, at: until }),
      run({ userId: 'a', runId: 'a-in', score: 10, at: '2026-12-20T00:00:00.000Z' }),
      run({ userId: 'b', runId: 'last-ms', score: 20, at: '2026-12-31T23:59:59.999Z' }),
      run({ userId: 'b', runId: 'b-lower', score: 5, at: '2026-12-02T00:00:00.000Z' }),
      run({ userId: 'c', runId: 'after', score: 500, at: '2027-01-02T00:00:00.000Z' }),
    ], since, until);
    expect(r.map((x) => [x.userId, x.runId, x.rank])).toEqual([
      ['b', 'last-ms', 1],
      ['a', 'a-in', 2],
    ]);
    // Without until the window is open: the runs after it count.
    expect(rankRuns([run({ runId: 'late', at: '2030-01-01T00:00:00.000Z' })], since).map((x) => x.runId)).toEqual(['late']);
  });
  it('ranks 1..n and handles empty', () => {
    expect(rankRuns([], null)).toEqual([]);
    const r = rankRuns([1, 2, 3, 4].map((n) => run({ userId: `u${n}`, score: n })), null);
    expect(r.map((x) => x.rank)).toEqual([1, 2, 3, 4]);
    expect(r.map((x) => x.score)).toEqual([4, 3, 2, 1]);
  });
});

describe('topLabel', () => {
  it('shows top n% from 20 players, up to 50 only', () => {
    expect(topLabel(10, 20)).toBe('top 50%');
    expect(topLabel(11, 20)).toBeNull();
    expect(topLabel(1, 19)).toBeNull();
    expect(topLabel(1, 400)).toBe('top 1%');
    expect(topLabel(12, 400)).toBe('top 3%');
    expect(topLabel(200, 400)).toBe('top 50%');
    expect(topLabel(201, 400)).toBeNull();
    expect(topLabel(105, 118)).toBeNull();
  });

  it('keeps the 50% cap: rank 15 of 20 shows the rank only', () => {
    expect(percentileOf(15, 20)).toBe(75);
    expect(topLabel(15, 20)).toBeNull();
  });
});

describe('percentileOf', () => {
  it('at the bounds', () => {
    expect(percentileOf(1, 20)).toBe(5);
    expect(percentileOf(20, 20)).toBe(100);
    expect(percentileOf(1, 19)).toBeNull();
    expect(percentileOf(19, 20)).toBe(95);
    expect(percentileOf(12, 400)).toBe(3);
    expect(percentileOf(1, 1000)).toBe(1);
  });

  it('is exact where the float quotient is not', () => {
    expect(percentileOf(7, 25)).toBe(28);
    expect(percentileOf(7, 50)).toBe(14);
    expect(percentileOf(11, 20)).toBe(55);
  });

  it('is null off the board', () => {
    expect(percentileOf(0, 30)).toBeNull();
    expect(percentileOf(31, 30)).toBeNull();
    expect(percentileOf(3, -1)).toBeNull();
  });
});
