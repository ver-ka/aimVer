import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { BUILTIN_PRESETS, MAX_PRESETS, defaultStep, type Preset } from '../preset';
import { allPresets, findPreset, loadPresets, savePresets } from './presets';

const KEY = 'aimver.presets.v1';

function stubStorage(): Map<string, string> {
  const m = new Map<string, string>();
  vi.stubGlobal('localStorage', {
    getItem: (k: string) => m.get(k) ?? null,
    setItem: (k: string, v: string) => void m.set(k, v),
    removeItem: (k: string) => void m.delete(k),
  });
  return m;
}

function preset(id: string, updatedAt = '2026-12-01T00:00:00.000Z'): Preset {
  return { id, name: `p ${id}`, steps: [defaultStep('gridshot')], createdAt: '2026-11-01T00:00:00.000Z', updatedAt };
}

describe('presets', () => {
  let store: Map<string, string>;
  beforeEach(() => {
    store = stubStorage();
  });
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('is empty when nothing is stored', () => {
    expect(loadPresets()).toEqual([]);
  });

  it('round-trips', () => {
    const list = [preset('a'), preset('b')];
    expect(savePresets(list)).toBe(true);
    expect(loadPresets()).toEqual(list);
  });

  it('drops corrupt JSON and non-arrays', () => {
    store.set(KEY, '{not json');
    expect(loadPresets()).toEqual([]);
    store.set(KEY, '{"id":"a"}');
    expect(loadPresets()).toEqual([]);
  });

  it('drops entries that cannot be repaired, and entries without a string id', () => {
    store.set(KEY, JSON.stringify([preset('ok'), { id: 'bad', steps: [] }, null, 7, { steps: preset('x').steps }, { id: 5, steps: preset('x').steps }]));
    expect(loadPresets().map((p) => p.id)).toEqual(['ok']);
  });

  it('repairs a stored preset to the bounds', () => {
    store.set(KEY, JSON.stringify([{ id: 'a', name: '', steps: [{ drill: 'gridshot', durationMs: 1 }] }]));
    const [p] = loadPresets();
    expect(p.id).toBe('a');
    expect(p.name.length).toBeGreaterThan(0);
    expect(p.steps[0].durationMs).toBeGreaterThanOrEqual(5000);
  });

  it('drops a stored preset with a built-in id and a repeated id', () => {
    store.set(KEY, JSON.stringify([preset(BUILTIN_PRESETS[0].id), preset('a'), preset('a')]));
    expect(loadPresets().map((p) => p.id)).toEqual(['a']);
  });

  it('keeps the caller order and does not sort by date', () => {
    const list = [preset('a', '2026-01-01T00:00:00.000Z'), preset('b', '2026-06-01T00:00:00.000Z')];
    expect(savePresets(list)).toBe(true);
    expect(loadPresets().map((p) => p.id)).toEqual(['a', 'b']);
  });

  it('saves exactly MAX_PRESETS and refuses the 51st, even one dated in the past', () => {
    const list = Array.from({ length: MAX_PRESETS }, (_, i) => preset(`p${i}`, new Date(1_700_000_000_000 + i * 1000).toISOString()));
    expect(savePresets(list)).toBe(true);
    const before = store.get(KEY);
    expect(savePresets([...list, preset('old', '2000-01-01T00:00:00.000Z')])).toBe(false);
    expect(store.get(KEY)).toBe(before);
    expect(loadPresets()).toHaveLength(MAX_PRESETS);
  });

  it('removes built-in and repeated ids before counting', () => {
    const list = Array.from({ length: MAX_PRESETS }, (_, i) => preset(`p${i}`));
    expect(savePresets([...list, preset('p0'), preset(BUILTIN_PRESETS[0].id)])).toBe(true);
    expect(loadPresets().map((p) => p.id)).toEqual(list.map((p) => p.id));
  });

  it('caps an oversized stored list on load', () => {
    const list = Array.from({ length: MAX_PRESETS + 3 }, (_, i) => preset(`p${i}`));
    store.set(KEY, JSON.stringify(list));
    expect(loadPresets()).toHaveLength(MAX_PRESETS);
  });

  it('returns false when setItem throws', () => {
    vi.stubGlobal('localStorage', {
      getItem: () => null,
      setItem: () => {
        throw new Error('full');
      },
    });
    expect(savePresets([preset('a')])).toBe(false);
  });

  it('degrades without localStorage', () => {
    vi.stubGlobal('localStorage', undefined);
    expect(loadPresets()).toEqual([]);
    expect(savePresets([preset('a')])).toBe(false);
    expect(allPresets()).toEqual([...BUILTIN_PRESETS]);
    expect(findPreset(BUILTIN_PRESETS[1].id)).toEqual(BUILTIN_PRESETS[1]);
  });

  it('lists built-ins first and finds by id', () => {
    savePresets([preset('mine')]);
    expect(allPresets().map((p) => p.id)).toEqual([...BUILTIN_PRESETS.map((p) => p.id), 'mine']);
    expect(findPreset('mine')?.name).toBe('p mine');
    expect(findPreset('nope')).toBeNull();
  });
});
