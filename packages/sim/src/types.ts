// Shared record types. These match the data model in the spec so that a
// local-first record is already in the shape the server will eventually
// want — no migration required when accounts land in phase 4.

export const SCHEMA_VERSION = 1;
export const SIM_VERSION = 1;

export type Direction = "horizontal" | "vertical" | "diagonal";

export type FidelityTier = "A" | "B" | "C";

export interface FidelityInfo {
  rawInput: boolean;
  browser: string;
  refreshHz: number;
  frameDropPct: number;
  measuredInputHz: number;
  tier: FidelityTier;
}

export interface SensConfig {
  cm360: number;
  dpi: number;
  fovDeg: number;
  fovType: "horizontal" | "vertical" | "diagonal";
  gameProfile?: string;
}

/** One planned flick trial before it is run. */
export interface TrialSpec {
  index: number;
  thetaDeg: number;
  direction: Direction;
  /** Sign of the offset along that direction's axis (or axes for diagonal). */
  signX: 1 | -1;
  signY: 1 | -1;
  isWarmup: boolean;
}

export type DiscardReason =
  | "reaction_too_fast"
  | "reaction_too_slow"
  | "early_movement"
  | "no_response";

/** A single raw input sample captured during a trial. */
export interface InputSample {
  /** ms, high-resolution timestamp relative to trial start */
  t: number;
  /** raw device movement delta, X (device counts or px depending on provider) */
  dx: number;
  dy: number;
}

/** Result of running one trial. */
export interface TrialResult {
  spec: TrialSpec;
  spawnT: number;
  samples: InputSample[];
  clickT: number | null;
  discarded: DiscardReason | null;
  reactionTimeMs: number | null;
}

export interface RunMetrics {
  recommendedCm360: number;
  ciLow: number;
  ciHigh: number;
  /** gain-ratio CI bounds (unitless), before scaling by currentCm360 */
  kCiLow: number;
  kCiHigh: number;
  medianGain: number;
  kByTheta: { thetaDeg: number; medianK: number; n: number }[];
  directional: { direction: Direction; medianK: number; n: number }[];
  risingWithDistance: boolean;
  directionalAsymmetry: boolean;
  accelerationDetected: boolean;
  accelerationSlope: number | null;
}

export interface Run {
  id: string;
  createdAt: number;
  schemaVersion: number;
  clientVersion: string;
  simVersion: number;
  configHash: string;
  seed: string;
  sens: SensConfig;
  trials: TrialResult[];
  metrics: RunMetrics | null;
  fidelity: FidelityInfo;
}
