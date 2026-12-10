// Server clock from state reads: keep the offset of the read with the shortest round trip, unless a
// newer read shows the clocks have moved apart since (one of them jumped).

/** Reads kept for the offset. */
export const CLOCK_SAMPLES = 5;

/**
 * Beyond the two reads' round trips, how far a new read's offset may differ from a kept one before
 * they cannot both be right: the server's clock or this device's jumped, and the kept read goes.
 */
export const CLOCK_JUMP_MS = 1000;

/** A read whose round trip is negative or longer than this (the device's clock stepped during it) is ignored. */
export const CLOCK_RTT_MAX = 30_000;

interface Sample { offset: number; rtt: number }

export class ClockSync {
  private samples: Sample[] = [];

  /** `sentAt` and `receivedAt` are on `Date.now()`'s clock. */
  sample(serverNow: number, sentAt: number, receivedAt: number): void {
    const rtt = receivedAt - sentAt;
    if (!(rtt >= 0 && rtt <= CLOCK_RTT_MAX)) return;
    const s = { offset: serverNow + rtt / 2 - receivedAt, rtt };
    // A read is off by at most its round trip; two that differ by more than both, plus a margin, saw
    // different clocks: the newer one is the clock as it is now.
    this.samples = this.samples.filter((k) => Math.abs(k.offset - s.offset) <= k.rtt + s.rtt + CLOCK_JUMP_MS);
    this.samples.push(s);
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
