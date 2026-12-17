import type { ColourBlind, DisplaySettings, MapTheme } from '../store';
import { theme } from '../theme';
import { LOW, PILLAR } from './blocks';
import { relativeLuminance } from './colour';

/**
 * The arena's colours: `sky` is the background and the fog; `accent` the wall frame and turn-check marker.
 * Walls and floor are drawn unlit, so they show exactly these colours.
 */
export interface ThemeColours {
  walls: string;
  floor: string;
  grid: string;
  accent: string;
  sky: string;
  scenery: [pillar: string, low: string];
}

export const THEMES: Record<MapTheme, ThemeColours> = {
  // Walls and floor: what the lit theme.bg walls and floor displayed before they were drawn unlit.
  aimver: { walls: '#181b21', floor: '#21252d', grid: theme.line, accent: theme.blue, sky: theme.bg2, scenery: [PILLAR, LOW] },
  dark: { walls: '#16181c', floor: '#111316', grid: '#282c33', accent: theme.blue, sky: '#0b0c0e', scenery: ['#25282e', '#30343c'] },
  grey: { walls: '#7c7f85', floor: '#6c6f75', grid: '#5c5f65', accent: '#235ea3', sky: '#8f9298', scenery: ['#93969c', '#878a90'] },
  light: { walls: '#dfe2e7', floor: '#d2d6dc', grid: '#b9bec6', accent: '#4078f2', sky: '#eceef1', scenery: ['#c3c8d0', '#b6bcc5'] },
  'white room': { walls: '#f5f5f5', floor: '#ebebeb', grid: '#d6d6d6', accent: theme.dim, sky: '#fafafa', scenery: ['#dcdcdc', '#d0d0d0'] },
};

/**
 * The target colour picking a colour blind mode sets: clear of every theme's walls and floor as that
 * mode sees them (display.test.ts). Protan and deutan get Wong's orange; tritan a warm red.
 */
export const MODE_TARGET: Record<Exclude<ColourBlind, 'none'>, string> = {
  protanopia: '#e69f00',
  deuteranopia: '#e69f00',
  tritanopia: '#ff4050',
};

/** Hit and miss marks outside the arena (result hit map, history), told apart under each mode. */
export const MODE_MARKS: Record<ColourBlind, { hit: string; miss: string }> = {
  none: { hit: theme.green, miss: theme.red },
  protanopia: { hit: theme.blue, miss: theme.orange },
  deuteranopia: { hit: theme.blue, miss: theme.orange },
  tritanopia: { hit: theme.cyan, miss: theme.red },
};

/** Target colour swatches: the One Dark Pro accents, then white. */
export const TARGET_SWATCHES: readonly string[] = [theme.red, theme.orange, theme.yellow, theme.green, theme.cyan, theme.blue, theme.purple, '#ffffff'];

export interface ResolvedDisplay {
  target: string;
  flat: boolean;
  outline: { colour: string; width: number } | null;
  hitEffect: boolean;
  /** The miss marks' colour (the mode's miss mark), or null with miss marks off. */
  missMark: string | null;
  map: ThemeColours;
  gridOn: boolean;
  scenery: boolean;
}

/** What the arena draws: the theme's colours with any custom map colours over them. */
export function resolveDisplay(d: DisplaySettings): ResolvedDisplay {
  const { target, map } = d;
  const base = THEMES[map.theme];
  return {
    target: target.colour,
    flat: target.shading === 'flat',
    outline: target.outline.on ? { colour: target.outline.colour, width: target.outline.width } : null,
    hitEffect: target.hitEffect,
    missMark: target.missMarks ? MODE_MARKS[d.colourBlind].miss : null,
    map: {
      walls: map.walls ?? base.walls,
      floor: map.floor ?? base.floor,
      grid: map.grid ?? base.grid,
      accent: map.accent ?? base.accent,
      sky: base.sky,
      scenery: [base.scenery[0], base.scenery[1]],
    },
    gridOn: map.gridOn,
    scenery: map.scenery,
  };
}

/** WCAG contrast ratio of two relative luminances. */
function contrast(a: number, b: number): number {
  return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
}

/**
 * Whether the HUD over this sky should be dark: 'light' where the dark text (theme.bg) contrasts with
 * the sky more than the usual light text (theme.hi) does.
 */
export function skyTone(sky: string): 'light' | 'dark' {
  const l = relativeLuminance(sky);
  return contrast(relativeLuminance(theme.bg), l) > contrast(relativeLuminance(theme.hi), l) ? 'light' : 'dark';
}
