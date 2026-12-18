import { afterEach, describe, expect, it, vi } from 'vitest';
import { TWIST_IDS, twistsFor } from '../../daily/twists';
import { verticalFovDeg } from '../../sens/convert';
import { CLUSTERS_CAP_MS, DRILL_IDS, type RunConfig } from '../../sim';
import { labelCaseOk } from '../copy';
import {
  FLASHLIGHT_DEG,
  FLASHLIGHT_EDGE,
  FLASHLIGHT_MIN,
  FLASHLIGHT_STREAK,
  FUNBOX_KEY,
  TWIST_NOTE,
  comboScale,
  flashlightScale,
  funboxConfig,
  funboxHref,
  funboxOf,
  pickLabel,
  twistNote,
  readPick,
  savePick,
} from './funbox';

const base: RunConfig = { drill: 'gridshot', seed: 3, durationMs: 30000, degPerCount: 0.02, params: { radius: 1 } as RunConfig['params'] };

describe('funboxOf', () => {
  it('reads the twist and the length from the query', () => {
    expect(funboxOf('?twist=tiny&len=15', 'gridshot', 30000)).toEqual({ twist: 'tiny', durationMs: 15000 });
    expect(funboxOf('?len=60&twist=mirrored', 'tracking', 30000)).toEqual({ twist: 'mirrored', durationMs: 60000 });
  });

  it('no twist, an unknown one, or one the drill does not take: no funbox', () => {
    expect(funboxOf('', 'gridshot', 30000)).toBeNull();
    expect(funboxOf('?len=15', 'gridshot', 30000)).toBeNull();
    expect(funboxOf('?twist=shrinking', 'tracking', 30000)).toBeNull();
    expect(funboxOf('?twist=Tiny', 'gridshot', 30000)).toBeNull();
    expect(funboxOf('?twist=', 'gridshot', 30000)).toBeNull();
    expect(funboxOf('?twist=constructor', 'gridshot', 30000)).toBeNull();
  });

  it('a length that is not 15, 30 or 60 falls back to the given one', () => {
    expect(funboxOf('?twist=tiny', 'gridshot', 30000)).toEqual({ twist: 'tiny', durationMs: 30000 });
    expect(funboxOf('?twist=tiny&len=45', 'gridshot', 60000)).toEqual({ twist: 'tiny', durationMs: 60000 });
    expect(funboxOf('?twist=tiny&len=15000', 'gridshot', 60000)).toEqual({ twist: 'tiny', durationMs: 60000 });
    expect(funboxOf('?twist=tiny&len=15.0', 'gridshot', 60000)).toEqual({ twist: 'tiny', durationMs: 60000 });
  });

  it('clusters ignores the length: always its cap', () => {
    expect(funboxOf('?twist=tiny&len=15', 'clusters', 30000)).toEqual({ twist: 'tiny', durationMs: CLUSTERS_CAP_MS });
    expect(funboxOf('?twist=flashlight', 'clusters', 60000)).toEqual({ twist: 'flashlight', durationMs: CLUSTERS_CAP_MS });
  });

  it('every drill reads back every twist it takes from its own href', () => {
    for (const d of DRILL_IDS) {
      for (const t of twistsFor(d)) {
        const href = funboxHref(d, t, 15000);
        const search = href.slice(href.indexOf('?'));
        expect(funboxOf(search, d, 60000)).toEqual({ twist: t, durationMs: d === 'clusters' ? CLUSTERS_CAP_MS : 15000 });
      }
    }
  });
});

describe('funboxHref', () => {
  it('the drill, the twist and the length in seconds; clusters without one', () => {
    expect(funboxHref('gridshot', 'tiny', 30000)).toBe('/play/gridshot?twist=tiny&len=30');
    expect(funboxHref('tracking', 'mirrored', 60000)).toBe('/play/tracking?twist=mirrored&len=60');
    expect(funboxHref('clusters', 'flashlight', CLUSTERS_CAP_MS)).toBe('/play/clusters?twist=flashlight');
  });
});

