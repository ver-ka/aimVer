import { DEFAULT_FOV, cm360FromSens, getGame, isValidPositive, sensFromCm360 } from '../../sens';
import { MODE_TARGET } from '../../render/display';
import { DEFAULT_DISPLAY, activeMouse, isHex, type ColourBlind, type DisplaySettings, type MapTheme, type MouseProfile, type Settings } from '../../store';

import { CM360_MAX, CM360_MIN, DPI_MAX, DPI_MIN, FREE_FOV_MAX, FREE_FOV_MIN, VOLUME_MAX, VOLUME_MIN, inRange } from './bounds';

/** The settings page's tabs, in order. */
export const SETTINGS_TABS = ['general', 'sens', 'mouse', 'crosshair', 'display', 'sound'] as const;
export type SettingsTab = (typeof SETTINGS_TABS)[number];

/** The tab a `?tab=` value opens: one of the tabs, else `general`. */
export function settingsTab(v: string | null): SettingsTab {
  return SETTINGS_TABS.find((t) => t === v) ?? 'general';
}

/** A link to the settings page open at `tab`. */
export function settingsHref(tab: SettingsTab): string {
  return `/settings?tab=${tab}`;
}

const validCm360 = (n: number): boolean => inRange(n, CM360_MIN, CM360_MAX);
const validDpi = (n: number): boolean => inRange(n, DPI_MIN, DPI_MAX);

/** A finite number greater than zero, or null. */
export function parsePositive(input: string): number | null {
  const t = input.trim();
  if (t === '') return null;
  const n = Number(t);
  return isValidPositive(n) ? n : null;
}

/** A finite number within [min, max], or null. */
export function parseBounded(input: string, min: number, max: number): number | null {
  const t = input.trim();
  if (t === '') return null;
  const n = Number(t);
  return Number.isFinite(n) && n >= min && n <= max ? n : null;
}

export function formatCm360(v: number): string {
  return v.toFixed(1);
}

/** Three decimals, trailing zeros trimmed (shared with the finder's in-game value). */
export { formatSens } from '../../sens';

/** Sets the game and the sens typed for it with the active mouse. The game's default fov is applied. */
export function applyGameSens(s: Settings, gameId: string, sens: number): Settings {
  const game = getGame(gameId);
  const dpi = activeMouse(s).dpi;
  if (!game || !isValidPositive(sens) || !validDpi(dpi)) return s;
  const cm360 = cm360FromSens(game, sens, dpi);
  if (!validCm360(cm360)) return s;
  return { ...s, gameId, cm360, fov: game.fov.default };
}

/** Picks the game (or none) and takes its default fov. cm/360 is unchanged. */
export function selectGame(s: Settings, gameId: string | null): Settings {
  if (gameId === null) return { ...s, gameId: null, fov: DEFAULT_FOV.value };
  const game = getGame(gameId);
  if (!game) return s;
  return { ...s, gameId, fov: game.fov.default };
}

/** Edits the in-game sens of the selected game. The fov is kept. */
export function setInGameSens(s: Settings, sens: number): Settings {
  if (s.gameId === null) return s;
  return { ...applyGameSens(s, s.gameId, sens), fov: s.fov };
}

export function setCm360(s: Settings, cm360: number): Settings {
  return validCm360(cm360) ? { ...s, cm360 } : s;
}

/** Sets the fov. Ignored for games with a fixed fov; clamped to the range of adjustable ones. */
export function setFov(s: Settings, fov: number): Settings {
  if (!Number.isFinite(fov)) return s;
  const game = s.gameId === null ? undefined : getGame(s.gameId);
  if (game) {
    if (!game.fov.adjustable) return s;
    const { min, max } = game.fov;
    let v = fov;
    if (min !== undefined && v < min) v = min;
    if (max !== undefined && v > max) v = max;
    return { ...s, fov: v };
  }
  return inRange(fov, FREE_FOV_MIN, FREE_FOV_MAX) ? { ...s, fov } : s;
}

/** In-game sens of the selected game for the active mouse, or null with no game. */
export function displayedSens(s: Settings): number | null {
  if (s.gameId === null) return null;
  const game = getGame(s.gameId);
  const dpi = activeMouse(s).dpi;
  if (!game || !validCm360(s.cm360) || !validDpi(dpi)) return null;
  const sens = sensFromCm360(game, s.cm360, dpi);
  return isValidPositive(sens) ? sens : null;
}

/** Selects another mouse. cm/360 is unchanged, so the in-game sens changes with the dpi. */
export function switchMouse(s: Settings, mouseId: string): Settings {
  return s.mice.some((m) => m.id === mouseId) ? { ...s, activeMouseId: mouseId } : s;
}

