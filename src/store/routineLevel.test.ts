import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { loadRoutineLevels, saveRoutineLevel } from './routineLevel';

const KEY = 'aimver.routineLevels.v1';

describe('routineLevel', () => {
  let m: Map<string, string>;
  beforeEach(() => {
    m = new Map();
    vi.stubGlobal('localStorage', {
      getItem: (k: string) => m.get(k) ?? null,
      setItem: (k: string, v: string) => void m.set(k, v),
      removeItem: (k: string) => void m.delete(k),
    });
  });
  afterEach(() => vi.unstubAllGlobals());

  it('is empty when nothing is stored or the store is unreadable', () => {
    expect(loadRoutineLevels()).toEqual({});
    m.set(KEY, '{nope');
    expect(loadRoutineLevels()).toEqual({});
    m.set(KEY, '[1]');
    expect(loadRoutineLevels()).toEqual({});
  });

  it('round-trips and keeps other routines', () => {
    saveRoutineLevel('core', 2, '2026-12-18T10:00:00.000Z');
    saveRoutineLevel('tracking', 3, '2026-12-18T11:00:00.000Z');
    saveRoutineLevel('core', 1, '2026-12-18T12:00:00.000Z');
    expect(loadRoutineLevels()).toEqual({
      core: { level: 1, at: '2026-12-18T12:00:00.000Z' },
      tracking: { level: 3, at: '2026-12-18T11:00:00.000Z' },
    });
  });

  it('repairs: drops unknown ids, bad levels and bad dates', () => {
    const at = '2026-12-18T10:00:00.000Z';
    m.set(
      KEY,
      JSON.stringify({
        core: { level: 2, at },
        bogus: { level: 1, at },
        tracking: { level: 1.5, at },
        clicking: { level: 4, at },
        switching: { level: 0, at },
        'pre-game': { level: 1, at: 'yesterday' },
      }),
    );
    expect(loadRoutineLevels()).toEqual({ core: { level: 2, at } });
  });

  it('save does not throw when storage refuses', () => {
    vi.stubGlobal('localStorage', { getItem: () => null, setItem: () => { throw new Error('full'); } });
    expect(() => saveRoutineLevel('core', 1, '2026-12-18T10:00:00.000Z')).not.toThrow();
  });
});
