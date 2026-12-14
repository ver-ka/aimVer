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

/** Whether the shown score eases to its new value: a whole one only (whole and fraction counters would ease apart). */
export function scoreEases(parts: { frac: number | null }): boolean {
  return parts.frac === null;
}

/**
 * The run's compact live standing, for the HUD's row during one's own run: the place of n, then the
 * gap to the leader when behind (`2 / 4 · −120`, liveRows' gap) or to second place when leading
 * (`1 / 4 · +300`); no gap when level at the top or alone. Empty when the viewer is not on the rows.
 */
export function liveLine(rows: readonly LiveRow[], drill: DrillId): string {
  const mine = rows.find((r) => r.me);
  if (mine === undefined) return '';
  const head = `${mine.place} / ${rows.length}`;
  if (mine.gap !== null) return `${head} · ${mine.gap}`;
  const second = rows.filter((r) => !r.me).reduce((n, r) => Math.max(n, r.score), -Infinity);
  return second === -Infinity || mine.score <= second ? head : `${head} · +${formatScoreFigure(drill, mine.score - second)}`;
}

/** The viewer's `live standings` toggle (the HUD's live place during one's own run), on by default. */
export const LIVE_KEY = 'aimver.room.live';

export function readLiveShown(): boolean {
  try {
    return localStorage.getItem(LIVE_KEY) !== '0';
  } catch {
    return true;
  }
}

export function writeLiveShown(on: boolean): void {
  try {
    localStorage.setItem(LIVE_KEY, on ? '1' : '0');
  } catch {
    // no storage: kept for this page only
  }
}

/**
 * The bottom of the HUD's row at 1440 × 900, in px from the top of the view: the band the solo HUD
 * already occupies (top 16 px, an 11 px label line, a 22 px number). The room's live place sits in
 * that row; e2e/rooms-round.spec.ts measures both against this bound.
 */
export const HUD_BAND_PX = 60;

/**
 * The arcade bottom band's reach at 1440 × 900, in px up from the bottom of the view: its 16 px offset
 * and its height (at most 44). bottomBand.test.ts keeps it below the lowest spawnable target.
 */
export const BOTTOM_BAND_PX = 60;
