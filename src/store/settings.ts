import { SOUND_CHOICES, isSupporterSound, type SoundChoice } from '../audio/library';

/** The four moments that can each play a sound. */
export type SoundSlot = 'hit' | 'kill' | 'miss' | 'track';
export const SOUND_SLOTS: readonly SoundSlot[] = ['hit', 'kill', 'miss', 'track'];

/**
 * What a slot plays for this player: a supporter sound only for a supporter, else the slot's default
 * (hit: thock; kill, miss, tracking: off). The stored choice is never rewritten, so it plays again
 * when the player supports again.
 */
export function effectiveSound(slot: SoundSlot, choice: SoundChoice, supporter: boolean): SoundChoice {
  return !supporter && isSupporterSound(choice) ? DEFAULT_SETTINGS.sound[slot] : choice;
}

/** The sound settings with every slot through effectiveSound: what a run's Sfx is given (a copy). */
export function effectiveSounds(sound: Settings['sound'], supporter: boolean): Settings['sound'] {
  return {
    ...sound,
    hit: effectiveSound('hit', sound.hit, supporter),
    kill: effectiveSound('kill', sound.kill, supporter),
    miss: effectiveSound('miss', sound.miss, supporter),
    track: effectiveSound('track', sound.track, supporter),
    levels: { ...sound.levels },
  };
}

/**
 * How a run starts once the mouse is locked: the player aims freely with the clock stopped, then the
 * first left click starts it (and is a shot), or a 3 s countdown does.
 */
export type StartMode = 'first shot' | 'countdown';
export const START_MODES: readonly StartMode[] = ['first shot', 'countdown'];

export interface MouseProfile { id: string; name: string; dpi: number }
export interface CrosshairSettings {
  color: string;
  outline: { on: boolean; opacity: number; thickness: number };
  dot: { on: boolean; size: number; opacity: number };
  inner: { on: boolean; length: number; thickness: number; offset: number; opacity: number };
}
export type ColourBlind = 'none' | 'protanopia' | 'deuteranopia' | 'tritanopia';
export const COLOUR_BLIND: readonly ColourBlind[] = ['none', 'protanopia', 'deuteranopia', 'tritanopia'];
export type MapTheme = 'aimver' | 'dark' | 'grey' | 'light' | 'white room';
export const MAP_THEMES: readonly MapTheme[] = ['aimver', 'dark', 'grey', 'light', 'white room'];

export interface DisplaySettings {
  colourBlind: ColourBlind;
  target: { colour: string; shading: 'lit' | 'flat'; outline: { on: boolean; colour: string; width: number }; hitEffect: boolean; missMarks: boolean };
  map: { theme: MapTheme; walls: string | null; floor: string | null; grid: string | null; accent: string | null; gridOn: boolean; scenery: boolean };
}

export interface Settings {
  gameId: string | null;
  cm360: number;
  fov: number;
  mice: MouseProfile[];
  activeMouseId: string;
  crosshair: CrosshairSettings;
  sound: {
    volume: number;
    muted: boolean;
    hit: SoundChoice;
    kill: SoundChoice;
    miss: SoundChoice;
    track: SoundChoice;
    /** Cosmetic: each hit in a streak plays a step higher (arcade always does). */
    pitchClimb: boolean;
    /** Each slot's own loudness, 0 to 1, times the master volume. */
    levels: Record<SoundSlot, number>;
  };
  durationMs: 15000 | 30000 | 60000;
  display: DisplaySettings;
  start: StartMode;
}

/** localStorage key of the settings. */
export const SETTINGS_KEY = 'aimver.settings.v1';

function makeDisplay(): DisplaySettings {
  return {
    colourBlind: 'none',
    target: { colour: '#e06c75', shading: 'lit', outline: { on: false, colour: '#ffffff', width: 2 }, hitEffect: true, missMarks: true },
    map: { theme: 'aimver', walls: null, floor: null, grid: null, accent: null, gridOn: true, scenery: true },
  };
}

export const DEFAULT_DISPLAY: DisplaySettings = makeDisplay();

/** A `#rrggbb` colour; stored lowercased. */
export function isHex(v: unknown): v is string {
  return typeof v === 'string' && /^#[0-9a-f]{6}$/i.test(v);
}

function makeDefaults(): Settings {
  return {
  gameId: null,
  cm360: 34,
  fov: 103,
  mice: [{ id: 'default', name: 'mouse', dpi: 800 }],
  activeMouseId: 'default',
  crosshair: {
    color: '#98c379',
    outline: { on: true, opacity: 0.5, thickness: 1 },
    dot: { on: false, size: 2, opacity: 1 },
    inner: { on: true, length: 5, thickness: 2, offset: 2, opacity: 1 },
  },
  sound: { volume: 0.6, muted: false, hit: 'thock', kill: 'off', miss: 'off', track: 'off', pitchClimb: false, levels: { hit: 1, kill: 1, miss: 1, track: 1 } },
  durationMs: 30000,
  display: makeDisplay(),
  start: 'first shot',
  };
}

export const DEFAULT_SETTINGS: Settings = makeDefaults();

type Obj = Record<string, unknown>;

const isObj = (v: unknown): v is Obj => typeof v === 'object' && v !== null && !Array.isArray(v);
const bool = (v: unknown, d: boolean): boolean => (typeof v === 'boolean' ? v : d);
const str = (v: unknown, d: string): string => (typeof v === 'string' ? v : d);
const pos = (v: unknown, d: number): number => (typeof v === 'number' && Number.isFinite(v) && v > 0 ? v : d);
const nonNeg = (v: unknown, d: number): number => (typeof v === 'number' && Number.isFinite(v) && v >= 0 ? v : d);
const unit = (v: unknown, d: number): number => (typeof v === 'number' && v >= 0 && v <= 1 ? v : d);
const sub = (v: unknown): Obj => (isObj(v) ? v : {});
const choice = (v: unknown, d: SoundChoice): SoundChoice => SOUND_CHOICES.find((c) => c === v) ?? d;

