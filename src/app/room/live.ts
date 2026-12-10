// The live sidebar's DOM budget: its rows are written at most every LIVE_DOM_MS, and only when they
// changed, whatever the frame loop and the bus deliver in between.

import { formatScoreFigure } from '../../game/setup';
import { LIVE_DOM_MS } from '../../rooms/constants';
import type { DrillId } from '../../sim';
import type { LiveRow } from './logic';

/** Holds the last rows written; `take` answers the next rows to write, or null. */
export class LiveBatch<T> {
  private shown: T | null = null;
  private at = -Infinity;

  constructor(
    private readonly same: (a: T, b: T) => boolean,
    private readonly ms = LIVE_DOM_MS,
  ) {}

  /** `next` when it differs from the rows last written and at least `ms` has passed since that write (`now`, ms); else null. */
  take(next: T, now: number): T | null {
    if (this.shown !== null && this.same(this.shown, next)) return null;
    if (now - this.at < this.ms) return null;
    this.shown = next;
    this.at = now;
    return next;
  }
}

/** The rows draw the same: order, places, scores, gaps, tags. */
export function sameRows(a: readonly LiveRow[], b: readonly LiveRow[]): boolean {
  if (a.length !== b.length) return false;
  return a.every((r, i) => {
    const o = b[i];
    return r.userId === o.userId && r.place === o.place && r.score === o.score && r.gap === o.gap && r.disconnected === o.disconnected && r.me === o.me && r.handle === o.handle;
  });
}

/**
 * A score's figure (formatScoreFigure) as whole integers, for the sidebar's CSS counters that ease
 * from one value to the next: points whole; flicks with 2 decimals, tracking with 1.
 */
export function scoreParts(drill: DrillId, score: number): { whole: number; frac: number | null; digits: number } {
  const fig = formatScoreFigure(drill, score);
  const [w, f] = fig.split('.');
  return { whole: Number(w), frac: f === undefined ? null : Number(f), digits: f === undefined ? 0 : f.length };
}
