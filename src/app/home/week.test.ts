import { describe, expect, it } from 'vitest';
import type { BestRow } from '../../account/backend';
import type { Board } from '../../account/boards';
import { CLUSTERS_CAP_MS, RULES_VERSION } from '../../sim';
import type { RunSummary } from '../../store';
import { topPlacements, weekStats } from './week';

let seq = 0;
function run(over: Partial<RunSummary> & { at: string }): RunSummary {
  seq++;
  return {
    id: `r${String(seq).padStart(4, '0')}`,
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

// 2026-12-06 is a Sunday; the week from Monday 2026-12-07 00:00 UTC.
const MONDAY = Date.parse('2026-12-07T00:00:00.000Z');
const WEDNESDAY = Date.parse('2026-12-09T12:00:00.000Z');

describe('weekStats', () => {
  it('an empty history is all zeros', () => {
    expect(weekStats([], WEDNESDAY)).toEqual({ runs: 0, playedMs: 0, drills: 0, days: 0, newBests: 0 });
  });

  it('the week begins Monday 00:00 UTC: a run at Sunday 23:59 is last week', () => {
    const sunday = run({ at: '2026-12-06T23:59:59.999Z', score: 500 });
    const monday = run({ at: '2026-12-07T00:00:00.000Z', score: 400 });
    expect(weekStats([sunday], MONDAY)).toEqual({ runs: 0, playedMs: 0, drills: 0, days: 0, newBests: 0 });
    const s = weekStats([monday, sunday], MONDAY);
    expect(s.runs).toBe(1);
    expect(s.playedMs).toBe(30000);
    // Below Sunday's 500 on its board: not a new best.
    expect(s.newBests).toBe(0);
    // On Sunday itself, the week is the one that began on Monday the 30th: Sunday's run in it, Monday's not.
    const lastWeek = weekStats([monday, sunday], Date.parse('2026-12-06T23:59:59.999Z'));
    expect(lastWeek).toMatchObject({ runs: 1, newBests: 1 });
  });

  it('counts runs, drills and UTC days played this week', () => {
    const runs = [
      run({ at: '2026-12-07T08:00:00.000Z', drill: 'gridshot' }),
      run({ at: '2026-12-07T23:30:00.000Z', drill: 'flicks' }),
      run({ at: '2026-12-09T01:00:00.000Z', drill: 'gridshot', durationMs: 60000 }),
      run({ at: '2026-12-04T10:00:00.000Z', drill: 'tracking' }),
    ];
    expect(weekStats(runs, WEDNESDAY)).toMatchObject({ runs: 3, drills: 2, days: 2, playedMs: 30000 + 30000 + 60000 });
  });

  it('a clusters run cleared before its cap counts the time it took', () => {
    const cleared = run({ at: '2026-12-08T10:00:00.000Z', drill: 'clusters', durationMs: CLUSTERS_CAP_MS, endedAtMs: 41_250 });
    const capped = run({ at: '2026-12-08T10:05:00.000Z', drill: 'clusters', durationMs: CLUSTERS_CAP_MS });
    expect(weekStats([cleared, capped], WEDNESDAY).playedMs).toBe(41_250 + CLUSTERS_CAP_MS);
  });

  it('counts each run that set a best on its board when played, the first on a board too', () => {
    const runs = [
      run({ at: '2026-12-01T10:00:00.000Z', score: 900 }),
      run({ at: '2026-12-07T10:00:00.000Z', score: 950 }), // beats 900
      run({ at: '2026-12-07T11:00:00.000Z', score: 920 }), // below 950
      run({ at: '2026-12-08T10:00:00.000Z', score: 950 }), // ties: not a best
      run({ at: '2026-12-08T11:00:00.000Z', score: 990 }), // beats 950
      run({ at: '2026-12-08T12:00:00.000Z', drill: 'flicks', score: 1 }), // first flicks 30 s
      run({ at: '2026-12-08T13:00:00.000Z', score: 100, durationMs: 60000 }), // first gridshot 60 s
    ];
    // Newest first, as listRuns gives them: the order of the list does not matter.
    expect(weekStats([...runs].reverse(), WEDNESDAY).newBests).toBe(4);
  });

  it('playlist runs count in runs and time but never as new bests, nor against later runs', () => {
    const runs = [
      run({ at: '2026-12-07T10:00:00.000Z', score: 5000, playlistId: 'p1' }),
      run({ at: '2026-12-07T11:00:00.000Z', score: 900 }),
    ];
    expect(weekStats(runs, WEDNESDAY)).toMatchObject({ runs: 2, playedMs: 60000, newBests: 1 });
  });

  it('runs under older rules count in runs and time but never as new bests, nor against later runs', () => {
    const runs = [
      run({ at: '2026-12-07T09:00:00.000Z', score: 5000, rules: RULES_VERSION - 1 }),
      run({ at: '2026-12-07T10:00:00.000Z', drill: 'clusters', durationMs: CLUSTERS_CAP_MS, score: 5000, firstClusters: true }),
      run({ at: '2026-12-07T11:00:00.000Z', score: 900 }),
      run({ at: '2026-12-07T12:00:00.000Z', drill: 'clusters', durationMs: CLUSTERS_CAP_MS, score: 10 }),
    ];
    expect(weekStats(runs, WEDNESDAY)).toMatchObject({ runs: 4, newBests: 2 });
  });
});

describe('topPlacements', () => {
  const row = (board: Board, rank: number, total = 200): BestRow => ({ board, rank, total, runId: 'r', score: 1, accuracy: 1, cm360: 30, at: '2026-12-01T00:00:00.000Z', hasLog: false });

  it('the best three ranks, the larger board first on a tie', () => {
    const a = row({ drill: 'gridshot', durationMs: 30000 }, 12);
    const b = row({ drill: 'flicks', durationMs: 60000 }, 3, 50);
    const c = row({ drill: 'tracking', durationMs: 15000 }, 3, 400);
    const d = row({ drill: 'clusters', durationMs: CLUSTERS_CAP_MS }, 40);
    const e = row({ drill: 'precision', durationMs: 30000 }, 1);
    expect(topPlacements([a, b, c, d, e])).toEqual([e, c, b]);
    expect(topPlacements([d, a])).toEqual([a, d]);
    expect(topPlacements([])).toEqual([]);
  });
});
