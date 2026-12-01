import type { DrillParamsOf } from './params';

export type DrillId = 'gridshot' | 'flicks' | 'precision' | 'tracking';

export const DRILL_IDS: readonly DrillId[] = ['gridshot', 'flicks', 'precision', 'tracking'];

/** Bumped whenever a drill's rules change; saved runs only compare within one version. */
export const RULES_VERSION = 3;

export interface Vec3 { x: number; y: number; z: number }

/** `params` is resolved per field against the drill's defaults and bounds (see `resolveParams`). */
export interface RunConfig { drill: DrillId; seed: number; durationMs: number; degPerCount: number; params?: Partial<DrillParamsOf[DrillId]> }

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
}

export interface DrillLogic {
  targets(): readonly Target[];
  /** True if the click hit. */
  onDown(t: number, aim: Aim): boolean;
  /** Called once per fixed tick. */
  onTick(t: number, aim: Aim): void;
  /** The number the HUD shows right now. Must not allocate or change state. */
  liveScore(): number;
  result(durationMs: number): RunResult;
}

export const EYE = { x: 0, y: 2.6, z: 0 } as const;
export const TICK_MS = 2;
