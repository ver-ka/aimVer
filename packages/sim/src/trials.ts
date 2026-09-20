import { createRng, shuffle, type Rng } from "./rng";
import type { Direction, TrialSpec } from "./types";

export const THETAS_DEG = [5, 10, 20, 45, 90, 180] as const;
export const DIRECTIONS: Direction[] = ["horizontal", "vertical", "diagonal"];

export const WARMUP_COUNT = 5;
export const MEASURED_TARGET_COUNT = 5; // TEMP: dropped from 40 for faster manual testing

function randomSign(rng: Rng): 1 | -1 {
  return rng() < 0.5 ? 1 : -1;
}

export function signsForDirection(direction: Direction, rng: Rng): { signX: 1 | -1; signY: 1 | -1 } {
  switch (direction) {
    case "horizontal":
      return { signX: randomSign(rng), signY: 1 };
    case "vertical":
      return { signX: 1, signY: randomSign(rng) };
    case "diagonal":
      return { signX: randomSign(rng), signY: randomSign(rng) };
  }
}

/**
 * Build the full trial sequence for a sens-finder run: 5 discarded warmups
 * at a mid distance, then the measured sweep across theta x direction,
 * randomized and interleaved (never blocked by theta or direction), with
 * repeats to reach roughly 40 measured trials.
 */
export function generateTrialSequence(seed: string): TrialSpec[] {
  const rng = createRng(seed);

  const warmups: TrialSpec[] = [];
  for (let i = 0; i < WARMUP_COUNT; i++) {
    const direction = DIRECTIONS[i % DIRECTIONS.length];
    warmups.push({
      index: i,
      thetaDeg: 20,
      direction,
      ...signsForDirection(direction, rng),
      isWarmup: true,
    });
  }

  const base: Array<{ thetaDeg: number; direction: Direction }> = [];
  for (const thetaDeg of THETAS_DEG) {
    for (const direction of DIRECTIONS) {
      base.push({ thetaDeg, direction });
    }
  }

  const repeats = Math.floor(MEASURED_TARGET_COUNT / base.length);
  let combos = base.flatMap((c) => Array(repeats).fill(c));
  const remainder = MEASURED_TARGET_COUNT - combos.length;
  if (remainder > 0) {
    combos = combos.concat(shuffle(base, rng).slice(0, remainder));
  }
  combos = shuffle(combos, rng);

  const measured: TrialSpec[] = combos.map((c, i) => ({
    index: WARMUP_COUNT + i,
    thetaDeg: c.thetaDeg,
    direction: c.direction,
    ...signsForDirection(c.direction, rng),
    isWarmup: false,
  }));

  return [...warmups, ...measured];
}
