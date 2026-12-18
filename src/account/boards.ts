import { CLUSTERS_CAP_MS, type DrillId } from '../sim';

export interface Board {
  drill: DrillId;
  durationMs: number;
}

export const BOARD_LENGTHS = [15000, 30000, 60000] as const;

const TIMED_DRILLS = ['gridshot', 'flicks', 'precision', 'tracking'] as const;

/** The switching drills have the three timed lengths and come after clusters (boards 14..19). */
const SWITCHING_DRILLS = ['switchtrack', 'switchflick'] as const;

export const BOARDS: readonly Board[] = [
  ...TIMED_DRILLS.flatMap((drill) => BOARD_LENGTHS.map((durationMs) => ({ drill, durationMs }))),
  { drill: 'clusters', durationMs: CLUSTERS_CAP_MS },
  ...SWITCHING_DRILLS.flatMap((drill) => BOARD_LENGTHS.map((durationMs) => ({ drill, durationMs }))),
];

export function isBoard(b: { drill: string; durationMs: number }): b is Board {
  return BOARDS.some((x) => x.drill === b.drill && x.durationMs === b.durationMs);
}

/** Clusters ends on a kill count, so its URL segment is that count rather than seconds. */
const CLUSTERS_SEGMENT = '150';

export function boardSegments(b: Board): string[] {
  return [b.drill, b.drill === 'clusters' ? CLUSTERS_SEGMENT : String(b.durationMs / 1000)];
}

/** Reads `[drill, seconds]` from a URL; a missing drill is gridshot, a missing length is `fallbackMs` (clusters has one length). */
export function parseBoard(segments: readonly string[] | undefined, fallbackMs: number): Board | null {
  const [drill = 'gridshot', secs, ...rest] = segments ?? [];
  if (rest.length > 0) return null;
  let durationMs: number;
  if (drill === 'clusters') {
    if (secs !== undefined && secs !== CLUSTERS_SEGMENT) return null;
    durationMs = CLUSTERS_CAP_MS;
  } else if (secs === undefined) durationMs = fallbackMs;
  else if (/^\d+$/.test(secs) && String(Number(secs)) === secs) durationMs = Number(secs) * 1000;
  else return null;
  const board = { drill, durationMs };
  return isBoard(board) ? board : null;
}

export const PAGE_SIZE = 100;

export interface RankableRun {
  userId: string;
  runId: string;
  score: number;
  accuracy: number;
  cm360: number;
  at: string;
  hasLog: boolean;
}

export interface RankedRun extends RankableRun {
  rank: number;
}

function compare(a: RankableRun, b: RankableRun): number {
  if (a.score !== b.score) return b.score - a.score;
  const ta = Date.parse(a.at);
  const tb = Date.parse(b.at);
  if (ta !== tb) return ta - tb;
  return a.runId < b.runId ? -1 : a.runId > b.runId ? 1 : 0;
}

/**
 * One row per player: their best by (score desc, at asc, runId asc), ranked from 1 in that same order.
 * Runs before `since` and runs at or after `until` are left out (a run at `since` counts); either end
 * is open when null.
 */
export function rankRuns(runs: readonly RankableRun[], since: string | null, until: string | null = null): RankedRun[] {
  const sinceMs = since === null ? null : Date.parse(since);
  const untilMs = until === null ? null : Date.parse(until);
  const best = new Map<string, RankableRun>();
  for (const r of runs) {
    const at = Date.parse(r.at);
    if ((sinceMs !== null && at < sinceMs) || (untilMs !== null && at >= untilMs)) continue;
    const cur = best.get(r.userId);
    if (!cur || compare(r, cur) < 0) best.set(r.userId, r);
  }
  return [...best.values()].sort(compare).map((r, i) => ({ ...r, rank: i + 1 }));
}

/** Above this share a placement is no boast: `top n%` is left out (the profile and the boards). */
export const TOP_SHOWN_MAX = 50;

/** The fewest players a board needs before a placement carries a percentile, and before its #1 can hold a run (plausibility.ts holdsOverTop). */
export const PERCENTILE_MIN_TOTAL = 20;

/** The share a placement is in, rounded up (rank 12 of 400 is 3), or null under PERCENTILE_MIN_TOTAL players or off the board. */
export function percentileOf(rank: number, total: number): number | null {
  if (!Number.isInteger(rank) || !Number.isInteger(total)) return null;
  if (total < PERCENTILE_MIN_TOTAL || rank < 1 || rank > total) return null;
  return Math.max(1, Math.ceil((100 * rank) / total));
}

/** `top 3%`, or null without a percentile or past TOP_SHOWN_MAX. */
export function topLabel(rank: number, total: number): string | null {
  const p = percentileOf(rank, total);
  return p === null || p > TOP_SHOWN_MAX ? null : `top ${p}%`;
}
