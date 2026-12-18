// A room's settings: what the host picks, resolved to the round config every member plays.

import { decodePreset, codeRules, repairName, repairStep, type Step } from '../preset';
import { isTwistId, twistRules, twistsFor, type TwistId } from '../daily/twists';
import { ARCADE_DRILLS, CLASSIC_DRILLS, CLUSTERS_CAP_MS, RULES_VERSION, resolveParams, type ArcadeRound, type ArcadeWin, type DrillId, type RunConfig } from '../sim';

export type RoomMatch = 'one' | 'ft3';

export type RoomDrill = { kind: 'builtin'; drill: DrillId; durationMs: number } | { kind: 'code'; name: string; step: Step };

export interface RoomSettings { drill: RoomDrill; twist: TwistId | null; match: RoomMatch; arcade?: { win: ArcadeWin } }

export type RoundConfig = Pick<RunConfig, 'drill' | 'durationMs' | 'params' | 'modifiers' | 'variant'> & { arcade?: ArcadeRound };

/** What the room row holds. `config.durationMs` is the round's length for the deadline. */
export interface StoredRoomSettings extends RoomSettings { config: RoundConfig }

export type RoomSettingsInput =
  | { drill: DrillId; durationMs: number; twist: TwistId | null; match: RoomMatch; arcade?: { win: ArcadeWin } | null }
  | { code: string; match: RoomMatch };

export const ROOM_LENGTHS = [15000, 30000, 60000] as const;

/** An arcade round's lengths per win condition (a score race's clusters always plays CLUSTERS_CAP_MS). */
export const ARCADE_LENGTHS: Record<ArcadeWin, readonly number[]> = { score: [30000, 60000, 90000], knockout: [60000, 90000, 120000] };

export const ARCADE_DEFAULT_MS: Record<ArcadeWin, number> = { score: 60000, knockout: 90000 };

type BuiltinInput = Extract<RoomSettingsInput, { drill: DrillId }>;

/** One lobby change: the mode, the win condition (arcade only), the drill, or the length. */
export type ArcadeChange = { mode: 'classic' | 'arcade' } | { win: ArcadeWin } | { drill: DrillId } | { durationMs: number };

/**
 * The settings the picker sends after a change, so the rooms' rules hold by construction: a classic drill
 * (a switch drill becomes gridshot); in arcade no twist, built-in drills of the win, lengths of the win (clusters in a score race at its cap), else the win's default.
 * Pure; `resolveRoomSettings` is still the judge (the property test runs every state and change through it).
 */
export function arcadeInput(current: BuiltinInput, change: ArcadeChange): BuiltinInput {
  const win: ArcadeWin | null = 'win' in change ? change.win : 'mode' in change ? (change.mode === 'arcade' ? (current.arcade?.win ?? 'score') : null) : (current.arcade?.win ?? null);
  let drill = 'drill' in change ? change.drill : current.drill;
  // Rooms play only the classic five; arcade, only its win's.
  if (!CLASSIC_DRILLS.includes(drill) || (win !== null && !ARCADE_DRILLS[win].includes(drill))) drill = 'gridshot';
  // clusters' length is its cap, not a pick: leaving clusters takes the new drill's own default
  const wanted = 'durationMs' in change ? change.durationMs : current.drill === 'clusters' && drill !== 'clusters' ? NaN : current.durationMs;
  if (win === null) {
    const durationMs = (ROOM_LENGTHS as readonly number[]).includes(wanted) ? wanted : 30000;
    const twist = current.twist !== null && twistsFor(drill).includes(current.twist) ? current.twist : null;
    return { drill, durationMs, twist, match: current.match, arcade: null };
  }
  const durationMs = drill === 'clusters' ? CLUSTERS_CAP_MS : ARCADE_LENGTHS[win].includes(wanted) ? wanted : ARCADE_DEFAULT_MS[win];
  return { drill, durationMs, twist: null, match: current.match, arcade: { win } };
}

export const DEFAULT_ROOM_SETTINGS: RoomSettingsInput = { drill: 'gridshot', durationMs: 30000, twist: null, match: 'one' };

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const isMatch = (v: unknown): v is RoomMatch => v === 'one' || v === 'ft3';
const isWin = (v: unknown): v is ArcadeWin => v === 'score' || v === 'knockout';
/** Rooms play only the classic five: neither switch drill, built in or from a code. */
const isDrill = (v: unknown): v is DrillId => (CLASSIC_DRILLS as readonly unknown[]).includes(v);

