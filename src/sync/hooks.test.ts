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