describe('funboxConfig', () => {
  it('tiny adds only a variant, sudden only modifiers, the flashlight neither', () => {
    expect(funboxConfig({ twist: 'tiny', durationMs: 30000 }, base)).toEqual({ ...base, variant: { sizeMul: 0.6 } });
    expect(funboxConfig({ twist: 'sudden', durationMs: 30000 }, base)).toEqual({ ...base, modifiers: { suddenDeath: true } });
    const flash = funboxConfig({ twist: 'flashlight', durationMs: 30000 }, base);
    expect(flash).toEqual(base);
    expect(Object.keys(flash)).not.toContain('variant');
    expect(Object.keys(flash)).not.toContain('modifiers');
  });

  it('leaves the base untouched', () => {
    const copy = structuredClone(base);
    funboxConfig({ twist: 'mirrored', durationMs: 30000 }, base);
    expect(base).toEqual(copy);
  });
});

describe('the flashlight', () => {
  it('a 6 degree lit half-angle, its edge 1.4 times out', () => {
    expect(FLASHLIGHT_DEG).toBe(6);
    expect(FLASHLIGHT_EDGE).toBe(1.4);
  });

  it('flashlightScale: 103 degrees horizontal at 16:9', () => {
    const vfov = verticalFovDeg(103, 'horizontal', 16 / 9);
    expect(vfov).toBeCloseTo(70.53280043291676, 12);
    const k = flashlightScale(vfov);
    expect(Math.abs(k - Math.tan((6 * Math.PI) / 180) / Math.tan((vfov * Math.PI) / 360))).toBeLessThan(1e-12);
    // pinned, so the formula cannot drift unseen
    expect(Math.abs(k - 0.148628771065288)).toBeLessThan(1e-12);
  });

  it('a wider view draws the same angle smaller', () => {
    expect(flashlightScale(90)).toBeLessThan(flashlightScale(60));
    expect(flashlightScale(12)).toBeCloseTo(1, 12);
  });

  it('comboScale: full at no streak, closing in step by step to its floor, never past it', () => {
    expect(comboScale(0)).toBe(1);
    expect(comboScale(1)).toBeLessThan(1);
    expect(comboScale(FLASHLIGHT_STREAK)).toBeCloseTo(FLASHLIGHT_MIN, 12);
    expect(comboScale(FLASHLIGHT_STREAK * 10)).toBeCloseTo(FLASHLIGHT_MIN, 12);
    for (let n = 1; n <= FLASHLIGHT_STREAK; n++) expect(comboScale(n)).toBeLessThan(comboScale(n - 1));
    expect(comboScale(-3)).toBe(1);
    expect(FLASHLIGHT_MIN).toBeGreaterThan(0.3);
    expect(FLASHLIGHT_MIN).toBeLessThan(1);
  });
});

describe('the picker copy', () => {
  it('every twist has a one-line note in lowercase, no ending stop', () => {
    expect(Object.keys(TWIST_NOTE).sort()).toEqual([...TWIST_IDS].sort());
    for (const t of TWIST_IDS) {
      const note = TWIST_NOTE[t];
      expect(note.length, t).toBeLessThanOrEqual(48);
      expect(note, t).not.toMatch(/\.(?!\d)|!|\?|;/);
      expect(labelCaseOk(note), t).toBe(true);
    }
  });

  it('twistNote: tracking never streaks, so its flashlight promises no closing in', () => {
    expect(twistNote('flashlight', 'gridshot')).toBe(TWIST_NOTE.flashlight);
    expect(twistNote('flashlight', 'clusters')).toBe(TWIST_NOTE.flashlight);
    expect(twistNote('flashlight', 'tracking')).toBe('only the crosshair is lit');
    expect(twistNote('flashlight', 'tracking')).not.toMatch(/streak/);
    expect(twistNote('tiny', 'tracking')).toBe(TWIST_NOTE.tiny);
    expect(labelCaseOk(twistNote('flashlight', 'tracking'))).toBe(true);
  });

  it('pickLabel: the twist, the drill and its length', () => {
    expect(pickLabel({ drill: 'gridshot', durationMs: 30000, twist: 'tiny' })).toBe('tiny targets · gridshot 30 s');
    expect(pickLabel({ drill: 'clusters', durationMs: CLUSTERS_CAP_MS, twist: 'flashlight' })).toBe('flashlight · clusters 150 kills');
  });
});

