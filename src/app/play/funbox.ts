// The funbox: any drill played with one twist, as local practice. A funbox run is never ranked: it
// takes no ticket, goes to no board, and its summary carries its twist, so it never counts toward a
// plain best. The play page reads it from its own URL (`?twist=tiny&len=30`); the picker at /funbox
// builds that URL and remembers the last pick.

import { isTwistId, TWIST_IDS, TWIST_NAME, twistRules, twistsFor, type TwistId } from '../../daily/twists';
import { isDrill } from '../../game/setup';
import { CLUSTERS_CAP_MS, type DrillId, type RunConfig } from '../../sim';
import { drillName } from '../copy';
import { runLabel } from './result/stats';

export interface Funbox {
  twist: TwistId;
  durationMs: number;
}

/** The lengths a funbox run may take, as the home page offers them; clusters always runs to its cap. */
export const FUNBOX_LENGTHS: readonly number[] = [15000, 30000, 60000];

const lengthOf = (drill: DrillId, ms: number): number => (drill === 'clusters' ? CLUSTERS_CAP_MS : ms);

/**
 * The funbox in a play page's query, or null for a plain run: `twist` must be one the drill takes
 * (twistsFor), spelled exactly; `len` is 15, 30 or 60 seconds, else `fallbackMs`. Clusters ignores `len`.
 */
export function funboxOf(search: string, drill: DrillId, fallbackMs: number): Funbox | null {
  const q = new URLSearchParams(search);
  const twist = q.get('twist');
  if (!isTwistId(twist) || !twistsFor(drill).includes(twist)) return null;
  const len = q.get('len');
  const ms = len !== null && /^\d+$/.test(len) ? Number(len) * 1000 : NaN;
  return { twist, durationMs: lengthOf(drill, FUNBOX_LENGTHS.includes(ms) ? ms : fallbackMs) };
}

/** The play page's URL for a funbox run: `/play/gridshot?twist=tiny&len=30`, clusters without `len`. */
export function funboxHref(drill: DrillId, twist: TwistId, durationMs: number): string {
  const len = drill === 'clusters' ? '' : `&len=${Math.round(durationMs / 1000)}`;
  return `/play/${drill}?twist=${twist}${len}`;
}

/** `base` with the twist's rules: `modifiers` and `variant` only when the twist sets them (the flashlight sets neither). */
export function funboxConfig(f: Funbox, base: RunConfig): RunConfig {
  return { ...base, ...twistRules(f.twist) };
}

/** The flashlight's lit half-angle, in degrees, with no streak. */
export const FLASHLIGHT_DEG = 6;
/** The flashlight's outer edge (fully dark) over its lit radius. */
export const FLASHLIGHT_EDGE = 1.4;
/** The lit radius at a full streak, over its radius with none (the combo flashlight's floor). */
export const FLASHLIGHT_MIN = 0.55;
/** The hit streak at which the lit circle reaches its floor. */
export const FLASHLIGHT_STREAK = 20;

/**
 * The lit radius over half the view's height, for a vertical field of view: the circle covers
 * FLASHLIGHT_DEG of the view around the crosshair whatever the fov.
 */
export function flashlightScale(vfovDeg: number): number {
  const rad = Math.PI / 180;
  return Math.tan(FLASHLIGHT_DEG * rad) / Math.tan((vfovDeg / 2) * rad);
}

/** The combo flashlight: 1 with no streak, closing in evenly with each hit to FLASHLIGHT_MIN at FLASHLIGHT_STREAK. */
export function comboScale(streak: number): number {
  const n = Math.min(Math.max(streak, 0), FLASHLIGHT_STREAK);
  return 1 - ((1 - FLASHLIGHT_MIN) * n) / FLASHLIGHT_STREAK;
}

/** Each twist in one line, for the picker. */
export const TWIST_NOTE: Record<TwistId, string> = {
  shrinking: 'targets shrink away while they wait',
  moving: 'targets drift while you aim',
  short: 'each target leaves after 1.2 s',
  sudden: 'the first miss ends it',
  tiny: 'targets at 60% of their size',
  mirrored: 'move right to turn left',
  flashlight: 'only the crosshair is lit, tighter on a streak',
};

/** A twist's line for a drill: tracking has no hits, so its flashlight never closes in and says so. */
export function twistNote(t: TwistId, drill: DrillId): string {
  return t === 'flashlight' && drill === 'tracking' ? 'only the crosshair is lit' : TWIST_NOTE[t];
}

/** The last pick on the picker, in localStorage. */
export const FUNBOX_KEY = 'aimver.funbox.v1';

export interface FunboxPick {
  drill: DrillId;
  durationMs: number;
  twist: TwistId;
}

/** The last pick, or null when there is none, it no longer fits (a twist the drill does not take), or storage cannot be read. */
export function readPick(): FunboxPick | null {
  try {
    const raw = localStorage.getItem(FUNBOX_KEY);
    if (raw === null) return null;
    const v: unknown = JSON.parse(raw);
    if (v === null || typeof v !== 'object' || Array.isArray(v)) return null;
    const { drill, durationMs, twist } = v as Record<string, unknown>;
    if (typeof drill !== 'string' || !isDrill(drill) || !isTwistId(twist) || !twistsFor(drill).includes(twist)) return null;
    if (typeof durationMs !== 'number' || durationMs !== lengthOf(drill, durationMs) || !(drill === 'clusters' || FUNBOX_LENGTHS.includes(durationMs))) return null;
    return { drill, durationMs, twist };
  } catch {
    return null;
  }
}

/** Remembers the pick; a refused write is ignored. */
export function savePick(p: FunboxPick): void {
  try {
    localStorage.setItem(FUNBOX_KEY, JSON.stringify({ drill: p.drill, durationMs: p.durationMs, twist: p.twist }));
  } catch {
    // the picker opens on its defaults next time
  }
}

/** `tiny targets · gridshot 30 s`; clusters reads `150 kills`. */
export function pickLabel(p: FunboxPick): string {
  return `${TWIST_NAME[p.twist]} · ${drillName(p.drill)} ${runLabel(p.drill, p.durationMs)}`;
}

/** How many twists the funbox has, for the home card before a first pick. */
export const TWIST_COUNT = TWIST_IDS.length;
