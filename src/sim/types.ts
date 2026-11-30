export type DrillId = 'gridshot' | 'flicks' | 'tracking';

export interface Vec3 { x: number; y: number; z: number }

export interface RunConfig { drill: DrillId; seed: number; durationMs: number; degPerCount: number }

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
  result(durationMs: number): RunResult;
}

export const EYE: Readonly<Vec3> = { x: 0, y: 2.6, z: 0 };
export const TICK_MS = 2;
