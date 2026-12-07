import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_SETTINGS, SETTINGS_KEY, loadSettings } from './settings';

const KEY = 'aimver.performance.v1';

/**
 * Stubs the browser for performance.ts: a storage (refusing writes while `refuse.on`), and a window whose
 * `storage` listener `storage(key)` calls, as another tab's write does.
 */
function stub() {
  const items = new Map<string, string>();
  const refuse = { on: false };
  const on = new Map<string, (e: unknown) => void>();
  vi.stubGlobal('localStorage', {
    getItem: (k: string) => items.get(k) ?? null,
    setItem: (k: string, v: string) => {
      if (refuse.on) throw new Error('refused');
      items.set(k, v);
    },
    removeItem: (k: string) => {
      if (refuse.on) throw new Error('refused');
      items.delete(k);
    },
  });
  vi.stubGlobal('window', {
    addEventListener: (type: string, f: (e: unknown) => void) => on.set(type, f),
    removeEventListener: (type: string) => on.delete(type),
  });
  return { items, refuse, listening: () => on.has('storage'), storage: (key: string | null) => on.get('storage')?.({ key }) };
}

/** performance.ts afresh: a held write and the listeners are module state. */
async function fresh() {
  vi.resetModules();
  return import('./performance');
}

describe('performance settings', () => {
  let t: ReturnType<typeof stub>;
  beforeEach(() => {
    t = stub();
  });
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('the default performance settings are 100%, anti-aliasing on, counter off, low latency off', async () => {
    const p = await fresh();
    expect(p.PERFORMANCE_KEY).toBe(KEY);
    expect(p.RENDER_SCALES).toEqual([1, 0.75, 0.5]);
    expect(p.DEFAULT_PERFORMANCE).toEqual({ renderScale: 1, antialias: true, fpsCounter: false, lowLatency: false });
    expect(p.loadPerformance()).toEqual(p.DEFAULT_PERFORMANCE);
  });

  it('performance: a doc without it, with wrong types, or with an unknown scale loads the defaults for what is wrong', async () => {
    const p = await fresh();
    const load = (v: unknown) => {
      t.items.set(KEY, typeof v === 'string' ? v : JSON.stringify(v));
      return p.loadPerformance();
    };
    // nothing stored, or nothing usable
    t.items.delete(KEY);
    expect(p.loadPerformance()).toEqual(p.DEFAULT_PERFORMANCE);
    for (const bad of ['{not json', 'null', '3', '"fast"', '[0.5,false]']) expect(load(bad), bad).toEqual(p.DEFAULT_PERFORMANCE);
    // an unknown scale (a percentage, a scale no build offers) is 100%; the rest is kept
    for (const scale of [60, 100, 50, 0.6, 2, 0, -1, '0.5', null, true]) {
      expect(load({ renderScale: scale, antialias: false, fpsCounter: true }), String(scale)).toEqual({ renderScale: 1, antialias: false, fpsCounter: true, lowLatency: false });
    }
    // a non-boolean takes its default
    expect(load({ renderScale: 0.5, antialias: 'yes', fpsCounter: true })).toEqual({ renderScale: 0.5, antialias: true, fpsCounter: true, lowLatency: false });
    expect(load({ renderScale: 0.75, antialias: false, fpsCounter: 1 })).toEqual({ renderScale: 0.75, antialias: false, fpsCounter: false, lowLatency: false });
    // a missing key takes its default; an unknown key drops out
    expect(load({ antialias: false })).toEqual({ renderScale: 1, antialias: false, fpsCounter: false, lowLatency: false });
    expect(load({ renderScale: 0.5, antialias: true, fpsCounter: false, lowLatency: true, extra: 1 })).toEqual({ renderScale: 0.5, antialias: true, fpsCounter: false, lowLatency: true });
    // the synced settings are another key, read as before
    t.items.set(SETTINGS_KEY, JSON.stringify({ ...DEFAULT_SETTINGS, cm360: 40 }));
    expect(loadSettings()).toEqual({ ...DEFAULT_SETTINGS, cm360: 40 });
  });

  it('every offered scale and both values of each switch are kept', async () => {
    const p = await fresh();
    for (const renderScale of p.RENDER_SCALES) {
      for (const antialias of [true, false]) {
        for (const fpsCounter of [true, false]) {
          for (const lowLatency of [true, false]) {
            expect(p.savePerformance({ renderScale, antialias, fpsCounter, lowLatency })).toBe(true);
            expect(p.loadPerformance()).toEqual({ renderScale, antialias, fpsCounter, lowLatency });
          }
        }
      }
    }
  });

  it('lowLatency defaults to false and repairs a non-boolean', async () => {
    const p = await fresh();
    expect(p.DEFAULT_PERFORMANCE.lowLatency).toBe(false);
    const load = (v: unknown) => {
      t.items.set(KEY, JSON.stringify(v));
      return p.loadPerformance().lowLatency;
    };
    expect(load({ renderScale: 0.5, antialias: false, fpsCounter: true })).toBe(false);
    for (const bad of ['yes', 1, 0, null, [], {}]) expect(load({ lowLatency: bad }), JSON.stringify(bad)).toBe(false);
    expect(load({ lowLatency: true })).toBe(true);
    // a bad value costs only itself
    expect(load({ renderScale: 0.5, lowLatency: 'on' })).toBe(false);
    expect(p.loadPerformance().renderScale).toBe(0.5);
    p.setPerformance({ lowLatency: true });
    expect(JSON.parse(t.items.get(KEY)!).lowLatency).toBe(true);
    p.resetPerformance();
    expect(p.loadPerformance().lowLatency).toBe(false);
  });

  it('setPerformance sets one key, and the rest stay', async () => {
    const p = await fresh();
    p.setPerformance({ renderScale: 0.75 });
    expect(JSON.parse(t.items.get(KEY)!)).toEqual({ renderScale: 0.75, antialias: true, fpsCounter: false, lowLatency: false });
    p.setPerformance({ antialias: false });
    expect(p.loadPerformance()).toEqual({ renderScale: 0.75, antialias: false, fpsCounter: false, lowLatency: false });
    p.setPerformance({ fpsCounter: true });
    expect(p.loadPerformance()).toEqual({ renderScale: 0.75, antialias: false, fpsCounter: true, lowLatency: false });
  });

  it('resetPerformance brings every performance setting back to its default', async () => {
    const p = await fresh();
    p.savePerformance({ renderScale: 0.5, antialias: false, fpsCounter: true, lowLatency: true });
    p.resetPerformance();
    expect(p.loadPerformance()).toEqual(p.DEFAULT_PERFORMANCE);
  });

  it('loadPerformance reads storage at each call, and answers the same object while the stored value is unchanged', async () => {
    const p = await fresh();
    const first = p.loadPerformance();
    expect(p.loadPerformance()).toBe(first);
    // another tab's write, with no subscriber here (a play page): the next read sees it
    t.items.set(KEY, JSON.stringify({ renderScale: 0.5, antialias: true, fpsCounter: false }));
    const second = p.loadPerformance();
    expect(second.renderScale).toBe(0.5);
    expect(p.loadPerformance()).toBe(second);
  });

  it('subscribers hear this page\'s changes and another tab\'s write of the key, and nothing else', async () => {
    const p = await fresh();
    const seen = vi.fn();
    const off = p.subscribePerformance(seen);
    expect(t.listening()).toBe(true);
    p.setPerformance({ renderScale: 0.5 });
    expect(seen).toHaveBeenCalledTimes(1);
    t.items.set(KEY, JSON.stringify({ renderScale: 0.75, antialias: true, fpsCounter: false }));
    t.storage(KEY);
    expect(seen).toHaveBeenCalledTimes(2);
    expect(p.loadPerformance().renderScale).toBe(0.75);
    t.storage(null); // storage cleared
    expect(seen).toHaveBeenCalledTimes(3);
    t.storage(SETTINGS_KEY);
    t.storage('aimver.mode');
    expect(seen).toHaveBeenCalledTimes(3);
    off();
    expect(t.listening()).toBe(false);
  });

  it('a write storage refuses is held for this page until another tab writes the key', async () => {
    const p = await fresh();
    const seen = vi.fn();
    const off = p.subscribePerformance(seen);
    t.refuse.on = true;
    expect(p.setPerformance({ antialias: false })).toBe(false);
    expect(seen).toHaveBeenCalledTimes(1);
    expect(t.items.has(KEY)).toBe(false);
    expect(p.loadPerformance()).toEqual({ renderScale: 1, antialias: false, fpsCounter: false, lowLatency: false });
    t.storage(KEY);
    expect(p.loadPerformance()).toEqual(p.DEFAULT_PERFORMANCE);
    off();
  });

  it('answers the defaults where storage is unavailable', async () => {
    const p = await fresh();
    vi.stubGlobal('localStorage', {
      getItem: () => {
        throw new Error('denied');
      },
    });
    expect(p.loadPerformance()).toEqual(p.DEFAULT_PERFORMANCE);
  });
});
