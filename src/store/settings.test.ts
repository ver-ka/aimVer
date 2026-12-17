import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SUPPORTER_SOUNDS } from '../audio/library';
import { DEFAULT_DISPLAY, DEFAULT_SETTINGS, START_MODES, activeMouse, effectiveSound, effectiveSounds, hasStoredSettings, loadSettings, saveSettings } from './settings';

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
    expect(DEFAULT_SETTINGS.sound).toEqual({
      volume: 0.6,
      muted: false,
      hit: 'thock',
      kill: 'off',
      miss: 'off',
      track: 'off',
      pitchClimb: false,
      levels: { hit: 1, kill: 1, miss: 1, track: 1 },
    });
    expect(DEFAULT_SETTINGS.durationMs).toBe(30000);
    expect(DEFAULT_SETTINGS.start).toBe('first shot');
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
    expect(s.sound).toEqual({ ...DEFAULT_SETTINGS.sound, muted: true });
  });

  it('loads stored settings from before the hit sound with the thock default', () => {
    store.set(KEY, '{"cm360":40,"sound":{"volume":0.3,"muted":true}}');
    const s = loadSettings();
    expect(s.cm360).toBe(40);
    expect(s.sound).toEqual({ ...DEFAULT_SETTINGS.sound, volume: 0.3, muted: true });
  });

  it('keeps every valid hit sound and repairs invalid ones to thock', () => {
    for (const hit of ['thock', 'tone', 'click', 'off']) {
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

  it('an old stored sound { volume, muted, hit: tone } parses with the new fields at their defaults', () => {
    store.set(KEY, '{"sound":{"volume":0.4,"muted":false,"hit":"tone"}}');
    expect(loadSettings().sound).toEqual({ ...DEFAULT_SETTINGS.sound, volume: 0.4, hit: 'tone' });
  });

  it('a local id such as vice is kept in every slot', () => {
    store.set(KEY, JSON.stringify({ sound: { hit: 'vice', kill: 'vice', miss: 'ricochet', track: 'kick' } }));
    const s = loadSettings().sound;
    expect([s.hit, s.kill, s.miss, s.track]).toEqual(['vice', 'vice', 'ricochet', 'kick']);
  });

  it('a supporter sound is kept in every slot, whoever reads it (the gate is effectiveSound, not the store)', () => {
    store.set(KEY, JSON.stringify({ sound: { hit: 'glass', kill: 'arcade', miss: 'soft', track: 'glass' } }));
    const s = loadSettings().sound;
    expect([s.hit, s.kill, s.miss, s.track]).toEqual(['glass', 'arcade', 'soft', 'glass']);
    store.set(KEY, JSON.stringify({ sound: { volume: 0.5, muted: false, hit: 'glass' } })); // the supporter branch's older shape
    expect(loadSettings().sound).toEqual({ ...DEFAULT_SETTINGS.sound, volume: 0.5, hit: 'glass' });
  });

  it('effectiveSound: a supporter sound plays only for a supporter, else the slot default; the rest for anyone', () => {
    for (const id of SUPPORTER_SOUNDS) {
      expect(effectiveSound('hit', id, false)).toBe('thock');
      for (const slot of ['kill', 'miss', 'track'] as const) expect(effectiveSound(slot, id, false)).toBe('off');
      for (const slot of ['hit', 'kill', 'miss', 'track'] as const) expect(effectiveSound(slot, id, true)).toBe(id);
    }
    for (const id of ['thock', 'tone', 'click', 'snap', 'blop', 'punch', 'chime', 'boom', 'zip', 'osu-tick', 'vice', 'off'] as const) {
      for (const slot of ['hit', 'kill', 'miss', 'track'] as const) {
        expect(effectiveSound(slot, id, false)).toBe(id);
        expect(effectiveSound(slot, id, true)).toBe(id);
      }
    }
  });

  it('effectiveSounds gates a supporter sound in a non-hit slot for a non-supporter and leaves the stored settings alone', () => {
    const stored = { ...DEFAULT_SETTINGS.sound, hit: 'click' as const, kill: 'glass' as const, miss: 'soft' as const, track: 'arcade' as const, levels: { hit: 1, kill: 0.5, miss: 0.4, track: 0.3 } };
    const before = JSON.stringify(stored);
    const out = effectiveSounds(stored, false);
    expect(out).toEqual({ ...stored, kill: 'off', miss: 'off', track: 'off' });
    expect(out.levels).not.toBe(stored.levels);
    expect(JSON.stringify(stored)).toBe(before);
    expect(effectiveSounds(stored, true)).toEqual(stored);
    expect(saveSettings({ ...DEFAULT_SETTINGS, sound: stored })).toBe(true);
    effectiveSounds(loadSettings().sound, false);
    expect(loadSettings().sound).toEqual(stored);
  });

  it('a stored new sound id is kept for every slot', () => {
    for (const id of ['snap', 'blop', 'punch', 'chime', 'boom', 'zip']) {
      store.set(KEY, JSON.stringify({ sound: { hit: id, kill: id, miss: id, track: id } }));
      const s = loadSettings().sound;
      expect([s.hit, s.kill, s.miss, s.track]).toEqual([id, id, id, id]);
    }
  });

  it('an unknown id falls back to the slot default (hit thock, others off)', () => {
    store.set(KEY, JSON.stringify({ sound: { hit: 'nope', kill: 'nope', miss: 3, track: 'constructor' } }));
    const s = loadSettings().sound;
    expect([s.hit, s.kill, s.miss, s.track]).toEqual(['thock', 'off', 'off', 'off']);
  });

  it('a level outside 0..1 falls back to 1', () => {
    store.set(KEY, JSON.stringify({ sound: { levels: { hit: 0.5, kill: 2, miss: -1, track: 'x' } } }));
    expect(loadSettings().sound.levels).toEqual({ hit: 0.5, kill: 1, miss: 1, track: 1 });
    store.set(KEY, JSON.stringify({ sound: { levels: 'loud' } }));
    expect(loadSettings().sound.levels).toEqual({ hit: 1, kill: 1, miss: 1, track: 1 });
  });

  it('round-trips the hit sound', () => {
    expect(saveSettings({ ...DEFAULT_SETTINGS, sound: { ...DEFAULT_SETTINGS.sound, hit: 'off' } })).toBe(true);
    expect(loadSettings().sound.hit).toBe('off');
  });

  it('loads stored settings from before the start setting with first shot', () => {
    store.set(KEY, '{"cm360":40,"durationMs":60000}');
    const s = loadSettings();
    expect(s.cm360).toBe(40);
    expect(s.durationMs).toBe(60000);
    expect(s.start).toBe('first shot');
  });

  it('keeps every valid start and repairs invalid ones to first shot', () => {
    expect(START_MODES).toEqual(['first shot', 'countdown']);
    for (const start of START_MODES) {
      store.set(KEY, JSON.stringify({ cm360: 40, start }));
      expect(loadSettings().start).toBe(start);
    }
    for (const bad of ['Countdown', 'first-shot', '', 3, null, true, {}, ['countdown'], 'toString', 'constructor']) {
      store.set(KEY, JSON.stringify({ cm360: 40, start: bad }));
      const s = loadSettings();
      expect(s.start).toBe('first shot');
      expect(s.cm360).toBe(40);
    }
  });

  it('round-trips the start', () => {
    expect(saveSettings({ ...DEFAULT_SETTINGS, start: 'countdown' })).toBe(true);
    expect(loadSettings().start).toBe('countdown');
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

  it('hasStoredSettings is false with no key, true after a save, false without storage', () => {
    expect(hasStoredSettings()).toBe(false);
    saveSettings(DEFAULT_SETTINGS);
    expect(hasStoredSettings()).toBe(true);
    vi.stubGlobal('localStorage', undefined);
    expect(hasStoredSettings()).toBe(false);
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

  describe('display', () => {
    const load = (display: unknown) => {
      store.set(KEY, JSON.stringify({ display }));
      return loadSettings().display;
    };

    it('loads settings without display as defaults', () => {
      store.set(KEY, JSON.stringify({ cm360: 30 }));
      expect(loadSettings().display).toEqual(DEFAULT_DISPLAY);
    });

    it('repairs invalid hex', () => {
      for (const bad of ['#FFF', 'red', '#12345g', '', 5]) {
        expect(load({ target: { colour: bad } }).target.colour).toBe('#e06c75');
      }
      expect(load({ target: { colour: '#ABCDEF' } }).target.colour).toBe('#abcdef');
      expect(load({ map: { walls: 'nope' } }).map.walls).toBeNull();
      expect(load({ map: { floor: '#ABCDEF' } }).map.floor).toBe('#abcdef');
    });

    it('repairs enums and width', () => {
      expect(load({ colourBlind: 'x' }).colourBlind).toBe('none');
      expect(load({ colourBlind: 'tritanopia' }).colourBlind).toBe('tritanopia');
      expect(load({ map: { theme: '__proto__' } }).map.theme).toBe('aimver');
      expect(load({ map: { theme: 'white room' } }).map.theme).toBe('white room');
      expect(load({ target: { shading: 'x' } }).target.shading).toBe('lit');
      for (const w of [0, 5, 2.5, NaN]) expect(load({ target: { outline: { width: w } } }).target.outline.width).toBe(2);
      expect(load({ target: { outline: { width: 4 } } }).target.outline.width).toBe(4);
      expect(load({ target: { outline: { width: 1 } } }).target.outline.width).toBe(1);
    });

    it('miss marks default on: missing or not a boolean reads as on, off is kept', () => {
      expect(DEFAULT_DISPLAY.target.missMarks).toBe(true);
      expect(load({ target: { hitEffect: false } }).target.missMarks).toBe(true);
      expect(load({ target: { missMarks: 'no' } }).target.missMarks).toBe(true);
      expect(load({ target: { missMarks: false } }).target.missMarks).toBe(false);
    });

    it('round-trips display through save and load', () => {
      const display = {
        colourBlind: 'deuteranopia' as const,
        target: { colour: '#112233', shading: 'flat' as const, outline: { on: true, colour: '#445566', width: 3 }, hitEffect: false, missMarks: false },
        map: { theme: 'grey' as const, walls: '#010203', floor: null, grid: '#040506', accent: null, gridOn: false, scenery: false },
      };
      saveSettings({ ...DEFAULT_SETTINGS, display });
      expect(loadSettings().display).toEqual(display);
    });

    it('a performance key in a stored display drops out, and the other display keys are kept (performance is per device)', () => {
      // guard: the performance settings live in their own key (performance.ts), never in the synced settings
      const display = { ...structuredClone(DEFAULT_DISPLAY), map: { ...DEFAULT_DISPLAY.map, theme: 'grey' as const } };
      const shown = load({ ...display, performance: { renderScale: 50, antialias: false, fpsCounter: true } });
      expect(shown).toEqual(display);
      expect(Object.keys(shown)).toEqual(['colourBlind', 'target', 'map']);
    });
  });
});

function makeFresh() {
  return JSON.parse(JSON.stringify(DEFAULT_SETTINGS)) as typeof DEFAULT_SETTINGS;
}

describe('sound.pitchClimb', () => {
  let store: Map<string, string>;
  beforeEach(() => {
    store = stubStorage();
  });
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('defaults to false', () => {
    expect(DEFAULT_SETTINGS.sound.pitchClimb).toBe(false);
  });

  it('a stored sound without it, or with a non-boolean, loads false; a boolean is kept', () => {
    for (const sound of [{ volume: 0.5, muted: false }, { pitchClimb: 1 }, { pitchClimb: 'true' }, { pitchClimb: null }]) {
      store.set(KEY, JSON.stringify({ sound }));
      expect(loadSettings().sound.pitchClimb).toBe(false);
    }
    store.set(KEY, JSON.stringify({ sound: { pitchClimb: true } }));
    expect(loadSettings().sound.pitchClimb).toBe(true);
  });
});
