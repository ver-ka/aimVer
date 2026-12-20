import type { ArcadeConfig } from './arcade/types';
import type { DrillParamsOf } from './params';

export type DrillId = 'gridshot' | 'flicks' | 'precision' | 'tracking' | 'clusters' | 'switchtrack' | 'switchflick';

export const DRILL_IDS: readonly DrillId[] = ['gridshot', 'flicks', 'precision', 'tracking', 'clusters', 'switchtrack', 'switchflick'];

/**
 * The original five drills, in their order: the daily shuffles this list (never DRILL_IDS, so no
 * daily changes), and arcade and rooms offer only these. Frozen: a change re-picks every daily.
 */
export const CLASSIC_DRILLS: readonly DrillId[] = Object.freeze(['gridshot', 'flicks', 'precision', 'tracking', 'clusters'] as DrillId[]);

/** A drill of CLASSIC_DRILLS: the arcade layer's tables are keyed by these. */
export type ClassicDrill = 'gridshot' | 'flicks' | 'precision' | 'tracking' | 'clusters';

export function isClassicDrill(d: DrillId): d is ClassicDrill {
  return CLASSIC_DRILLS.includes(d);
}

/**
 * The rules number of the switching drills alone. A switching run or playlist without it (or with
 * another) is of older rules. RULES_VERSION stays put so no other drill's runs move.
 */
export const SWITCH_RULES = 2;

/** The drills SWITCH_RULES covers. */
export const SWITCH_DRILLS: readonly DrillId[] = ['switchtrack', 'switchflick'];

export function isSwitchDrill(d: DrillId | string): boolean {
  return (SWITCH_DRILLS as readonly string[]).includes(d);
}

/** Bumped whenever a drill's rules change; saved runs only compare within one version. */
export const RULES_VERSION = 5;

export interface Vec3 { x: number; y: number; z: number }

/**
 * Rule changes layered on a clicking drill; null or false is off. Tracking, clusters, switchtrack and
 * switchflick never have any.
 * - lifetimeMs: a target not hit within this is a miss and is replaced.
 * - shrinkTo: a target shrinks over its lifetime to this fraction of its full size.
 * - moveDegPerSec: a target slides side to side around its spawn point at this speed.
 * - suddenDeath: the first miss (a missed click or an expiry) ends the run.
 */
export interface Modifiers { lifetimeMs: number | null; shrinkTo: number | null; moveDegPerSec: number | null; suddenDeath: boolean }

export const NO_MODIFIERS: Modifiers = Object.freeze({ lifetimeMs: null, shrinkTo: null, moveDegPerSec: null, suddenDeath: false });

/**
 * Twists that are not modifiers; null or false is off. Any drill can have them.
 * - sizeMul: every target's radius times this, floored at MIN_TARGET_RADIUS (tiny targets).
 * - mirror: the horizontal turn is reversed, mouse right turns the view left (mirrored aim).
 */
export interface Variant { sizeMul: number | null; mirror: boolean }

export const NO_VARIANT: Variant = Object.freeze({ sizeMul: null, mirror: false });

/**
 * `params` is resolved per field against the drill's defaults and bounds (see `resolveParams`),
 * `modifiers` likewise (see `resolveModifiers`), `variant` likewise (see `resolveVariant`). A config
 * without `variant` (every existing one) has no such key, so its log and hash are unchanged.
 */
export interface RunConfig {
  drill: DrillId;
  seed: number;
  durationMs: number;
  degPerCount: number;
  params?: Partial<DrillParamsOf[DrillId]>;
  modifiers?: Partial<Modifiers>;
  variant?: Partial<Variant>;
  /** Set only on a room's arcade rounds; a run with it is never a board or a daily. */
  arcade?: ArcadeConfig;
}

/** Degrees; pitch is clamped to [-89, 89]. */
export interface Aim { yaw: number; pitch: number }

/** World units. */
export interface Target { id: number; x: number; y: number; z: number; r: number }

export interface RunResult {
  drill: DrillId;
  durationMs: number;
  score: number;
  hits: number;
  shots: number;
  /** 0..1, 0 when shots = 0. */
  accuracy: number;
  /** Flicks, bits/s. */
  throughput?: number;
  /** Tracking, 0..100. */
  onTargetPct?: number;
  /** When the run ended: durationMs unless the drill ended itself early (sudden death, the last clusters kill). */
  endedAtMs: number;
  /**
   * Arcade knockout only (no such key otherwise): the placement the server ranks by, higher is better
   * (Arcade.standing): the knockout time if knocked out, else STANDING_ALIVE plus health in hundredths.
   */
  standing?: number;
}

/** A drill's own part of the result; `Run` adds when the run ended. */
export type DrillResult = Omit<RunResult, 'endedAtMs'>;

export interface DrillLogic {
  targets(): readonly Target[];
  /** True if the click hit. */
  onDown(t: number, aim: Aim): boolean;
  /**
   * The button came up (switchtrack only; Run.up). A drill with a hold reads it from onDown to onUp;
   * every other drill has none and ignores releases.
   */
  onUp?(t: number): void;
  /** Called once per fixed tick. */
  onTick(t: number, aim: Aim): void;
  /** True once the drill has ended itself early; `Run` then stops feeding it. */
  over(): boolean;
  /** The number the HUD shows right now. Must not allocate or change state. */
  liveScore(): number;
  /** Hits and shots so far, expired targets included as shots. Allocation-free, side-effect-free. */
  liveHits(): number;
  liveShots(): number;
  /**
   * Whether the aim was on the target at the latest tick (tracking), or a target took damage on it
   * (switchtrack); only those two have one. Allocation-free, side-effect-free.
   */
  liveOnTarget?(): boolean;
  /** 0..1, the health left on targets()[i] (switchtrack only; 1 after a respawn). Allocation-free, side-effect-free. */
  liveHealth?(i: number): number;
  /** 0..1, the result's accuracy as of the latest tick (switchtrack only: held on a target / held). Allocation-free, side-effect-free. */
  liveAccuracy?(): number;
  /**
   * The id of the target the latest hit hit, set on each hit before the respawn (gridshot, flicks,
   * precision, clusters); the arcade layer looks up gold targets by it. Allocation-free, side-effect-free.
   */
  lastHitId?(): number;
  /** Arcade: the live targets' radii become `mul` times their base radii (tracking, clusters: tiny and big). */
  scale?(mul: number): void;
  result(durationMs: number): DrillResult;
}

export const EYE = { x: 0, y: 2.6, z: 0 } as const;
/**
 * The arena's back wall, which the arena draws from these numbers: the plane z = WALL.z, from the
 * floor (y = 0) to y = WALL.height, |x| <= WALL.halfWidth. Clusters targets are seen wholly against it.
 */
export const WALL = { z: -18, halfWidth: 12, height: 9 } as const;
export const TICK_MS = 2;
