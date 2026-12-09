import type { BestRow } from '../../account/backend';
import { periodStart, utcDay } from '../../account/periods';
import { isCurrentRun, isPlainRun, type RunSummary } from '../../store';
import { keyOf } from '../history/logic';

// The home page's "your week": numbers from the local history alone, and the best placements from
// the ranks the home cards already read. Pure; no DOM.

export interface WeekStats {
  /** Runs played this week, playlist steps and runs under older rules included. */
  runs: number;
  /** Their played time: each run's end when it ended early (clusters cleared), else its length. */
  playedMs: number;
  /** Distinct drills played this week. */
  drills: number;
  /** Distinct UTC days with a run this week. */
  days: number;
  /**
   * This week's runs that set a best on their board (drill and length) when played, as the result
   * view's `new best`: current rules and plain runs only (no playlist, twist or daily), the first run
   * on a board included.
   */
  newBests: number;
}

const WEEK_MS = 7 * 86_400_000;

function playedMs(r: RunSummary): number {
  const ms = typeof r.endedAtMs === 'number' && Number.isFinite(r.endedAtMs) ? r.endedAtMs : r.durationMs;
  return Number.isFinite(ms) && ms > 0 ? ms : 0;
}

/** Start of the UTC week holding `now`, in epoch milliseconds. */
function weekStartMs(now: number): number {
  return Date.parse(periodStart('week', new Date(now))!);
}

/** When the UTC week holding `now` ends (the next Monday 00:00 UTC), in epoch milliseconds. */
export function nextWeekStart(now: number): number {
  return weekStartMs(now) + WEEK_MS;
}

/** A run that can set a best: a plain run (no playlist, twist, daily or room) under the current rules. */
const counts = (r: RunSummary): boolean => isPlainRun(r) && isCurrentRun(r);

/**
 * The UTC week (Monday 00:00, as the boards' `this week`) holding `now`, from `runs` newest first (as
 * listRuns gives them: by time, then id). New bests are worked out only on the boards played this
 * week; a run dated after `now` (another device's clock ahead) neither counts as one nor raises the bar.
 */
export function weekStats(runs: readonly RunSummary[], now: number): WeekStats {
  const start = weekStartMs(now);
  const end = start + WEEK_MS;
  const time = (r: RunSummary): number => Date.parse(r.at);

  const week = runs.filter((r) => time(r) >= start && time(r) < end);
  const boards = new Set(week.filter(counts).map((r) => keyOf(r.drill, r.durationMs)));
  const best = new Map<string, number>();
  let newBests = 0;
  // Oldest first: the reverse of the list.
  for (let i = runs.length - 1; i >= 0; i--) {
    const r = runs[i];
    const t = time(r);
    if (t > now || !counts(r)) continue;
    const k = keyOf(r.drill, r.durationMs);
    if (!boards.has(k)) continue;
    const bar = best.get(k);
    if (bar !== undefined && r.score <= bar) continue;
    best.set(k, r.score);
    if (t >= start) newBests++;
  }

  return {
    runs: week.length,
    playedMs: week.reduce((sum, r) => sum + playedMs(r), 0),
    drills: new Set(week.map((r) => r.drill)).size,
    days: new Set(week.map((r) => utcDay(r.at))).size,
    newBests,
  };
}

/** The player's best placements: the lowest ranks, then the most players on the board; at most `n`. */
export function topPlacements(rows: readonly BestRow[], n = 3): BestRow[] {
  return [...rows].sort((a, b) => a.rank - b.rank || b.total - a.total).slice(0, n);
}
