import { describe, expect, it } from 'vitest';
import type { BestRow } from '../../account/backend';
import type { Board } from '../../account/boards';
import { CLUSTERS_CAP_MS } from '../../sim';
import { ranksAt } from './useRanks';

const row = (board: Board, rank: number): BestRow => ({ board, rank, total: 200, runId: 'r', score: 1, accuracy: 1, cm360: 30, at: '2026-12-01T00:00:00.000Z', hasLog: false });

describe('ranksAt', () => {
  const rows = [
    row({ drill: 'gridshot', durationMs: 30000 }, 3),
    row({ drill: 'gridshot', durationMs: 60000 }, 14),
    row({ drill: 'flicks', durationMs: 15000 }, 40),
    row({ drill: 'clusters', durationMs: CLUSTERS_CAP_MS }, 7),
  ];

  it('takes each drill at the chosen length, clusters at its own, and leaves unranked drills out', () => {
    expect(ranksAt(rows, 30000)).toEqual({ gridshot: 3, clusters: 7 });
    expect(ranksAt(rows, 60000)).toEqual({ gridshot: 14, clusters: 7 });
    expect(ranksAt(rows, 15000)).toEqual({ flicks: 40, clusters: 7 });
  });

  it('no rows, no ranks', () => {
    expect(ranksAt([], 30000)).toEqual({});
  });
});
