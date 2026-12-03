import type { DrillId } from '../sim';

export const RATING_VERSION = 1;

const clamp100 = (v: number): number => (Number.isFinite(v) ? Math.min(100, Math.max(0, v)) : 0);

/**
 * 0..100 from a step's raw score; bad input rates 0. Clusters' points already weigh speed (they drain
 * with time), so they are rated directly: 1000 (a clean clear of the defaults in about 45 s) is 50.
 */
export function stepRating(drill: DrillId, score: number, plannedMs: number): number {
  if (typeof score !== 'number' || !Number.isFinite(score) || score < 0) return 0;
  switch (drill) {
    case 'tracking':
      return clamp100(score);
    case 'clusters':
      return clamp100(100 / (1 + 1000 / score));
    case 'flicks':
      return clamp100(100 / (1 + 4 / score));
    default: {
      if (typeof plannedMs !== 'number' || !Number.isFinite(plannedMs) || plannedMs <= 0) return 0;
      const rate = score / (plannedMs / 1000);
      return clamp100(100 / (1 + 250 / rate));
    }
  }
}

/** Duration-weighted mean of the step ratings, 0..100; 0 for an empty list. */
export function playlistTotal(steps: readonly { rating: number; plannedMs: number }[]): number {
  let sum = 0;
  let weight = 0;
  for (const s of steps) {
    if (!Number.isFinite(s.plannedMs) || s.plannedMs <= 0) continue;
    // A step with no usable rating still carries its planned duration, as 0.
    sum += (Number.isFinite(s.rating) ? s.rating : 0) * s.plannedMs;
    weight += s.plannedMs;
  }
  return weight > 0 ? clamp100(sum / weight) : 0;
}
