// Server clock from state reads: keep the offset of the read with the shortest round trip.

/** Reads kept for the offset. */
export const CLOCK_SAMPLES = 5;

interface Sample { offset: number; rtt: number }

export class ClockSync {
  private samples: Sample[] = [];

  /** `sentAt` and `receivedAt` are on `Date.now()`'s clock. */
  sample(serverNow: number, sentAt: number, receivedAt: number): void {
    const rtt = receivedAt - sentAt;
    this.samples.push({ offset: serverNow + rtt / 2 - receivedAt, rtt });
    if (this.samples.length > CLOCK_SAMPLES) this.samples.shift();
  }

  offset(): number | null {
    let best: Sample | null = null;
    for (const s of this.samples) if (best === null || s.rtt < best.rtt) best = s;
    return best === null ? null : best.offset;
  }

  now(local: number): number {
    return local + (this.offset() ?? 0);
  }
}
