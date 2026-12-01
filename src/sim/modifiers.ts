import { MIN_TARGET_RADIUS } from './params';
import { mulberry32 } from './rng';
import { TICK_MS, type Modifiers } from './types';

/**
 * The modifier stream's seed. Modifier draws never come from the drill's generator, so a run
 * with every modifier off draws exactly what it always has.
 */
export const modifierSeed = (seed: number): number => (seed ^ 0x9e3779b9) >>> 0;

/**
 * A moving target crosses its whole range (twice its range either side) in no less than this, so
 * a tight range gives a slow slide rather than a vibration: speed is capped at 10 x range per second
 * (30 deg/s at the full range, which is why MODIFIER_BOUNDS.moveDegPerSec stops at 30).
 */
export const MIN_SWEEP_MS = 200;

/** A shrinking target's radius at `age` of `lifetime` ticks, floored at MIN_TARGET_RADIUS. */
export function shrinkRadius(full: number, shrinkTo: number, age: number, lifetime: number): number {
  const r = full * (1 - ((1 - shrinkTo) * age) / lifetime);
  return r < MIN_TARGET_RADIUS ? MIN_TARGET_RADIUS : r;
}

/**
 * Per-target modifier bookkeeping for a clicking drill with `n` target slots, in storage sized at
 * construction: age in ticks (lifetime and shrink) and yaw offset (move). The drill owns placement;
 * it calls `spawn` whenever a slot gets a new target and `tick` for each slot once per fixed tick
 * while `ticking`, then applies `radius` and `offset` to the target.
 */
export class TargetMods {
  /** Lifetime in whole ticks (at least lifetimeMs), 0 when off. */
  readonly lifetime: number;
  readonly shrinking: boolean;
  readonly moving: boolean;
  readonly suddenDeath: boolean;
  /** True when any slot needs per-tick work. */
  readonly ticking: boolean;
  /** Yaw offset from the spawn point, degrees. */
  readonly offset: Float64Array;
  /** How far either side of its spawn point each slot slides, degrees (moving only). */
  readonly range: Float64Array;
  /** True once a miss has ended the run (sudden death). */
  over = false;

  private readonly shrinkTo: number;
  private readonly step: number;
  /** Per-slot step per tick: `step`, capped by MIN_SWEEP_MS for the slot's range. */
  private readonly stepOf: Float64Array;
  private readonly rng: (() => number) | null;
  private readonly age: Int32Array;
  private readonly dir: Int8Array;

  constructor(mods: Modifiers, seed: number, n: number) {
    this.lifetime = mods.lifetimeMs === null ? 0 : Math.ceil(mods.lifetimeMs / TICK_MS);
    this.shrinking = mods.shrinkTo !== null && this.lifetime > 0;
    this.shrinkTo = mods.shrinkTo ?? 1;
    this.moving = mods.moveDegPerSec !== null;
    this.step = ((mods.moveDegPerSec ?? 0) * TICK_MS) / 1000;
    this.suddenDeath = mods.suddenDeath;
    this.ticking = this.lifetime > 0 || this.moving;
    this.rng = this.moving ? mulberry32(modifierSeed(seed)) : null;
    this.age = new Int32Array(n);
    this.offset = new Float64Array(n);
    this.dir = new Int8Array(n);
    this.range = new Float64Array(n);
    this.stepOf = new Float64Array(n);
  }

  /** Spreads the starting ages of all `n` slots evenly across one lifetime: slot i starts at floor(i * lifetime / n). */
  stagger(): void {
    const n = this.age.length;
    for (let i = 0; i < n; i++) this.age[i] = Math.floor((i * this.lifetime) / n);
  }

  /**
   * Slot `i` has a new target: age 0, offset 0, and when moving a direction from the modifier
   * stream and a yaw range (degrees). A range of 0 does not move.
   */
  spawn(i: number, range: number): void {
    this.age[i] = 0;
    this.offset[i] = 0;
    if (this.rng === null) return;
    this.dir[i] = this.rng() < 0.5 ? -1 : 1;
    this.range[i] = range;
    const cap = (2 * range * TICK_MS) / MIN_SWEEP_MS;
    this.stepOf[i] = this.step < cap ? this.step : cap;
  }

  /** One fixed tick for slot `i`: ages it and moves it, reversing at the edge of its range. True if it expired on this tick. */
  tick(i: number): boolean {
    const age = ++this.age[i];
    if (this.moving) {
      const range = this.range[i];
      const o = this.offset[i] + this.dir[i] * this.stepOf[i];
      if (o >= range) {
        this.offset[i] = range;
        this.dir[i] = -1;
      } else if (o <= -range) {
        this.offset[i] = -range;
        this.dir[i] = 1;
      } else this.offset[i] = o;
    }
    return this.lifetime > 0 && age >= this.lifetime;
  }

  /** Slot `i`'s radius now, from its full radius. */
  radius(i: number, full: number): number {
    return this.shrinking ? shrinkRadius(full, this.shrinkTo, this.age[i], this.lifetime) : full;
  }

  /** A missed click or an expiry: with sudden death, the run is over. */
  miss(): void {
    if (this.suddenDeath) this.over = true;
  }
}