function mice(v: unknown): MouseProfile[] {
  if (!Array.isArray(v)) return makeDefaults().mice;
  const out: MouseProfile[] = [];
  for (const m of v) {
    if (isObj(m) && typeof m.id === 'string' && typeof m.name === 'string' && typeof m.dpi === 'number' && Number.isFinite(m.dpi) && m.dpi > 0) {
      out.push({ id: m.id, name: m.name, dpi: m.dpi });
    }
  }
  return out.length > 0 ? out : makeDefaults().mice;
}

function crosshair(v: unknown): CrosshairSettings {
  const d = makeDefaults().crosshair;
  const c = sub(v);
  const o = sub(c.outline);
  const dot = sub(c.dot);
  const i = sub(c.inner);
  return {
    color: str(c.color, d.color),
    outline: { on: bool(o.on, d.outline.on), opacity: unit(o.opacity, d.outline.opacity), thickness: nonNeg(o.thickness, d.outline.thickness) },
    dot: { on: bool(dot.on, d.dot.on), size: nonNeg(dot.size, d.dot.size), opacity: unit(dot.opacity, d.dot.opacity) },
    inner: {
      on: bool(i.on, d.inner.on),
      length: nonNeg(i.length, d.inner.length),
      thickness: nonNeg(i.thickness, d.inner.thickness),
      offset: nonNeg(i.offset, d.inner.offset),
      opacity: unit(i.opacity, d.inner.opacity),
    },
  };
}

const hex = (v: unknown, d: string): string => (isHex(v) ? v.toLowerCase() : d);
const hexOrNull = (v: unknown): string | null => (isHex(v) ? v.toLowerCase() : null);

function display(v: unknown): DisplaySettings {
  const d = makeDisplay();
  const x = sub(v);
  const t = sub(x.target);
  const o = sub(t.outline);
  const m = sub(x.map);
  const w = o.width;
  return {
    colourBlind: COLOUR_BLIND.find((c) => c === x.colourBlind) ?? d.colourBlind,
    target: {
      colour: hex(t.colour, d.target.colour),
      shading: t.shading === 'flat' ? 'flat' : 'lit',
      outline: {
        on: bool(o.on, d.target.outline.on),
        colour: hex(o.colour, d.target.outline.colour),
        width: typeof w === 'number' && Number.isInteger(w) && w >= 1 && w <= 4 ? w : d.target.outline.width,
      },
      hitEffect: bool(t.hitEffect, d.target.hitEffect),
      missMarks: bool(t.missMarks, d.target.missMarks),
    },
    map: {
      theme: MAP_THEMES.find((th) => th === m.theme) ?? d.map.theme,
      walls: hexOrNull(m.walls),
      floor: hexOrNull(m.floor),
      grid: hexOrNull(m.grid),
      accent: hexOrNull(m.accent),
      gridOn: bool(m.gridOn, d.map.gridOn),
      scenery: bool(m.scenery, d.map.scenery),
    },
  };
}

function merge(raw: unknown): Settings {
  const r = sub(raw);
  const d = makeDefaults();
  const list = mice(r.mice);
  const active = typeof r.activeMouseId === 'string' && list.some((m) => m.id === r.activeMouseId) ? r.activeMouseId : list[0].id;
  const s = sub(r.sound);
  const lv = sub(s.levels);
  const dur = r.durationMs;
  return {
    gameId: typeof r.gameId === 'string' ? r.gameId : null,
    cm360: pos(r.cm360, d.cm360),
    fov: pos(r.fov, d.fov),
    mice: list,
    activeMouseId: active,
    crosshair: crosshair(r.crosshair),
    sound: {
      volume: unit(s.volume, d.sound.volume),
      muted: bool(s.muted, d.sound.muted),
      hit: choice(s.hit, d.sound.hit),
      kill: choice(s.kill, d.sound.kill),
      miss: choice(s.miss, d.sound.miss),
      track: choice(s.track, d.sound.track),
      pitchClimb: bool(s.pitchClimb, d.sound.pitchClimb),
      levels: {
        hit: unit(lv.hit, 1),
        kill: unit(lv.kill, 1),
        miss: unit(lv.miss, 1),
        track: unit(lv.track, 1),
      },
    },
    durationMs: dur === 15000 || dur === 30000 || dur === 60000 ? dur : d.durationMs,
    display: display(r.display),
    start: START_MODES.find((m) => m === r.start) ?? d.start,
  };
}

export function loadSettings(): Settings {
  try {
    const text = localStorage.getItem(SETTINGS_KEY);
    if (text === null) return merge(null);
    return merge(JSON.parse(text));
  } catch {
    return merge(null);
  }
}

export function saveSettings(s: Settings): boolean {
  try {
    localStorage.setItem(SETTINGS_KEY, JSON.stringify(s));
    return true;
  } catch {
    return false;
  }
}

export function activeMouse(s: Settings): MouseProfile {
  return s.mice.find((m) => m.id === s.activeMouseId) ?? s.mice[0];
}

/** Whether localStorage holds settings (a player's own), as against the defaults; false when storage is unavailable. */
export function hasStoredSettings(): boolean {
  try {
    return localStorage.getItem(SETTINGS_KEY) !== null;
  } catch {
    return false;
  }
}
