import { normCounts, turnAim, type Aim } from '../sim';

/**
 * The turn check's state: the aim turned by raw counts exactly as a run turns it (`turnAim`), and
 * the horizontal counts summed since the last reset. Allocation-free after construction.
 */
export class TurnCheck {
  readonly aim: Aim = { yaw: 0, pitch: 0 };
  /** Whole horizontal counts since the last reset, signed (right is positive). */
  counts = 0;

  constructor(
    readonly degPerCount: number,
    readonly dpi: number,
  ) {}

  move(dx: number, dy: number): void {
    this.counts += normCounts(dx);
    turnAim(this.aim, dx, dy, this.degPerCount);
  }

  /** Back to the marker: aim straight ahead, counts zero. */
  reset(): void {
    this.aim.yaw = 0;
    this.aim.pitch = 0;
    this.counts = 0;
  }

  /** Horizontal degrees turned since the reset, signed (right is positive) and unwrapped: 720 after two full turns. */
  turned(): number {
    return 0 - this.aim.yaw;
  }

  /** Centimetres of horizontal mouse travel the counts represent. */
  cm(): number {
    return (this.counts / this.dpi) * 2.54;
  }
}

/** `n` rounded to `digits` decimals as an integer count of that step, with no negative zero. */
export function stepsOf(n: number, digits: number): number {
  const r = Math.round(n * 10 ** digits);
  return r === 0 ? 0 : r;
}

/** `steps` (from stepsOf) as text with `digits` decimals: never "-0.0". */
export function formatSteps(steps: number, digits: number): string {
  return (steps / 10 ** digits).toFixed(digits);
}
