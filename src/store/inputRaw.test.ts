import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { INPUT_RAW_KEY, loadLastRaw, saveLastRaw } from './inputRaw';

describe('last raw-input result', () => {
  let m: Map<string, string>;
  beforeEach(() => {
    m = new Map();
    vi.stubGlobal('localStorage', {
      getItem: (k: string) => m.get(k) ?? null,
      setItem: (k: string, v: string) => void m.set(k, v),
      removeItem: (k: string) => void m.delete(k),
    });
  });
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('none before a lock; then the last lock its result', () => {
    expect(loadLastRaw()).toBeNull();
    expect(saveLastRaw(true)).toBe(true);
    expect(loadLastRaw()).toBe(true);
    saveLastRaw(false);
    expect(loadLastRaw()).toBe(false);
  });

  it('a corrupt value reads as none', () => {
    for (const v of ['1', 'yes', '', '{"raw":true}']) {
      m.set(INPUT_RAW_KEY, v);
      expect(loadLastRaw()).toBeNull();
    }
  });

  it('storage that throws: none, nothing thrown', () => {
    const boom = () => {
      throw new Error('denied');
    };
    vi.stubGlobal('localStorage', { getItem: boom, setItem: boom, removeItem: boom });
    expect(loadLastRaw()).toBeNull();
    expect(saveLastRaw(true)).toBe(false);
  });
});