describe('the switching drills in the funbox', () => {
  it("take tracking's twists: tiny, mirrored and the flashlight, never a modifier", () => {
    for (const d of ['switchtrack', 'switchflick'] as const) {
      expect(twistsFor(d)).toEqual(twistsFor('tracking'));
      expect(twistsFor(d)).toEqual(['tiny', 'mirrored', 'flashlight']);
      for (const t of ['shrinking', 'moving', 'short', 'sudden'] as const) expect(funboxOf(`?twist=${t}&len=30`, d, 30000)).toBeNull();
      expect(funboxOf('?twist=tiny&len=15', d, 30000)).toEqual({ twist: 'tiny', durationMs: 15000 });
      expect(funboxOf('?twist=mirrored', d, 60000)).toEqual({ twist: 'mirrored', durationMs: 60000 });
    }
  });

  it('a length like the timed drills, and named in words', () => {
    expect(funboxHref('switchtrack', 'tiny', 15000)).toBe('/play/switchtrack?twist=tiny&len=15');
    expect(funboxHref('switchflick', 'flashlight', 60000)).toBe('/play/switchflick?twist=flashlight&len=60');
    expect(pickLabel({ drill: 'switchtrack', durationMs: 30000, twist: 'mirrored' })).toBe('mirrored aim · switch tracking 30 s');
    expect(pickLabel({ drill: 'switchflick', durationMs: 15000, twist: 'tiny' })).toBe('tiny targets · switch flicking 15 s');
  });

  it("the flashlight closes in on switch tracking's kills (they never miss), so its note says so", () => {
    expect(twistNote('flashlight', 'switchtrack')).toBe(TWIST_NOTE.flashlight);
    expect(twistNote('flashlight', 'switchflick')).toBe(TWIST_NOTE.flashlight);
  });
});

describe('the last pick', () => {
  const store = new Map<string, string>();
  const ls = {
    getItem: (k: string) => store.get(k) ?? null,
    setItem: (k: string, v: string) => void store.set(k, v),
    removeItem: (k: string) => void store.delete(k),
  };
  afterEach(() => {
    store.clear();
    vi.unstubAllGlobals();
  });

  it('is saved and read back under its key', () => {
    vi.stubGlobal('localStorage', ls);
    expect(FUNBOX_KEY).toBe('aimver.funbox.v1');
    expect(readPick()).toBeNull();
    savePick({ drill: 'precision', durationMs: 60000, twist: 'shrinking' });
    expect(JSON.parse(store.get(FUNBOX_KEY)!)).toEqual({ drill: 'precision', durationMs: 60000, twist: 'shrinking' });
    expect(readPick()).toEqual({ drill: 'precision', durationMs: 60000, twist: 'shrinking' });
  });

  it('a pick that no longer fits reads as none: a bad drill, length or a twist the drill does not take', () => {
    vi.stubGlobal('localStorage', ls);
    for (const bad of [
      'not json',
      'null',
      '[]',
      JSON.stringify({ drill: 'nope', durationMs: 30000, twist: 'tiny' }),
      JSON.stringify({ drill: 'gridshot', durationMs: 45000, twist: 'tiny' }),
      JSON.stringify({ drill: 'tracking', durationMs: 30000, twist: 'shrinking' }),
      JSON.stringify({ drill: 'gridshot', durationMs: 30000, twist: 'Tiny' }),
    ]) {
      store.set(FUNBOX_KEY, bad);
      expect(readPick(), bad).toBeNull();
    }
    // clusters keeps its cap
    store.set(FUNBOX_KEY, JSON.stringify({ drill: 'clusters', durationMs: CLUSTERS_CAP_MS, twist: 'mirrored' }));
    expect(readPick()).toEqual({ drill: 'clusters', durationMs: CLUSTERS_CAP_MS, twist: 'mirrored' });
  });

  it('storage that throws: reads none, writes nothing, never throws', () => {
    vi.stubGlobal('localStorage', {
      getItem: () => {
        throw new Error('denied');
      },
      setItem: () => {
        throw new Error('denied');
      },
    });
    expect(readPick()).toBeNull();
    expect(() => savePick({ drill: 'gridshot', durationMs: 30000, twist: 'tiny' })).not.toThrow();
  });
});
