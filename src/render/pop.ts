/** Hit pop timing: pure, so the renderer's pooled meshes only copy these numbers. */

export const POP_MS = 120;
/** Final size as a multiple of the target radius. */
export const POP_GROWTH = 1.6;
export const POP_OPACITY = 0.9;
export const POP_POOL = 8;

/** Size as a multiple of r at `age` ms: 1 at the hit, easing out to POP_GROWTH at POP_MS. */
export function popScale(age: number): number {
  const k = age <= 0 ? 0 : age >= POP_MS ? 1 : age / POP_MS;
  return 1 + (POP_GROWTH - 1) * (1 - (1 - k) * (1 - k));
}

/** POP_OPACITY at the hit, linearly to 0 at POP_MS; 0 outside [0, POP_MS). */
export function popOpacity(age: number): number {
  if (age < 0 || age >= POP_MS) return 0;
  return POP_OPACITY * (1 - age / POP_MS);
}

/** Start times of a fixed pool of pops (or miss marks, with their own `ms`), claimed round-robin so the oldest is reused first. */
export class PopTimes {
  private readonly start: Float64Array;
  private next = 0;

  constructor(
    readonly size: number,
    readonly ms: number = POP_MS,
  ) {
    this.start = new Float64Array(size).fill(-Infinity);
  }

  /** Starts the next slot at `now` and returns its index. */
  claim(now: number): number {
    const i = this.next;
    this.start[i] = now;
    this.next = i + 1 === this.size ? 0 : i + 1;
    return i;
  }

  /** Ends every slot at once. */
  reset(): void {
    this.start.fill(-Infinity);
  }

  age(i: number, now: number): number {
    return now - this.start[i];
  }

  live(i: number, now: number): boolean {
    const a = now - this.start[i];
    return a >= 0 && a < this.ms;
  }
}
