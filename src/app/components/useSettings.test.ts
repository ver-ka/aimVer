import { afterEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_SETTINGS, SETTINGS_KEY, type Settings } from '../../store';
import type { LocalChange } from '../../sync/hooks';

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

/** A fresh copy of the hook module (its shared copy is module state), with the local changes it emits. */
async function fresh() {
  vi.resetModules();
  const hooks = await import('../../sync/hooks');
  const seen: LocalChange[] = [];
  hooks.onLocal((c) => seen.push(c));
  return { ...(await import('./useSettings')), seen };
}

describe('settings writes (preflight S10)', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('updateSettings saves and tells the sync engine', async () => {
    const store = stubStorage();
    const { getSettings, updateSettings, seen } = await fresh();
    updateSettings((s) => ({ ...s, cm360: 40 }));
    expect(getSettings().cm360).toBe(40);
    expect(JSON.parse(store.get(SETTINGS_KEY)!).cm360).toBe(40);
    expect(seen).toEqual([{ kind: 'settings' }]);
  });

  it('replaceSettings saves and replaces the shared copy through the store repair, and never tells the sync engine', async () => {
    const store = stubStorage();
    const { getSettings, replaceSettings, seen } = await fresh();
    expect(getSettings().cm360).toBe(DEFAULT_SETTINGS.cm360);
    const pulled = { ...DEFAULT_SETTINGS, cm360: 25, fov: -1, durationMs: 7 } as unknown as Settings;
    expect(replaceSettings(pulled)).toBe(true);
    expect(getSettings()).toEqual({ ...DEFAULT_SETTINGS, cm360: 25 });
    expect(JSON.parse(store.get(SETTINGS_KEY)!).cm360).toBe(25);
    expect(seen).toEqual([]);
  });

  it('a refused write skips the pulled settings: nothing changes', async () => {
    let refuse = false;
    stubStorage(() => refuse);
    const { getSettings, replaceSettings, updateSettings, seen } = await fresh();
    updateSettings((s) => ({ ...s, cm360: 40 }));
    seen.length = 0;
    refuse = true;
    expect(replaceSettings({ ...DEFAULT_SETTINGS, cm360: 25 })).toBe(false);
    expect(getSettings().cm360).toBe(40);
    expect(seen).toEqual([]);
  });

  it('a refused update is kept for the session but not sent', async () => {
    stubStorage(() => true);
    const { getSettings, updateSettings, seen } = await fresh();
    updateSettings((s) => ({ ...s, cm360: 41 }));
    expect(getSettings().cm360).toBe(41);
    expect(seen).toEqual([]);
  });
});
