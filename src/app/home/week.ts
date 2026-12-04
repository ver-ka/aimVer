import type { BestRow } from '../../account/backend';
import { periodStart, utcDay } from '../../account/periods';
import { isCurrentRun, type RunSummary } from '../../store';
import { bestsAtTime, keyOf } from '../history/logic';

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
   * view's `new best`: current rules and single-drill runs only, the first run on a board included.
   */
  newBests: number;
}

const WEEK_MS = 7 * 86_400_000;

function playedMs(r: RunSummary): number {
  const ms = typeof r.endedAtMs === 'number' && Number.isFinite(r.endedAtMs) ? r.endedAtMs : r.durationMs;
  return Number.isFinite(ms) && ms > 0 ? ms : 0;
}

const oldestFirst = (a: RunSummary, b: RunSummary): number => (a.at < b.at ? -1 : a.at > b.at ? 1 : a.id < b.id ? -1 : a.id > b.id ? 1 : 0);

/** The UTC week (Monday 00:00, as the boards' `this week`) holding `now`, from `runs` in any order. */
export function weekStats(runs: readonly RunSummary[], now: number): WeekStats {
  const start = Date.parse(periodStart('week', new Date(now))!);
  const inWeek = (r: RunSummary): boolean => {
    const t = Date.parse(r.at);
    return t >= start && t < start + WEEK_MS;
  };

  const week = runs.filter(inWeek);
  const byBoard = new Map<string, RunSummary[]>();
  for (const r of [...runs].sort(oldestFirst)) {
    if (r.playlistId !== undefined || !isCurrentRun(r)) continue;
    const k = keyOf(r.drill, r.durationMs);
    const list = byBoard.get(k);
    if (list) list.push(r);
    else byBoard.set(k, [r]);
  }
  let newBests = 0;
  for (const list of byBoard.values()) {
    const { pb } = bestsAtTime(list.map((r) => r.score));
    list.forEach((r, i) => pb[i] && inWeek(r) && newBests++);
  }

  return {
    runs: week.length,
    playedMs: week.reduce((t, r) => t + playedMs(r), 0),
    drills: new Set(week.map((r) => r.drill)).size,
    days: new Set(week.map((r) => utcDay(r.at))).size,
    newBests,
  };
}

/** The player's best placements: the lowest ranks, then the most players on the board; at most `n`. */
export function topPlacements(rows: readonly BestRow[], n = 3): BestRow[] {
  return [...rows].sort((a, b) => a.rank - b.rank || b.total - a.total).slice(0, n);
}
