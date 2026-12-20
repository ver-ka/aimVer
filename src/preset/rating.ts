import { DEFAULT_PARAMS, type ClustersParams, type DrillId } from '../sim';
import { repairStep } from './repair';

export const RATING_VERSION = 1;

const clamp100 = (v: number): number => (Number.isFinite(v) ? Math.min(100, Math.max(0, v)) : 0);

/**
 * The drills rated by their score per second of the step (points a second; the switching drills' kills a
 * second): the rate that rates 50. Four times it rates 80. Switchtrack's (0.33) puts 1.3 kills a second
 * at about 80. Switchflick's (0.5) is provisional: set before any playtest of the hold rules, from the
 * hold time alone (a kill is 0.2 s on a target plus the flick to it); retune it once there are real runs.
 */
const HALF_RATE: Readonly<Record<Exclude<DrillId, 'tracking' | 'clusters' | 'flicks'>, number>> = {
  gridshot: 250,
  precision: 250,
  switchflick: 0.5,
  switchtrack: 0.33,
};

/**
 * 0..100 from a step's raw score; bad input rates 0. Clusters' points already weigh speed (they drain
 * with time) and are capped at 10 a kill, so they are rated as a share of that cap, 10 x `total`
 * (the step's kill count): 100 is every kill at once, 50 half the cap.
 */
export function stepRating(drill: DrillId, score: number, plannedMs: number, total: number = DEFAULT_PARAMS.clusters.total): number {
  if (typeof score !== 'number' || !Number.isFinite(score) || score < 0) return 0;
  switch (drill) {
    case 'tracking':
      return clamp100(score);
    case 'clusters':
      if (typeof total !== 'number' || !Number.isFinite(total) || total <= 0) return 0;
      return clamp100((100 * score) / (10 * total));
    case 'flicks':
      return clamp100(100 / (1 + 4 / score));
    default: {
      if (typeof plannedMs !== 'number' || !Number.isFinite(plannedMs) || plannedMs <= 0) return 0;
      const rate = score / (plannedMs / 1000);
      return clamp100(100 / (1 + HALF_RATE[drill] / rate));
    }
  }
}

/**
 * The kill count a step was a race to, for its rating: from its stored params as a stored step loads
 * (first-rules or broken params give the default). Undefined for the other drills.
 */
export function stepTotal(drill: DrillId, params: unknown): number | undefined {
  if (drill !== 'clusters') return undefined;
  const p = repairStep({ drill, params }).params as Partial<ClustersParams>;
  return typeof p.total === 'number' ? p.total : DEFAULT_PARAMS.clusters.total;
}

/** Duration-weighted mean of the step ratings, 0..100; 0 for an empty list. Warm-up steps are skipped. */
export function playlistTotal(steps: readonly { rating: number; plannedMs: number; warmup?: boolean }[]): number {
  let sum = 0;
  let weight = 0;
  for (const s of steps) {
    if (s.warmup) continue;
    if (!Number.isFinite(s.plannedMs) || s.plannedMs <= 0) continue;
    // A step with no usable rating still carries its planned duration, as 0.
    sum += (Number.isFinite(s.rating) ? s.rating : 0) * s.plannedMs;
    weight += s.plannedMs;
  }
  return weight > 0 ? clamp100(sum / weight) : 0;
}
