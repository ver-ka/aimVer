// The daily's board and streak rules over the fake's state, as supabase/migrations/20261204000021_daily.sql
// has them (daily_window, daily_best, daily_streak): the fake's server store (server.ts) and its reads share them.

import { DAILY_DAYS_SPAN, type DailyDay } from '../backend';
import { rankRuns, type RankedRun } from '../boards';
import { streakOf, type DailyStreak } from '../../daily/streak';
import { shown, type FakeDaily, type FakeRun, type FakeState } from './state';

/** The daily row's run, when it counts for the daily: stored, not hidden, and unverified (a daily run is never a verified one). */
function dailyRun(s: FakeState, d: FakeDaily): FakeRun | undefined {
  return s.runs.find((r) => r.userId === d.userId && r.summary.id === d.runId && !r.hidden && !r.verified);
}

/** The rows of daily `day` that may rank: not held, their run counting, of a player who is shown. */
function boardRows(s: FakeState, day: number): FakeDaily[] {
  const players = shown(s);
  return (s.daily ?? []).filter((d) => d.day === day && !d.held && players.has(d.userId) && dailyRun(s, d) !== undefined);
}

/** The daily board of `day` (daily_window): each shown player's best row, ranked by score, then the earliest, then the run id. */
export function dailyRanked(s: FakeState, day: number): RankedRun[] {
  return rankRuns(
    boardRows(s, day).map((d) => ({ userId: d.userId, runId: d.runId, score: d.score, accuracy: d.accuracy, cm360: d.cm360, at: d.at, hasLog: false })),
    null,
  );
}

/** The player's best score of daily `day` (daily_best): rows not held whose run counts; null for none. */
export function dailyBestFor(s: FakeState, userId: string, day: number): number | null {
  const scores = (s.daily ?? []).filter((d) => d.userId === userId && d.day === day && !d.held && dailyRun(s, d) !== undefined).map((d) => d.score);
  return scores.length ? Math.max(...scores) : null;
}

/** The player's streak (daily_streak): the days of their rows whose run is not hidden, held ones included; none for a player not shown. */
export function dailyStreakFor(s: FakeState, userId: string): DailyStreak {
  if (!shown(s).has(userId)) return streakOf([]);
  const days = (s.daily ?? []).filter((d) => d.userId === userId && s.runs.some((r) => r.userId === userId && r.summary.id === d.runId && !r.hidden)).map((d) => d.day);
  return streakOf(days);
}

/**
 * The days of `from` to `to` (DAILY_DAYS_SPAN at most) the player played (daily_days): the streak's days, each with its rank on
 * that board, or nulls when none ranks. The signed-in caller's own alone: another player's id, or no session, has none.
 */
export function dailyDaysFor(s: FakeState, userId: string, from: number, to: number): DailyDay[] {
  if (s.session !== userId || !shown(s).has(userId)) return [];
  const last = Math.min(to, from + DAILY_DAYS_SPAN - 1);
  const days = new Set(
    (s.daily ?? [])
      .filter((d) => d.userId === userId && d.day >= from && d.day <= last && s.runs.some((r) => r.userId === userId && r.summary.id === d.runId && !r.hidden))
      .map((d) => d.day),
  );
  return [...days]
    .sort((a, b) => a - b)
    .map((day) => {
      const all = dailyRanked(s, day);
      const own = all.find((r) => r.userId === userId);
      return own ? { day, rank: own.rank, total: all.length } : { day, rank: null, total: null };
    });
}