export function addMouse(s: Settings, name: string, dpi: number): Settings {
  if (!validDpi(dpi)) return s;
  let n = s.mice.length + 1;
  while (s.mice.some((m) => m.id === `mouse-${n}`)) n++;
  const profile: MouseProfile = { id: `mouse-${n}`, name: name.trim() || 'mouse', dpi };
  return { ...s, mice: [...s.mice, profile] };
}

/** A mouse's name as shown: the sentence-case default, exactly `Mouse`, is shown as `mouse` (stored names are never rewritten). */
export function mouseLabel(name: string): string {
  return name === 'Mouse' ? 'mouse' : name;
}

export function removeMouse(s: Settings, mouseId: string): Settings {
  if (s.mice.length <= 1 || !s.mice.some((m) => m.id === mouseId)) return s;
  const mice = s.mice.filter((m) => m.id !== mouseId);
  return { ...s, mice, activeMouseId: s.activeMouseId === mouseId ? mice[0].id : s.activeMouseId };
}

export function setDpi(s: Settings, mouseId: string, dpi: number): Settings {
  if (!validDpi(dpi)) return s;
  return { ...s, mice: s.mice.map((m) => (m.id === mouseId ? { ...m, dpi } : m)) };
}

export function renameMouse(s: Settings, mouseId: string, name: string): Settings {
  return { ...s, mice: s.mice.map((m) => (m.id === mouseId ? { ...m, name: name.trim() || 'mouse' } : m)) };
}

export function setVolume(s: Settings, volume: number): Settings {
  return inRange(volume, VOLUME_MIN, VOLUME_MAX) ? { ...s, sound: { ...s.sound, volume } } : s;
}

type TargetSettings = DisplaySettings['target'];
type MapSettings = DisplaySettings['map'];
export type MapColour = 'walls' | 'floor' | 'grid' | 'accent';

export const withTarget = (s: Settings, target: Partial<TargetSettings>): Settings => ({ ...s, display: { ...s.display, target: { ...s.display.target, ...target } } });

export const withMap = (s: Settings, map: Partial<MapSettings>): Settings => ({ ...s, display: { ...s.display, map: { ...s.display.map, ...map } } });

/**
 * Picks a colour blind mode and sets the target colour to that mode's. Picking `none` brings back the
 * default red only while the colour is still the previous mode's; a colour the player chose is kept.
 * Picking the mode already on changes nothing.
 */
export function setColourBlind(s: Settings, m: ColourBlind): Settings {
  const prev = s.display.colourBlind;
  if (m === prev) return s;
  let colour = s.display.target.colour;
  if (m !== 'none') colour = MODE_TARGET[m];
  else if (prev !== 'none' && colour === MODE_TARGET[prev]) colour = DEFAULT_DISPLAY.target.colour;
  const next = withTarget(s, { colour });
  return { ...next, display: { ...next.display, colourBlind: m } };
}

/** Every display setting back to its default; nothing else changes. */
export function resetDisplay(s: Settings): Settings {
  return { ...s, display: structuredClone(DEFAULT_DISPLAY) };
}

/** Colours are kept as lowercase #rrggbb, the only form the renderer reads; anything else is ignored. */
export function setTargetColour(s: Settings, hex: string): Settings {
  return isHex(hex) ? withTarget(s, { colour: hex.toLowerCase() }) : s;
}

export function setOutlineColour(s: Settings, hex: string): Settings {
  return isHex(hex) ? withTarget(s, { outline: { ...s.display.target.outline, colour: hex.toLowerCase() } }) : s;
}

export function setOutlineWidth(s: Settings, width: number): Settings {
  return Number.isInteger(width) && width >= 1 && width <= 4 ? withTarget(s, { outline: { ...s.display.target.outline, width } }) : s;
}

/** Picks a map theme: the custom map colours are cleared, so the room looks like the theme. */
export function setMapTheme(s: Settings, theme: MapTheme): Settings {
  return withMap(s, { theme, walls: null, floor: null, grid: null, accent: null });
}

/** A custom map colour, or null to follow the theme's. */
export function setMapColour(s: Settings, key: MapColour, hex: string | null): Settings {
  if (hex === null) return withMap(s, { [key]: null });
  return isHex(hex) ? withMap(s, { [key]: hex.toLowerCase() }) : s;
}

/** The radio an arrow key moves to from radio `i` of `n` (a radio group's keys): down and right the next, up and left the one before, wrapping; null for any other key. */
export function radioStep(key: string, i: number, n: number): number | null {
  if (n <= 0) return null;
  if (key === 'ArrowDown' || key === 'ArrowRight') return (i + 1) % n;
  if (key === 'ArrowUp' || key === 'ArrowLeft') return (i - 1 + n) % n;
  return null;
}
