import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { FINDER_CHECK_KEY, clearPassedCheck, loadPassedCheck, savePassedCheck } from './finderCheck';

function stubStorage(): Map<string, string> {
  const m = new Map<string, string>();
  vi.stubGlobal('localStorage', {
    getItem: (k: string) => m.get(k) ?? null,
    setItem: (k: string, v: string) => void m.set(k, v),
    removeItem: (k: string) => void m.delete(k),
  });
  return m;
}

describe('passed turn check', () => {
  let store: Map<string, string>;
  beforeEach(() => {
    store = stubStorage();
  });
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('none until one is saved; saved, it reads back; cleared, none again', () => {
    expect(loadPassedCheck()).toBeNull();
    expect(savePassedCheck({ dpi: 800, cm360: 34, gameId: 'valorant' })).toBe(true);
    expect(loadPassedCheck()).toEqual({ dpi: 800, cm360: 34, gameId: 'valorant' });
    expect(clearPassedCheck()).toBe(true);
    expect(loadPassedCheck()).toBeNull();
    expect(store.has(FINDER_CHECK_KEY)).toBe(false);
  });

  it('a value that does not parse reads as none', () => {
    store.set(FINDER_CHECK_KEY, '{nope');
    expect(loadPassedCheck()).toBeNull();
    store.set(FINDER_CHECK_KEY, JSON.stringify({ dpi: 800 }));
    expect(loadPassedCheck()).toBeNull();
  });

  it('storage that throws: nothing passed, nothing thrown', () => {
    vi.stubGlobal('localStorage', {
      getItem: () => {
        throw new Error('denied');
      },
      setItem: () => {
        throw new Error('denied');
      },
      removeItem: () => {
        throw new Error('denied');
      },
    });
    expect(loadPassedCheck()).toBeNull();
    // A refused pass holds for the page, so the check is not due again at every session; clear drops it.
    expect(savePassedCheck({ dpi: 800, cm360: 34, gameId: null })).toBe(false);
    expect(loadPassedCheck()).toEqual({ dpi: 800, cm360: 34, gameId: null });
    expect(clearPassedCheck()).toBe(false);
    expect(loadPassedCheck()).toBeNull();
  });

  it('a pass storage refused does not outlive a later stored pass or a clear', () => {
    let refuse = true;
    vi.stubGlobal('localStorage', {
      getItem: (k: string) => store.get(k) ?? null,
      setItem: (k: string, v: string) => {
        if (refuse) throw new Error('quota');
        store.set(k, v);
      },
      removeItem: (k: string) => void store.delete(k),
    });
    savePassedCheck({ dpi: 800, cm360: 34, gameId: null });
    expect(loadPassedCheck()).toEqual({ dpi: 800, cm360: 34, gameId: null });
    refuse = false;
    savePassedCheck({ dpi: 1600, cm360: 40, gameId: null });
    store.delete(FINDER_CHECK_KEY);
    expect(loadPassedCheck()).toBeNull();
  });
});
