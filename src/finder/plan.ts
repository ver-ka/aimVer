import { mulberry32 } from '../sim/rng';

/** Every tested value stays within these, cm/360. */
export const CM360_MIN = 10;
export const CM360_MAX = 120;
/** The centre for a player with no usable cm/360. */
export const DEFAULT_CM360 = 35;
/**
 * Geometric step between neighbouring test values, for every session: a refinement keeps the same
 * spacing and is re-centred on the estimate (a narrow spacing carries little information on curvature).
 * 1.65 since 2026-12-09 (1.35 before): a session spans 7.4x, so the first one usually reaches the
 * player's best. On the simulated players 1.5 and 1.8 both did worse (see the wider spread design).
 */
export const RATIO = 1.65;
/** Test values per session; each is played twice (mirrored order), so a session is 2 x this many blocks. */
export const SENS_COUNT = 5;
export const BLOCKS_PER_SESSION = 2 * SENS_COUNT;
/** Flicks per block, of which the first UNSCORED_FLICKS adapt the player to the block's sens. */
export const BLOCK_FLICKS = 20;
export const UNSCORED_FLICKS = 4;
/** The warm-up at the current cm/360 before the blocks, unscored. */
export const WARMUP_MS = 45000;
/** The countdown between blocks. */
export const BETWEEN_BLOCKS_MS = 3000;

export interface SessionPlan {
  seed: number;
  /** The centre the values were built on, cm/360: the asked centre, moved if needed to keep every value in bounds. */
  centre: number;
  ratio: number;
  /** SENS_COUNT values, cm/360, ascending: centre x ratio^-2 .. ratio^2. */
  values: number[];
  /** BLOCKS_PER_SESSION indices into `values`: a seeded permutation, then the same reversed. */
  order: number[];
  /** One simulation seed per block, in play order. */
  blockSeeds: number[];
  warmupSeed: number;
}

/** What a finished estimate says about where to look next (see `nextPlan`). */
export type NextFrom = { state: 'found' | 'flat'; estimate: number } | { state: 'edge'; edge: 'slower' | 'faster'; edgeCm: number };

/** The current cm/360 when it is a finite positive number, else DEFAULT_CM360. */
export function startCm360(current: unknown): number {
  return typeof current === 'number' && Number.isFinite(current) && current > 0 ? current : DEFAULT_CM360;
}

/**
 * The centre moved, if needed, so the whole set centre x ratio^-2 .. ratio^2 lies in
 * [CM360_MIN, CM360_MAX]. The set moves as one: clamping single values would test one value twice.
 */
export function fitCentre(centre: number, ratio: number): number {
  const half = ratio ** ((SENS_COUNT - 1) / 2);
  const lo = CM360_MIN * half;
  const hi = CM360_MAX / half;
  return centre < lo ? lo : centre > hi ? hi : centre;
}

/** SENS_COUNT cm/360 values, evenly spaced in log around the (fitted) centre, ascending. */
export function sensValues(centre: number, ratio: number): number[] {
  const c = fitCentre(centre, ratio);
  const mid = (SENS_COUNT - 1) / 2;
  const out: number[] = [];
  for (let i = 0; i < SENS_COUNT; i++) out.push(i === mid ? c : c * ratio ** (i - mid));
  return out;
}

/** A seeded Fisher-Yates permutation of 0..count-1, then the same permutation reversed. */
export function blockOrder(seed: number, count = SENS_COUNT): number[] {
  return orderWith(mulberry32(seed), count);
}

function orderWith(rng: () => number, count: number): number[] {
  const p: number[] = [];
  for (let i = 0; i < count; i++) p.push(i);
  for (let i = count - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    const tmp = p[i];
    p[i] = p[j];
    p[j] = tmp;
  }
  return [...p, ...[...p].reverse()];
}

/** A whole session: its values, mirrored order, and seeds, all from `seed`. */
export function planSession(centre: number, ratio: number, seed: number): SessionPlan {
  const rng = mulberry32(seed);
  const order = orderWith(rng, SENS_COUNT);
  const seeds = new Set<number>();
  const draw = (): number => {
    for (;;) {
      const s = Math.floor(rng() * 4294967296);
      if (!seeds.has(s)) {
        seeds.add(s);
        return s;
      }
    }
  };
  const blockSeeds: number[] = [];
  for (let i = 0; i < order.length; i++) blockSeeds.push(draw());
  const warmupSeed = draw();
  return { seed, centre: fitCentre(centre, ratio), ratio, values: sensValues(centre, ratio), order, blockSeeds, warmupSeed };
}

/** The first session: centred on the current cm/360 (or DEFAULT_CM360). */
export function firstPlan(currentCm360: unknown, seed: number): SessionPlan {
  return planSession(startCm360(currentCm360), RATIO, seed);
}

/**
 * A later session: centred on the estimate, or, after an edge result, on the tested value at that edge
 * (the set moves towards the edge). Same RATIO as the first.
 */
export function nextPlan(from: NextFrom, seed: number): SessionPlan {
  return planSession(from.state === 'edge' ? from.edgeCm : from.estimate, RATIO, seed);
}
