import { afterEach, describe, expect, it, vi } from 'vitest';
import { BUILTIN_PRESETS, MAX_PRESETS, type Preset } from '../../../preset';
import { PRESETS_KEY } from '../../../store';
import type { LocalChange } from '../../../sync/hooks';

function stubStorage(refuse = () => false): Map<string, string> {
  const m = new Map<string, string>();
  vi.stubGlobal('localStorage', {
    getItem: (k: string) => m.get(k) ?? null,
    setItem: (k: string, v: string) => {
      if (refuse()) throw new Error('quota');
      m.set(k, v);
    },
    removeItem: (k: string) => void m.delete(k),
  });
  return m;
}

async function fresh() {
  vi.resetModules();
  const hooks = await import('../../../sync/hooks');
  const seen: LocalChange[] = [];
  hooks.onLocal((c) => seen.push(c));
  return { ...(await import('./usePresets')), seen };
}

const at = new Date(Date.UTC(2026, 11, 1)).toISOString();
const preset = (id: string): Preset => ({ id, name: id, steps: [BUILTIN_PRESETS[0].steps[0]], createdAt: at, updatedAt: at });
const stored = (m: Map<string, string>): string[] => (JSON.parse(m.get(PRESETS_KEY) ?? '[]') as Preset[]).map((p) => p.id);

describe('preset writes (preflight S10)', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('updatePresets saves and tells the sync engine', async () => {
    const store = stubStorage();
    const { updatePresets, seen } = await fresh();
    expect(updatePresets((list) => [...list, preset('a')])).toBe(true);
    expect(stored(store)).toEqual(['a']);
    expect(seen).toEqual([{ kind: 'presets' }]);
  });

  it('an update that changes nothing is not sent', async () => {
    stubStorage();
    const { updatePresets, seen } = await fresh();
    expect(updatePresets((list) => list as Preset[])).toBe(false);
    expect(seen).toEqual([]);
  });

  it('replacePresets saves the list and never tells the sync engine', async () => {
    const store = stubStorage();
    const { replacePresets, updatePresets, seen } = await fresh();
    updatePresets(() => [preset('a')]);
    seen.length = 0;
    expect(replacePresets([preset('b'), preset('c')])).toBe(true);
    expect(stored(store)).toEqual(['b', 'c']);
    expect(seen).toEqual([]);
    // The shared copy is the new list: the next update starts from it.
    updatePresets((list) => [...list, preset('d')]);
    expect(stored(store)).toEqual(['b', 'c', 'd']);
  });

  it('a list over the cap or a refused write changes nothing', async () => {
    let refuse = false;
    const store = stubStorage(() => refuse);
    const { replacePresets, updatePresets } = await fresh();
    updatePresets(() => [preset('a')]);
    expect(replacePresets(Array.from({ length: MAX_PRESETS + 1 }, (_, i) => preset(`p${i}`)))).toBe(false);
    refuse = true;
    expect(replacePresets([preset('b')])).toBe(false);
    refuse = false;
    updatePresets((list) => list.slice());
    expect(stored(store)).toEqual(['a']);
  });
});
