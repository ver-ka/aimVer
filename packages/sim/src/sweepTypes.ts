import type { FidelityInfo, SensConfig, TrialSpec } from "./types";

export interface SweepCandidateDef {
  id: string;
  multiplier: number;
  cm360: number;
}

export interface SweepPlan {
  id: string;
  createdAt: number;
  schemaVersion: number;
  baseCm360: number;
  dpi: number;
  fovDeg: number;
  fovType: SensConfig["fovType"];
  candidates: SweepCandidateDef[];
  planSeed: string;
  sourceRunId: string | null;
  minSessions: number;
  status: "in_progress" | "complete" | "abandoned";
  result: SweepResult | null;
}

export interface SweepTrialPerformance {
  spec: TrialSpec;
  hit: boolean;
  clickT: number | null;
  movementPathDeg: number | null;
  throughputBps: number | null;
  pathEfficiency: number | null;
  score: number;
}

export interface SweepBlockResult {
  blockIndex: number;
  candidateId: string;
  trials: SweepTrialPerformance[];
  hitRate: number;
  medianThroughputBps: number;
  medianPathEfficiency: number;
  meanScore: number;
}

export interface SweepSessionRecord {
  id: string;
  planId: string;
  sessionIndex: number;
  createdAt: number;
  completedAt: number | null;
  /** local YYYY-MM-DD — enforces "separate days" between sessions */
  dayKey: string;
  seed: string;
  /** candidate id per block index */
  blockOrder: string[];
  blocksCompleted: SweepBlockResult[];
  status: "in_progress" | "complete" | "abandoned";
  fidelity: FidelityInfo;
}

export interface SweepCandidateAggregate {
  candidateId: string;
  multiplier: number;
  cm360: number;
  n: number;
  medianScore: number;
}

export interface SweepResult {
  computedAt: number;
  sessionsUsed: number;
  candidateAggregates: SweepCandidateAggregate[];
  fit: { a: number; b: number; c: number };
  vertexCm360: number;
  ciLowCm360: number;
  ciHighCm360: number;
  insensitive: boolean;
}