function builtin(drill: unknown, durationMs: unknown, twist: unknown, match: RoomMatch, arcade?: unknown): StoredRoomSettings | null {
  if (!isDrill(drill)) return null;
  let win: ArcadeWin | null = null;
  if (arcade !== undefined && arcade !== null) {
    if (!isObject(arcade) || !isWin(arcade.win)) return null;
    win = arcade.win;
    if (!ARCADE_DRILLS[win].includes(drill) || twist !== null) return null;
  }
  const lengths: readonly unknown[] = win ? ARCADE_LENGTHS[win] : ROOM_LENGTHS;
  // Clusters plays to its count: its length is always its cap, whatever was sent (never in a knockout, which has no clusters).
  if (drill !== 'clusters' && !lengths.includes(durationMs)) return null;
  const ms = drill === 'clusters' ? CLUSTERS_CAP_MS : (durationMs as number);
  if (twist !== null && !(isTwistId(twist) && twistsFor(drill).includes(twist))) return null;
  return {
    drill: { kind: 'builtin', drill, durationMs: ms },
    twist,
    match,
    ...(win && { arcade: { win } }),
    config: { drill, durationMs: ms, params: resolveParams(drill), ...(twist !== null && twistRules(twist)), ...(win && { arcade: { v: 1 as const, win } }) },
  };
}

function fromStep(name: string, step: Step, match: RoomMatch): StoredRoomSettings {
  return {
    drill: { kind: 'code', name, step },
    twist: null,
    match,
    config: { drill: step.drill, durationMs: step.durationMs, params: { ...step.params }, modifiers: { ...step.modifiers } },
  };
}

/**
 * The host's pick resolved for storage: a built-in drill with a room length and a twist it takes, or a
 * custom code of the current rules with one step (`one_drill` for more), either on a classic drill
 * (CLASSIC_DRILLS). Null for anything else.
 */
export function resolveRoomSettings(input: unknown, now: string): StoredRoomSettings | 'one_drill' | null {
  try {
    if (!isObject(input) || !isMatch(input.match)) return null;
    if ('code' in input) {
      if (input.arcade !== undefined && input.arcade !== null) return null;
      const code = input.code;
      if (typeof code !== 'string') return null;
      const preset = decodePreset(code, 'room', now);
      if (!preset || codeRules(code) !== RULES_VERSION) return null;
      if (preset.steps.length > 1) return 'one_drill';
      if (!isDrill(preset.steps[0].drill)) return null;
      return fromStep(preset.name, preset.steps[0], input.match);
    }
    return builtin(input.drill, input.durationMs, input.twist, input.match, input.arcade);
  } catch {
    return null;
  }
}

function deepEqual(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (typeof a !== 'object' || typeof b !== 'object' || a === null || b === null) return false;
  if (Array.isArray(a) !== Array.isArray(b)) return false;
  const ka = Object.keys(a);
  const kb = Object.keys(b);
  if (ka.length !== kb.length) return false;
  return ka.every((k) => Object.prototype.hasOwnProperty.call(b, k) && deepEqual((a as Record<string, unknown>)[k], (b as Record<string, unknown>)[k]));
}

/** A stored value read back from the database: accepted only when its own settings resolve again to the same thing. */
export function storedSettingsOf(v: unknown): StoredRoomSettings | null {
  try {
    if (!isObject(v) || !isMatch(v.match) || !isObject(v.drill)) return null;
    const d = v.drill;
    let again: StoredRoomSettings | null = null;
    if (d.kind === 'builtin') again = builtin(d.drill, d.durationMs, v.twist, v.match, v.arcade);
    else if (d.kind === 'code') {
      if (v.twist !== null || typeof d.name !== 'string' || repairName(d.name) !== d.name) return null;
      const step = repairStep(d.step);
      if (!deepEqual(step, d.step) || !isDrill(step.drill)) return null;
      again = fromStep(d.name, step, v.match);
    }
    return again && deepEqual(again, { drill: v.drill, twist: v.twist, match: v.match, ...(v.arcade !== undefined && { arcade: v.arcade }), config: v.config }) ? again : null;
  } catch {
    return null;
  }
}

/**
 * The run a member plays: the round's config with the shared seed and their own sensitivity. An arcade
 * round also takes the player's seat (slot and roster size), and throws without one.
 */
export function roundRunConfig(c: RoundConfig, seed: number, degPerCount: number, seat?: { slot: number; roster: number }): RunConfig {
  if (c.arcade && !seat) throw new Error('roundRunConfig: an arcade round needs the player\'s seat');
  const arcade = c.arcade && seat && { ...c.arcade, ...seat };
  return {
    drill: c.drill,
    seed,
    durationMs: c.durationMs,
    degPerCount,
    ...(c.params && { params: { ...c.params } }),
    ...(c.modifiers && { modifiers: { ...c.modifiers } }),
    ...(c.variant && { variant: { ...c.variant } }),
    ...(arcade && { arcade }),
  };
}
