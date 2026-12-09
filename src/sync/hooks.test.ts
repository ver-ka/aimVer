import { describe, expect, it, vi } from 'vitest';
import { emitLocal, isRunActive, onAnyRunStatus, onLocal, onRunActive, onRunStatus, setRunActive, setRunStatus } from './hooks';

describe('local changes', () => {
  it('reach each listener until it unsubscribes, past one that throws', () => {
    const bad = onLocal(() => {
      throw new Error('listener');
    });
    const seen = vi.fn();
    const off = onLocal(seen);
    emitLocal({ kind: 'account-deleted', userId: 'u1' });
    expect(seen).toHaveBeenCalledWith({ kind: 'account-deleted', userId: 'u1' });
    off();
    bad();
    emitLocal({ kind: 'account-deleted', userId: 'u2' });
    expect(seen).toHaveBeenCalledTimes(1);
  });
});

describe('run statuses', () => {
  it('reach the run\'s listeners, a late one at once with the last, and every-run listeners', () => {
    const any = vi.fn();
    const offAny = onAnyRunStatus(any);
    const early = vi.fn();
    const off = onRunStatus('r1', early);
    setRunStatus('r1', { state: 'queued' });
    setRunStatus('r2', { state: 'held' });
    setRunStatus('r1', { state: 'verified', rank: 3, total: 40 });
    expect(early.mock.calls).toEqual([[{ state: 'queued' }], [{ state: 'verified', rank: 3, total: 40 }]]);
    const late = vi.fn();
    onRunStatus('r1', late);
    expect(late).toHaveBeenCalledWith({ state: 'verified', rank: 3, total: 40 });
    expect(any.mock.calls.map((c) => c[0])).toEqual(['r1', 'r2', 'r1']);
    off();
    offAny();
    setRunStatus('r1', { state: 'unverified' });
    expect(early).toHaveBeenCalledTimes(2);
    expect(any).toHaveBeenCalledTimes(3);
  });
});

describe('run active', () => {
  it('tells listeners of each change only', () => {
    const seen: boolean[] = [];
    const off = onRunActive((a) => seen.push(a));
    setRunActive(true);
    setRunActive(true);
    expect(isRunActive()).toBe(true);
    setRunActive(false);
    off();
    setRunActive(true);
    setRunActive(false);
    expect(seen).toEqual([true, false]);
  });
});

/** BroadcastChannel between "tabs" of this process: each message goes to every other channel of the name, a task later. */
class Bus {
  static open = new Set<Bus>();
  static posted: unknown[] = [];
  onmessage: ((e: { data: unknown }) => void) | null = null;
  constructor(readonly name: string) {
    Bus.open.add(this);
  }
  postMessage(data: unknown): void {
    Bus.posted.push(data);
    for (const other of Bus.open) if (other !== this && other.name === this.name) setTimeout(() => other.onmessage?.({ data: structuredClone(data) }), 0);
  }
  close(): void {
    Bus.open.delete(this);
  }
}

/** A fresh copy of the module, as another tab of the site holds it. */
async function tab(): Promise<typeof import('./hooks')> {
  vi.resetModules();
  return import('./hooks');
}

const tick = () => new Promise((r) => setTimeout(r, 5));

describe('run statuses across tabs', () => {
  it('a status set in one tab reaches the other tabs once, and is not sent back or heard twice where it was set', async () => {
    vi.stubGlobal('BroadcastChannel', Bus);
    Bus.open.clear();
    Bus.posted = [];
    const play = await tab();
    const board = await tab();
    const there = vi.fn();
    const here = vi.fn();
    const one = vi.fn();
    board.onAnyRunStatus(there);
    board.onRunStatus('r1', one);
    play.onAnyRunStatus(here);
    play.setRunStatus('r1', { state: 'verified', rank: 2, total: 9, newBest: true });
    await tick();
    expect(there.mock.calls).toEqual([['r1', { state: 'verified', rank: 2, total: 9, newBest: true }]]);
    expect(one.mock.calls).toEqual([[{ state: 'verified', rank: 2, total: 9, newBest: true }]]);
    expect(board.runStatusOf('r1')).toEqual({ state: 'verified', rank: 2, total: 9, newBest: true });
    expect(here).toHaveBeenCalledTimes(1);
    // Only the tab that set it posted: the others do not pass it on.
    expect(Bus.posted).toHaveLength(1);
    // And the other way.
    board.setRunStatus('r2', { state: 'held' });
    await tick();
    expect(here.mock.calls.map((c) => c[0])).toEqual(['r1', 'r2']);
    expect(there).toHaveBeenCalledTimes(2);
    expect(Bus.posted).toHaveLength(2);
    vi.unstubAllGlobals();
  });

  it('a message that is no status is ignored', async () => {
    vi.stubGlobal('BroadcastChannel', Bus);
    Bus.open.clear();
    const board = await tab();
    const there = vi.fn();
    board.onAnyRunStatus(there);
    const other = new Bus('aimver.run-status');
    for (const data of [null, 'x', { runId: 1, status: { state: 'held' } }, { runId: 'r1', status: { state: 'nope' } }, { runId: 'r1' }, { runId: 'r1', status: { state: 'verified', rank: '3', total: 9 } }, { runId: 'r1', status: { state: 'verified', total: 9 } }, { runId: 'r1', status: { state: 'verified', rank: 3, total: null, newBest: 'yes' } }]) other.postMessage(data);
    await tick();
    expect(there).not.toHaveBeenCalled();
    // A well-formed one is rebuilt from the known fields only.
    other.postMessage({ runId: 'r1', status: { state: 'verified', rank: 3, total: null, extra: 1 } });
    await tick();
    expect(there.mock.calls).toEqual([['r1', { state: 'verified', rank: 3, total: null }]]);
    // An unranked one keeps `closed` (the daily's day closed), and only as true.
    other.postMessage({ runId: 'r2', status: { state: 'unverified', closed: true } });
    other.postMessage({ runId: 'r3', status: { state: 'unverified', closed: 'yes' } });
    await tick();
    expect(there.mock.calls.slice(1)).toEqual([['r2', { state: 'unverified', closed: true }], ['r3', { state: 'unverified' }]]);
    vi.unstubAllGlobals();
  });

  it('without BroadcastChannel, or with one that throws, statuses still reach this tab', async () => {
    vi.stubGlobal('BroadcastChannel', undefined);
    const a = await tab();
    const seen = vi.fn();
    a.onAnyRunStatus(seen);
    a.setRunStatus('r1', { state: 'held' });
    vi.stubGlobal('BroadcastChannel', function Broken() {
      throw new Error('blocked');
    });
    const b = await tab();
    b.onAnyRunStatus(seen);
    b.setRunStatus('r2', { state: 'held' });
    expect(seen.mock.calls.map((c) => c[0])).toEqual(['r1', 'r2']);
    vi.unstubAllGlobals();
  });
});
