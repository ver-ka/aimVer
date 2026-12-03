import { describe, expect, it } from 'vitest';
import { COLOUR_BLIND, DEFAULT_DISPLAY, MAP_THEMES, type ColourBlind, type DisplaySettings } from '../store';
import { theme } from '../theme';
import { LOW, PILLAR } from './blocks';
import { deltaE2000, simulate } from './colour';
import { MODE_MARKS, MODE_TARGET, TARGET_SWATCHES, THEMES, resolveDisplay } from './display';

const MODES = COLOUR_BLIND.filter((m): m is Exclude<ColourBlind, 'none'> => m !== 'none');
const seen = (hex: string, m: ColourBlind) => (m === 'none' ? hex : simulate(hex, m));

describe('themes', () => {
  it("aimver theme reproduces today's arena colours", () => {
    expect(THEMES.aimver).toEqual({
      walls: theme.bg,
      floor: theme.bg,
      grid: theme.line,
      accent: theme.blue,
      sky: theme.bg2,
      scenery: [PILLAR, LOW],
    });
  });

  it('every theme is lowercase hex', () => {
    for (const t of MAP_THEMES) {
      const c = THEMES[t];
      for (const v of [c.walls, c.floor, c.grid, c.accent, c.sky, ...c.scenery]) expect(v).toMatch(/^#[0-9a-f]{6}$/);
    }
  });

  it('swatches are the One Dark Pro accents and white', () => {
    expect(TARGET_SWATCHES).toEqual([theme.red, theme.orange, theme.yellow, theme.green, theme.cyan, theme.blue, theme.purple, '#ffffff']);
  });
});

describe('resolveDisplay', () => {
  it('defaults give today\'s look', () => {
    const r = resolveDisplay(DEFAULT_DISPLAY);
    expect(r).toEqual({
      target: '#e06c75',
      flat: false,
      outline: null,
      hitEffect: true,
      map: THEMES.aimver,
      gridOn: true,
      scenery: true,
    });
  });

  it('overrides replace theme colours', () => {
    const d: DisplaySettings = structuredClone(DEFAULT_DISPLAY);
    d.map.theme = 'grey';
    d.map.walls = '#123456';
    const r = resolveDisplay(d);
    expect(r.map).toEqual({ ...THEMES.grey, walls: '#123456' });
    d.map.floor = '#000001';
    d.map.grid = '#000002';
    d.map.accent = '#000003';
    expect(resolveDisplay(d).map).toEqual({ ...THEMES.grey, walls: '#123456', floor: '#000001', grid: '#000002', accent: '#000003' });
  });

  it('does not mutate the theme table', () => {
    const before = structuredClone(THEMES);
    const d: DisplaySettings = structuredClone(DEFAULT_DISPLAY);
    d.map.walls = '#123456';
    resolveDisplay(d);
    expect(THEMES).toEqual(before);
  });

  it('flat, outline, hit effect, grid and scenery follow the settings', () => {
    const d: DisplaySettings = structuredClone(DEFAULT_DISPLAY);
    d.target = { colour: '#56b6c2', shading: 'flat', outline: { on: true, colour: '#000000', width: 3 }, hitEffect: false };
    d.map.gridOn = false;
    d.map.scenery = false;
    const r = resolveDisplay(d);
    expect(r.target).toBe('#56b6c2');
    expect(r.flat).toBe(true);
    expect(r.outline).toEqual({ colour: '#000000', width: 3 });
    expect(r.hitEffect).toBe(false);
    expect(r.gridOn).toBe(false);
    expect(r.scenery).toBe(false);
  });
});

describe('colour blind modes', () => {
  it("'none' marks are the theme green and red", () => {
    expect(MODE_MARKS.none).toEqual({ hit: theme.green, miss: theme.red });
  });

  it('hit and miss marks are distinct under each mode', () => {
    for (const m of MODES) {
      const { hit, miss } = MODE_MARKS[m];
      expect(deltaE2000(simulate(hit, m), simulate(miss, m)), m).toBeGreaterThan(20);
    }
  });

  it('target colours stand out on every theme', () => {
    for (const t of MAP_THEMES) {
      for (const m of COLOUR_BLIND) {
        const target = seen(m === 'none' ? '#e06c75' : MODE_TARGET[m], m);
        for (const surface of ['walls', 'floor'] as const) {
          expect(deltaE2000(target, seen(THEMES[t][surface], m)), `${t} ${m} ${surface}`).toBeGreaterThan(20);
        }
      }
    }
  });
});
