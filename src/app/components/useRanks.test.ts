// @vitest-environment jsdom
import { act, createElement } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { BestRow } from '../../account/backend';
import type { Board } from '../../account/boards';
import { CLUSTERS_CAP_MS } from '../../sim';
import { emitLocal, setRunStatus } from '../../sync/hooks';
import { ranksAt, useBestRows, type Ranks } from './useRanks';

const row = (board: Board, rank: number): BestRow => ({ board, rank, total: 200, runId: 'r', score: 1, accuracy: 1, cm360: 30, at: '2026-12-01T00:00:00.000Z', hasLog: false });

const bests = vi.fn<(userId: string) => Promise<{ ok: true; data: BestRow[] }>>();
vi.mock('../../account/client', () => ({ loadBackend: () => Promise.resolve({ bests }) }));
vi.mock('./useAccount', () => ({ useAccount: () => ({ state: 'in', user: { id: 'u1', avatarUrl: null }, profile: { id: 'u1' } }) }));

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

describe('useBestRows', () => {
  let seen: (Ranks | null)[] = [];
  let unmount: () => void = () => {};

  function Probe() {
    const rows = useBestRows();
    seen.push(rows && ranksAt(rows, 30000));
    return null;
  }

  beforeEach(async () => {
    (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    seen = [];
    bests.mockReset();
    bests.mockResolvedValue({ ok: true, data: [row({ drill: 'gridshot', durationMs: 30000 }, 5)] });
    const root = createRoot(document.createElement('div'));
    await act(async () => root.render(createElement(Probe)));
    unmount = () => act(() => root.unmount());
  });

  afterEach(() => unmount());

  it('reads the bests once as it mounts', () => {
    expect(bests).toHaveBeenCalledTimes(1);
    expect(bests).toHaveBeenCalledWith('u1');
    expect(seen.at(-1)).toEqual({ gridshot: 5 });
  });

  it('reads again when a run of this session is verified, and only then', async () => {
    bests.mockResolvedValue({ ok: true, data: [row({ drill: 'gridshot', durationMs: 30000 }, 2)] });
    await act(async () => setRunStatus('run-1', { state: 'queued' }));
    await act(async () => setRunStatus('run-1', { state: 'held' }));
    expect(bests).toHaveBeenCalledTimes(1);
    await act(async () => setRunStatus('run-1', { state: 'verified', rank: 2, total: 200 }));
    expect(bests).toHaveBeenCalledTimes(2);
    expect(seen.at(-1)).toEqual({ gridshot: 2 });
  });

  it('reads again when the sync engine has pulled rows in', async () => {
    await act(async () => emitLocal({ kind: 'settings' }));
    expect(bests).toHaveBeenCalledTimes(1);
    await act(async () => emitLocal({ kind: 'pulled' }));
    expect(bests).toHaveBeenCalledTimes(2);
  });
});
