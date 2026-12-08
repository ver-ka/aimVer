import type { ColourBlind, HitSound, MapTheme, StartMode } from '../../store';
import type { SfxName } from '../../audio/sfx';
import type { SettingsTab } from './logic';

// The names the settings page shows for its stored values (the stored values themselves never change),
// and the one short line under each setting that says what it does for the player. The three modes and
// the theme names come from mode.ts (MODE_LABEL, themeLabel): one map each, shared with the navbar.

export const TAB_LABEL: Readonly<Record<SettingsTab, string>> = {
  general: 'General',
  sens: 'Sens',
  mouse: 'Mouse',
  crosshair: 'Crosshair',
  display: 'Display',
  sound: 'Sound',
};

export const START_LABEL: Readonly<Record<StartMode, string>> = { 'first shot': 'Shoot to start', countdown: '3, 2, 1' };

export const MAP_THEME_LABEL: Readonly<Record<MapTheme, string>> = {
  aimver: 'aimVer',
  dark: 'Dark',
  grey: 'Grey',
  light: 'Light',
  'white room': 'White room',
};

export const COLOUR_BLIND_LABEL: Readonly<Record<ColourBlind, string>> = {
  none: 'None',
  protanopia: 'Protanopia',
  deuteranopia: 'Deuteranopia',
  tritanopia: 'Tritanopia',
};

export const HIT_SOUND_LABEL: Readonly<Record<HitSound, string>> = { thock: 'Thock', tone: 'Tone', click: 'Click', off: 'Off' };

export const SHADING_LABEL: Readonly<Record<'lit' | 'flat', string>> = { lit: 'Lit', flat: 'Flat' };

/** The sounds the Sound tab previews. */
export const SFX_LABEL: Readonly<Record<SfxName, string>> = { hit: 'Hit', move: 'Move', confirm: 'Confirm', back: 'Back' };

export const ON_LABEL = 'On';
export const OFF_LABEL = 'Off';

/** One line per setting row, what it does for the player (at most 64 characters, no full stop). */
export const SETTING_HINTS = {
  start: 'How a run begins',
  game: 'Converts your sens to and from this game',
  sens: 'Sets your cm/360 from your in-game sens',
  cm360: 'How far your mouse moves for a full turn',
  fov: 'The field of view in your game',
  mice: 'The one you aim with sets your in-game sens by its dpi',
  newMouse: 'Adds a mouse you can switch to',
  crosshairColour: 'Colour of the lines and dot',
  inner: 'The four lines around the centre',
  innerLength: 'How long each line is',
  innerThickness: 'How thick each line is',
  innerOffset: 'The gap between the lines and the centre',
  innerOpacity: 'How solid the lines are',
  dot: 'A dot at the centre',
  dotSize: 'How big the dot is',
  dotOpacity: 'How solid the dot is',
  outline: 'A dark edge so it shows on any map',
  outlineThickness: 'How thick the edge is',
  outlineOpacity: 'How solid the edge is',
  preview: 'Your targets and crosshair as set here',
  mode: 'Light, dark, or whatever your device uses',
  darkTheme: 'The colours used in dark mode',
  lightTheme: 'The colours used in light mode',
  colourBlind: 'Changes target colours to stay easy to tell apart',
  targetColour: 'The colour of the targets',
  shading: 'Lit targets look round, flat ones look like discs',
  targetOutline: 'An edge around each target',
  hitEffect: 'A flash when you hit a target',
  mapTheme: 'The look of the room you shoot in',
  mapColours: 'Your own colours for the room',
  gridLines: 'Lines on the walls and floor',
  scenery: 'Extra objects around the room',
  renderScale: 'A lower scale gives more frames per second',
  antiAliasing: 'Smooths jagged edges, but costs frames',
  fpsCounter: 'Shows your frames per second while you play',
  lowLatency: 'Cuts display lag, if your browser supports it',
  volume: 'How loud the game is',
  mute: 'Silences every sound',
  hitSound: 'The sound a hit makes',
  soundPreview: 'Plays each game sound once',
} as const;

export type SettingId = keyof typeof SETTING_HINTS;
