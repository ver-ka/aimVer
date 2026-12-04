import { describe, expect, it, vi } from 'vitest';
import { emitLocal, onLocal } from './hooks';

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
