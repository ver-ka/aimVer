import { createRng, shuffle, type Rng } from "./rng";
import { DIRECTIONS, signsForDirection } from "./trials";
import type { TrialSpec } from "./types";
import type { SweepCandidateDef } from "./sweepTypes";

export const SWEEP_CANDIDATE_MULTIPLIERS = [0.8, 0.9, 1.0, 1.1, 1.25] as const;
export const MIN_SWEEP_SESSIONS = 3;
export const BLOCKS_PER_CANDIDATE_PER_SESSION = 2;
export const TRIALS_PER_BLOCK = 8;
// Narrower than the finder's full sweep (which goes to 5°/180° on purpose,
// to catch arm/wrist transition at the extremes) — the sweep's job is a
// fast, repeatable performance comparison across candidates, not a full
// distance characterization, so blocks stay short and well-behaved.
export const SWEEP_THETAS_DEG = [10, 20, 45, 90] as const;

export function buildCandidates(baseCm360: number): SweepCandidateDef[] {
  return SWEEP_CANDIDATE_MULTIPLIERS.map((multiplier) => ({
    id: multiplier.toFixed(2),
    multiplier,
    cm360: baseCm360 * multiplier,
  }));
}

/** Local YYYY-MM-DD — used to enforce "sessions on separate days" as a simple calendar-day check. */
export function localDayKey(date: Date = new Date()): string {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, "0");
  const d = String(date.getDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

/** Shuffle candidate-slot tokens so no two adjacent blocks share a candidate — "never sequential," concretely. */
export function interleaveBlocks(candidateIds: string[], blocksPerCandidate: number, rng: Rng): string[] {
  const tokens: string[] = [];
  for (const id of candidateIds) {
    for (let i = 0; i < blocksPerCandidate; i++) tokens.push(id);
  }
  const shuffled = shuffle(tokens, rng);
  for (let i = 1; i < shuffled.length; i++) {
    if (shuffled[i] !== shuffled[i - 1]) continue;
    const swapWith = shuffled.findIndex((v, j) => j > i && v !== shuffled[i] && v !== shuffled[i - 1]);
    if (swapWith !== -1) {
      [shuffled[i], shuffled[swapWith]] = [shuffled[swapWith], shuffled[i]];
    }
  }
  return shuffled;
}

function generateBlockTrials(seed: string, count: number): TrialSpec[] {
  const rng = createRng(seed);
  const specs: TrialSpec[] = [];
  for (let i = 0; i < count; i++) {
    const thetaDeg = SWEEP_THETAS_DEG[Math.floor(rng() * SWEEP_THETAS_DEG.length)];
    const direction = DIRECTIONS[Math.floor(rng() * DIRECTIONS.length)];
    specs.push({
      index: i,
      thetaDeg,
      direction,
      ...signsForDirection(direction, rng),
      isWarmup: false,
    });
  }
  return specs;
}

export interface SweepSessionPlan {
  seed: string;
  /** candidate id per block index */
  blockOrder: string[];
  /** trial content per block index, parallel to blockOrder */
  trialsByBlock: TrialSpec[][];
}

/**
 * Plans one sweep session: which candidate plays in each block slot, and
 * what trials each block contains. Content is generated per repetition
 * *slot*, not per candidate, and reused verbatim across whichever
 * candidate lands in that slot — every candidate in a session sees the
 * same target geometry at each repeat position, so score differences are
 * attributable to sensitivity, not to which candidate happened to draw an
 * easier trial mix.
 */
export function generateSweepSessionPlan(
  planSeed: string,
  sessionIndex: number,
  candidates: SweepCandidateDef[],
): SweepSessionPlan {
  const sessionSeed = `${planSeed}:s${sessionIndex}`;
  const rng = createRng(sessionSeed);
  const candidateIds = candidates.map((c) => c.id);
  const blockOrder = interleaveBlocks(candidateIds, BLOCKS_PER_CANDIDATE_PER_SESSION, rng);

  const slotTrials: TrialSpec[][] = [];
  for (let slot = 0; slot < BLOCKS_PER_CANDIDATE_PER_SESSION; slot++) {
    slotTrials.push(generateBlockTrials(`${sessionSeed}:slot${slot}`, TRIALS_PER_BLOCK));
  }

  const seenCount = new Map<string, number>();
  const trialsByBlock: TrialSpec[][] = blockOrder.map((candidateId) => {
    const slot = seenCount.get(candidateId) ?? 0;
    seenCount.set(candidateId, slot + 1);
    return slotTrials[slot];
  });

  return { seed: sessionSeed, blockOrder, trialsByBlock };
}
