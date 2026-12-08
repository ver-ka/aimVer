// The Server-Timing header of POST /api/runs (the leaderboard refresh design, "Measure first"): how
// long each phase of a submission took on the server, so a slow one can be told from a slow network.

/** Each phase's time, summed, in the order first timed; `header` adds the total since construction. */
export class Timings {
  private readonly start: number;
  private readonly parts = new Map<string, number>();

  constructor(private readonly clock: () => number = () => performance.now()) {
    this.start = clock();
  }

  /** `f`, its time added to `name` whether it answers or throws. */
  async time<T>(name: string, f: () => Promise<T>): Promise<T> {
    const t0 = this.clock();
    try {
      return await f();
    } finally {
      this.parts.set(name, (this.parts.get(name) ?? 0) + this.clock() - t0);
    }
  }

  /** `guard;dur=1.2, replay;dur=40, …, total;dur=80`: milliseconds to a tenth. */
  header(): string {
    const dur = (ms: number) => `${Math.round(ms * 10) / 10}`;
    return [...this.parts, ['total', this.clock() - this.start] as const].map(([name, ms]) => `${name};dur=${dur(ms)}`).join(', ');
  }
}
