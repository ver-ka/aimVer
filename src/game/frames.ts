/** Width of one histogram bin, in ms. */
export const FRAME_BIN_MS = 0.05;
/** Bins from 0 to 100 ms; one more bin holds longer intervals. */
export const FRAME_BINS = 2000;

/** What `FrameStats.read` fills. */
export interface FrameReadout {
  /** Intervals recorded. */
  frames: number;
  fps: number;
  /** 1000 over the 99th-percentile interval. */
  low1Fps: number;
  /** The longest interval, ms. */
  worstMs: number;
  /** 1000 over the 10th-percentile interval: the display's own rate. */
  refreshHz: number;
  /** Display intervals skipped. */
  dropped: number;
  /** The mean callback time, ms. */
  scriptMs: number;
}

/** A readout of zeros, to pass to `read`. */
export function frameReadout(): FrameReadout {
  return { frames: 0, fps: 0, low1Fps: 0, worstMs: 0, refreshHz: 0, dropped: 0, scriptMs: 0 };
}

/** A drop is an interval of at least this many display intervals. */
const DROP_AT = 1.5;

/**
 * One session's frame intervals, in a histogram made once. `frame` and `work` allocate nothing and
 * never scan it; `read` does, when the overlay polls.
 */
export class FrameStats {
  private readonly hist = new Uint32Array(FRAME_BINS + 1);
  private last = 0;
  private seen = false;
  private count = 0;
  private sum = 0;
  private worst = 0;
  /** Sum of the intervals in the overflow bin. */
  private overSum = 0;
  private workSum = 0;
  private workCount = 0;

  reset(): void {
    this.hist.fill(0);
    this.seen = false;
    this.last = 0;
    this.count = 0;
    this.sum = 0;
    this.worst = 0;
    this.overSum = 0;
    this.workSum = 0;
    this.workCount = 0;
  }

  /** First thing in a loop callback, with its rAF timestamp. */
  frame(ts: number): void {
    if (!this.seen) {
      this.seen = true;
      this.last = ts;
      return;
    }
    const dt = ts > this.last ? ts - this.last : 0;
    this.last = ts;
    const bin = Math.floor(dt / FRAME_BIN_MS);
    if (bin >= FRAME_BINS) {
      this.hist[FRAME_BINS]++;
      this.overSum += dt;
    } else this.hist[bin]++;
    this.count++;
    this.sum += dt;
    if (dt > this.worst) this.worst = dt;
  }

  /** Last thing in the callback, with the callback's own time. */
  work(ms: number): void {
    this.workSum += ms;
    this.workCount++;
  }

  /** Fills `out`; false (and `out` untouched) before the first interval. */
  read(out: FrameReadout): boolean {
    const n = this.count;
    if (n === 0) return false;
    const p99 = this.percentile(Math.ceil(0.99 * n));
    const p10 = this.percentile(Math.ceil(0.1 * n));
    out.frames = n;
    out.fps = this.sum > 0 ? (1000 * n) / this.sum : 0;
    out.low1Fps = p99 > 0 ? 1000 / p99 : 0;
    out.worstMs = this.worst;
    out.refreshHz = p10 > 0 ? 1000 / p10 : 0;
    out.dropped = p10 > 0 ? this.drops(p10) : 0;
    out.scriptMs = this.workCount > 0 ? this.workSum / this.workCount : 0;
    return true;
  }

  /** The interval the `rank`th shortest falls in: its bin's upper edge, or the longest interval in the overflow bin. */
  private percentile(rank: number): number {
    let seen = 0;
    for (let i = 0; i < FRAME_BINS; i++) {
      seen += this.hist[i];
      if (seen >= rank) return (i + 1) * FRAME_BIN_MS;
    }
    return this.worst;
  }

  /** Display intervals skipped: round(interval / refresh) - 1 for each interval of at least DROP_AT of them. */
  private drops(refresh: number): number {
    let dropped = 0;
    const first = Math.floor((DROP_AT * refresh) / FRAME_BIN_MS);
    for (let i = first; i < FRAME_BINS; i++) {
      const c = this.hist[i];
      if (c === 0) continue;
      const mid = (i + 0.5) * FRAME_BIN_MS;
      if (mid < DROP_AT * refresh) continue;
      dropped += c * (Math.round(mid / refresh) - 1);
    }
    const over = this.hist[FRAME_BINS];
    if (over > 0) dropped += Math.round(this.overSum / refresh) - over;
    return dropped;
  }
}
