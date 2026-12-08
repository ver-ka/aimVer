import type { ColourBlind, HitSound, MapTheme, StartMode } from '../../store';
import type { SfxName } from '../../audio/sfx';
import type { SettingsTab } from './logic';

// The names the settings page shows for its stored values (the stored values themselves never change),
// and the one short line under each setting that says what it does for the player. The three modes and
// the theme names come from mode.ts (MODE_LABEL, themeLabel): one map each, shared with the navbar.

export const TAB_LABEL: Readonly<Record<SettingsTab, string>> = {
  general: 'general',
  sens: 'sens',
  mouse: 'mouse',
  crosshair: 'crosshair',
  display: 'display',
  sound: 'sound',
};

export const START_LABEL: Readonly<Record<StartMode, string>> = { 'first shot': 'shoot to start', countdown: '3, 2, 1' };

export const MAP_THEME_LABEL: Readonly<Record<MapTheme, string>> = {
  aimver: 'aimVer',
  dark: 'dark',
  grey: 'grey',
  light: 'light',
  'white room': 'white room',
};

export const COLOUR_BLIND_LABEL: Readonly<Record<ColourBlind, string>> = {
  none: 'none',
  protanopia: 'protanopia',
  deuteranopia: 'deuteranopia',
  tritanopia: 'tritanopia',
};

export const HIT_SOUND_LABEL: Readonly<Record<HitSound, string>> = { thock: 'thock', tone: 'tone', click: 'click', off: 'off' };

export const SHADING_LABEL: Readonly<Record<'lit' | 'flat', string>> = { lit: 'lit', flat: 'flat' };

/** The sounds the Sound tab previews. */
export const SFX_LABEL: Readonly<Record<SfxName, string>> = { hit: 'hit', move: 'move', confirm: 'confirm', back: 'back' };

export const ON_LABEL = 'on';
export const OFF_LABEL = 'off';

/** One line per setting row, what it does for the player (at most 64 characters, no full stop). */
export const SETTING_HINTS = {
  start: 'how a run begins',
  game: 'converts your sens to and from this game',
  sens: 'sets your cm/360 from your in-game sens',
  cm360: 'how far your mouse moves for a full turn',
  fov: 'the field of view in your game',
  mice: 'your active mouse, whose dpi sets your in-game sens',
  newMouse: 'adds a mouse you can switch to',
  crosshairColour: 'colour of the lines and dot',
  inner: 'the four lines around the centre',
  innerLength: 'how long each line is',
  innerThickness: 'how thick each line is',
  innerOffset: 'the gap between the lines and the centre',
  innerOpacity: 'how solid the lines are',
  dot: 'a dot at the centre',
  dotSize: 'how big the dot is',
  dotOpacity: 'how solid the dot is',
  outline: 'a dark edge so it shows on any map',
  outlineThickness: 'how thick the edge is',
  outlineOpacity: 'how solid the edge is',
  preview: 'your targets and crosshair as set here',
  mode: 'light, dark, or whatever your device uses',
  darkTheme: 'the colours used in dark mode',
  lightTheme: 'the colours used in light mode',
  colourBlind: 'changes target colours to stay easy to tell apart',
  targetColour: 'the colour of the targets',
  shading: 'lit targets look round, flat ones look like discs',
  targetOutline: 'an edge around each target',
  hitEffect: 'a flash when you hit a target',
  mapTheme: 'the look of the room you shoot in',
  mapColours: 'your own colours for the room',
  gridLines: 'lines on the walls and floor',
  scenery: 'extra objects around the room',
  renderScale: 'a lower scale gives more frames per second',
  antiAliasing: 'smooths jagged edges, but costs frames',
  fpsCounter: 'shows your frames per second while you play',
  lowLatency: 'cuts display lag, if your browser supports it',
  volume: 'how loud the game is',
  mute: 'silences every sound',
  hitSound: 'the sound a hit makes',
  soundPreview: 'plays each game sound once',
} as const;

export type SettingId = keyof typeof SETTING_HINTS;
