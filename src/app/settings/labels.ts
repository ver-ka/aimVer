import type { ColourBlind, MapTheme, SoundSlot, StartMode } from '../../store';
import type { SoundChoice } from '../../audio/library';
import type { SfxName } from '../../audio/sfx';
import type { SettingsTab } from './logic';

// The names the settings page shows for its stored values (the stored values themselves never change),
// and the one short line each setting's info mark shows, what it does for the player. The three modes and
// the theme names come from mode.ts (MODE_LABEL, themeLabel): one map each, shared with the navbar.

export const TAB_LABEL: Readonly<Record<SettingsTab, string>> = {
  general: 'general',
  sens: 'sens',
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

export const SOUND_LABEL: Readonly<Record<SoundChoice, string>> = {
  thock: 'thock',
  tone: 'tone',
  click: 'click',
  snap: 'snap',
  blop: 'blop',
  punch: 'punch',
  chime: 'chime',
  boom: 'boom',
  zip: 'zip',
  'osu-hit': 'osu hit',
  'osu-clap': 'osu clap',
  'osu-tick': 'osu tick',
  'osu-break': 'osu break',
  glass: 'glass',
  arcade: 'arcade',
  soft: 'soft',
  vice: 'vice',
  body: 'body',
  pop: 'pop',
  bell: 'bell',
  tok: 'tok',
  perc: 'perc',
  confirmed: 'confirmed',
  kick: 'kick',
  ricochet: 'ricochet',
  off: 'off',
};

/** The small tag on a choice only a supporter can pick (the sound tab's group of supporter sounds, a supporter theme). */
export const SUPPORTER_TAG = 'supporter';

export const SLOT_LABEL: Readonly<Record<SoundSlot, string>> = {
  hit: 'hit sound',
  kill: 'kill sound',
  miss: 'miss sound',
  track: 'tracking sound',
};

export const SHADING_LABEL: Readonly<Record<'lit' | 'flat', string>> = { lit: 'lit', flat: 'flat' };

/** The sounds the Sound tab previews. */
export const SFX_LABEL: Readonly<Record<SfxName, string>> = { hit: 'hit', move: 'move', confirm: 'confirm', back: 'back' };

export const ON_LABEL = 'on';
export const OFF_LABEL = 'off';

/** One line per setting row, what it does for the player (at most 64 characters, no full stop). */
export const SETTING_HINTS = {
  start: 'starts on your first shot, or after a 3 second countdown',
  game: 'converts your sens and fov from this game',
  sens: "the sens from your game's settings, used to work out cm/360",
  dpi: 'the dpi your mouse is set to',
  cm360: 'cm your mouse moves for one full turn, higher is slower',
  fov: "the field of view from your game's settings",
  crosshairColour: 'colour of the lines and dot',
  inner: 'the four lines around the centre',
  innerLength: 'how long each line is',
  innerThickness: 'how thick each line is',
  innerOffset: 'the gap between the lines and the centre',
  innerOpacity: 'how solid the lines are, 0 is invisible and 1 is solid',
  dot: 'a dot at the centre',
  dotSize: 'how big the dot is',
  dotOpacity: 'how solid the dot is, 0 is invisible and 1 is solid',
  outline: 'a black edge so the crosshair shows on any map',
  outlineThickness: 'how thick the edge is',
  outlineOpacity: 'how solid the edge is, 0 is invisible and 1 is solid',
  preview: 'your targets and crosshair as set here',
  mode: 'light or dark site colours, or follow your device',
  darkTheme: "the site's colours in dark mode",
  lightTheme: "the site's colours in light mode",
  colourBlind: 'sets a target colour that is easy to see with this type',
  targetColour: 'the colour of the targets',
  shading: 'lit targets look round, flat ones look like discs',
  targetOutline: 'an edge around each target, in its own colour and width',
  hitEffect: 'a hit target grows and fades out',
  missMarks: 'a missed shot leaves a mark where it landed',
  mapTheme: 'the colours of the room you shoot in',
  mapColours: 'your own colours for the walls, floor, grid and frame',
  gridLines: 'grid lines on the walls and floor',
  scenery: 'pillars and low blocks around the room',
  renderScale: 'fewer pixels for more fps, at the cost of a blurrier image',
  antiAliasing: 'smooths jagged edges, costs some fps',
  fpsCounter: 'shows your frames per second while you play',
  lowLatency: 'cuts display lag, if your browser supports it',
  volume: 'how loud every sound is',
  mute: 'turns every sound off',
  hitSound: 'the sound a hit makes',
  killSound: 'plays with every hit, since every target falls in one',
  missSound: 'the sound a missed shot makes',
  trackSound: 'ticks while your aim is on the target in tracking',
  soundPreview: 'plays each game sound once',
  pitchClimb: 'each hit in a streak plays a step higher',
} as const;

export type SettingId = keyof typeof SETTING_HINTS;
