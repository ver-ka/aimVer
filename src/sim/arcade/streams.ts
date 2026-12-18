import { mulberry32, mulberry32First } from '../rng';
import type { ClassicDrill } from '../types';
import { GOLD_EVERY, GOLD_TRACK_GAP_MAX_MS, GOLD_TRACK_GAP_MIN_MS, GOLD_TRACK_MS } from './tuning';

/** The stream every player in a round shares: the same gold targets and windows. */
export const sharedSeed = (seed: number): number => (seed ^ 0x27d4eb2f) >>> 0;

/** A stream of one player's own, different for each roster slot. */
export const personalSeed = (seed: number, slot: number): number => (seed ^ 0x85ebca6b ^ Math.imul(slot + 1, 0xc2b2ae35)) >>> 0;

/**
 * Whether target `id` is gold. Stateless, so the answer never depends on the order of asking, and
 * allocation-free (the renderer asks per target per frame). Not for tracking.
 */
export function goldTarget(seed: number, drill: Exclude<ClassicDrill, 'tracking'>, id: number): boolean {
  return mulberry32First((sharedSeed(seed) ^ Math.imul(id, 0x9e3779b1)) >>> 0) < 1 / GOLD_EVERY[drill];
}

/** Tracking's gold windows as [start0, end0, start1, end1, …], each GOLD_TRACK_MS long and ending inside the run. */
export function trackingGoldWindows(seed: number, durationMs: number): Float64Array {
  const rand = mulberry32(sharedSeed(seed));
  const out: number[] = [];
  let at = 0;
  for (;;) {
    const start = at + GOLD_TRACK_GAP_MIN_MS + rand() * (GOLD_TRACK_GAP_MAX_MS - GOLD_TRACK_GAP_MIN_MS);
    const end = start + GOLD_TRACK_MS;
    if (end > durationMs) break;
    out.push(start, end);
    at = end;
  }
  return Float64Array.from(out);
}
