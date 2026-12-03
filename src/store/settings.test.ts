import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_SETTINGS, HIT_SOUNDS, activeMouse, loadSettings, saveSettings } from './settings';

const KEY = 'aimver.settings.v1';

function stubStorage(): Map<string, string> {
  const m = new Map<string, string>();
  vi.stubGlobal('localStorage', {
    getItem: (k: string) => m.get(k) ?? null,
    setItem: (k: string, v: string) => void m.set(k, v),
    removeItem: (k: string) => void m.delete(k),
  });
  return m;
}

describe('settings', () => {
  let store: Map<string, string>;
  beforeEach(() => {
    store = stubStorage();
  });
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('returns defaults when nothing is stored', () => {
    expect(loadSettings()).toEqual(DEFAULT_SETTINGS);
  });

  it('has the specified defaults', () => {
    expect(DEFAULT_SETTINGS.gameId).toBeNull();
    expect(DEFAULT_SETTINGS.cm360).toBe(34);
    expect(DEFAULT_SETTINGS.fov).toBe(103);
    expect(DEFAULT_SETTINGS.mice).toHaveLength(1);
    expect(DEFAULT_SETTINGS.mice[0]).toMatchObject({ name: 'mouse', dpi: 800 });
    expect(DEFAULT_SETTINGS.crosshair.color).toBe('#98c379');
    expect(DEFAULT_SETTINGS.sound).toEqual({ volume: 0.6, muted: false, hit: 'thock' });
    expect(DEFAULT_SETTINGS.durationMs).toBe(30000);
  });

  it('round-trips', () => {
    const s = {
      ...DEFAULT_SETTINGS,
      gameId: 'valorant',
      cm360: 22.5,
      durationMs: 60000 as const,
      mice: [{ id: 'a', name: 'g pro', dpi: 1600 }, { id: 'b', name: 'zowie', dpi: 400 }],
      activeMouseId: 'b',
    };
    expect(saveSettings(s)).toBe(true);
    expect(loadSettings()).toEqual(s);
  });

  it('returns defaults for corrupt json', () => {
    store.set(KEY, '{not json');
    expect(loadSettings()).toEqual(DEFAULT_SETTINGS);
  });

  it('falls back field by field on wrong types', () => {
    store.set(KEY, '{"cm360":"abc","mice":[]}');
    const s = loadSettings();
    expect(s.cm360).toBe(DEFAULT_SETTINGS.cm360);
    expect(s.mice.length).toBeGreaterThan(0);
    expect(activeMouse(s)).toBeDefined();
  });

  it('keeps valid fields next to invalid ones', () => {
    store.set(KEY, '{"cm360":50,"fov":"x","durationMs":123,"sound":{"volume":2,"muted":true}}');
    const s = loadSettings();
    expect(s.cm360).toBe(50);
    expect(s.fov).toBe(103);
    expect(s.durationMs).toBe(30000);
    expect(s.sound).toEqual({ volume: DEFAULT_SETTINGS.sound.volume, muted: true, hit: 'thock' });
  });

  it('loads stored settings from before the hit sound with the thock default', () => {
    store.set(KEY, '{"cm360":40,"sound":{"volume":0.3,"muted":true}}');
    const s = loadSettings();
    expect(s.cm360).toBe(40);
    expect(s.sound).toEqual({ volume: 0.3, muted: true, hit: 'thock' });
  });

  it('keeps every valid hit sound and repairs invalid ones to thock', () => {
    for (const hit of HIT_SOUNDS) {
      store.set(KEY, JSON.stringify({ sound: { volume: 0.5, muted: false, hit } }));
      expect(loadSettings().sound.hit).toBe(hit);
    }
    for (const bad of ['loud', '', 'THOCK', 3, null, true, {}, ['tone'], 'toString', 'constructor']) {
      store.set(KEY, JSON.stringify({ sound: { volume: 0.5, muted: false, hit: bad } }));
      const s = loadSettings();
      expect(s.sound.hit).toBe('thock');
      expect(s.sound.volume).toBe(0.5);
    }
    store.set(KEY, '{"sound":"tone"}');
    expect(loadSettings().sound).toEqual(DEFAULT_SETTINGS.sound);
  });

  it('round-trips the hit sound', () => {
    expect(saveSettings({ ...DEFAULT_SETTINGS, sound: { ...DEFAULT_SETTINGS.sound, hit: 'off' } })).toBe(true);
    expect(loadSettings().sound.hit).toBe('off');
  });

  it('falls back to the first mouse when active id is missing', () => {
    const s = { ...DEFAULT_SETTINGS, activeMouseId: 'gone' };
    expect(activeMouse(s)).toEqual(s.mice[0]);
    store.set(KEY, JSON.stringify(s));
    expect(loadSettings().activeMouseId).toBe(s.mice[0].id);
  });

  it('saveSettings returns false when setItem throws', () => {
    vi.stubGlobal('localStorage', {
      getItem: () => null,
      setItem: () => {
        throw new Error('quota');
      },
    });
    expect(saveSettings(DEFAULT_SETTINGS)).toBe(false);
  });

  it('works without localStorage', () => {
    vi.stubGlobal('localStorage', undefined);
    expect(loadSettings()).toEqual(DEFAULT_SETTINGS);
    expect(saveSettings(DEFAULT_SETTINGS)).toBe(false);
  });

  it('returns independent copies of the defaults', () => {
    const a = loadSettings();
    a.mice.push({ id: 'x', name: 'x', dpi: 1 });
    a.mice[0].dpi = 1;
    a.crosshair.inner.length = 99;
    a.crosshair.outline.on = false;
    a.sound.volume = 0;
    activeMouse(a).name = 'changed';
    const b = loadSettings();
    expect(b).toEqual(makeFresh());
    expect(DEFAULT_SETTINGS.mice).toHaveLength(1);
    expect(DEFAULT_SETTINGS.mice[0].dpi).toBe(800);
    expect(DEFAULT_SETTINGS.crosshair.inner.length).toBe(5);
    expect(b.mice).not.toBe(DEFAULT_SETTINGS.mice);
  });

  it('copies defaults for corrupt json and bad mice too', () => {
    store.set(KEY, '{not json');
    loadSettings().mice[0].dpi = 1;
    store.set(KEY, '{"mice":5}');
    loadSettings().mice[0].dpi = 2;
    expect(DEFAULT_SETTINGS.mice[0].dpi).toBe(800);
  });

  it('rejects non-positive cm360, fov and dpi', () => {
    store.set(KEY, '{"cm360":0,"fov":-5}');
    let s = loadSettings();
    expect(s.cm360).toBe(34);
    expect(s.fov).toBe(103);
    store.set(KEY, '{"cm360":-1,"fov":0}');
    s = loadSettings();
    expect(s.cm360).toBe(34);
    expect(s.fov).toBe(103);
    store.set(KEY, '{"mice":[{"id":"a","name":"a","dpi":0},{"id":"b","name":"b","dpi":1600}]}');
    expect(loadSettings().mice).toEqual([{ id: 'b', name: 'b', dpi: 1600 }]);
    store.set(KEY, '{"mice":[{"id":"a","name":"a","dpi":-3}]}');
    expect(loadSettings().mice).toEqual(DEFAULT_SETTINGS.mice);
  });

  it('rejects negative crosshair sizes but allows zero', () => {
    store.set(
      KEY,
      JSON.stringify({
        crosshair: {
          outline: { thickness: -1 },
          dot: { size: -2 },
          inner: { length: -3, thickness: -4, offset: 0 },
        },
      }),
    );
    const c = loadSettings().crosshair;
    expect(c.outline.thickness).toBe(1);
    expect(c.dot.size).toBe(2);
    expect(c.inner.length).toBe(5);
    expect(c.inner.thickness).toBe(2);
    expect(c.inner.offset).toBe(0);
  });
});

function makeFresh() {
  return JSON.parse(JSON.stringify(DEFAULT_SETTINGS)) as typeof DEFAULT_SETTINGS;
}
