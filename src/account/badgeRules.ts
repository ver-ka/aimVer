// The award rules, pure: which badges a player's runs and account earn, and which a board rank
// earns. The SQL award functions (supabase/migrations/20261204000020_badges.sql) and the fake backend
// apply the same rules; BADGE_CASES (badgeCases.ts) runs on both.

import { DRILL_IDS, type DrillId } from '../sim';
import { BETA_BEFORE, PERFECT_BOARDS, RUNS_TIERS, STREAK_TIERS, TIME_TIERS, sortBadges, type BadgeId } from './badges';
import { BOARDS, type Board } from './boards';
import type { FakeRun } from './fake/state';

/** What the rules read of a run, as the runs table holds it. */
export interface RuleRun {
  id: string;
  at: string;
  drill: DrillId;
  durationMs: number;
  playedMs: number;
  accuracy: number;
  verified: boolean;
  held: boolean;
  hidden: boolean;
}

/** A badge due, with the runs that earn it (empty for a badge outside RUN_BOUND). */
export interface Award { badge: BadgeId; runs: { runId: string; board: Board }[] }

/** A fake run as the rules read it; played time is the database's played_ms (supabase/tests/load.ts). */
export function ruleRunOf(r: FakeRun): RuleRun {
  const s = r.summary;
  return {
    id: s.id,
    at: s.at,
    drill: s.drill,
    durationMs: s.durationMs,
    playedMs: s.endedAtMs ?? s.durationMs,
    accuracy: s.accuracy,
    verified: r.verified,
    held: r.held,
    hidden: r.hidden,
  };
}

const DAY_MS = 86_400_000;

/** The longest run of consecutive days among these UTC `yyyy-mm-dd` days (duplicates count once). */
export function longestStreak(days: readonly string[]): number {
  const nums = [...new Set(days.map((d) => Math.round(Date.parse(`${d}T00:00:00.000Z`) / DAY_MS)))].sort((a, b) => a - b);
  let best = 0;
  let cur = 0;
  for (let i = 0; i < nums.length; i++) {
    cur = i > 0 && nums[i] === nums[i - 1] + 1 ? cur + 1 : 1;
    if (cur > best) best = cur;
  }
  return best;
}

function boardOf(r: RuleRun): Board | undefined {
  return BOARDS.find((b) => b.drill === r.drill && b.durationMs === r.durationMs);
}

/**
 * The badges a player's account and runs earn, rarest first. Effort (time, runs, streaks) reads
 * verified runs that are not hidden, held included; all-rounder and perfect read counted runs
 * (verified, not held, not hidden, on a board). Dev, supporter and the rank badges are not decided here.
 */
export function badgesDue(createdAt: string, runs: readonly RuleRun[]): Award[] {
  const due: Award[] = [];
  const effort = runs.filter((r) => r.verified && !r.hidden);
  const counted = runs.flatMap((r) => {
    const board = r.verified && !r.held && !r.hidden ? boardOf(r) : undefined;
    return board ? [{ run: r, board }] : [];
  });

  const played = effort.reduce((t, r) => t + r.playedMs, 0);
  for (const [badge, ms] of TIME_TIERS) if (played >= ms) due.push({ badge, runs: [] });
  for (const [badge, n] of RUNS_TIERS) if (effort.length >= n) due.push({ badge, runs: [] });
  const streak = longestStreak(effort.map((r) => new Date(r.at).toISOString().slice(0, 10)));
  for (const [badge, n] of STREAK_TIERS) if (streak >= n) due.push({ badge, runs: [] });

  if (DRILL_IDS.every((d) => counted.some((c) => c.run.drill === d))) due.push({ badge: 'all-rounder', runs: [] });
  const perfect = counted.filter((c) => c.run.accuracy >= 1 && PERFECT_BOARDS.some((b) => b.drill === c.board.drill && b.durationMs === c.board.durationMs));
  if (perfect.length > 0) due.push({ badge: 'perfect', runs: perfect.map((c) => ({ runId: c.run.id, board: c.board })) });

  if (Date.parse(createdAt) < Date.parse(BETA_BEFORE)) due.push({ badge: 'beta', runs: [] });
  return sortBadges(due.map((a) => ({ id: a.badge, a }))).map((x) => x.a);
}

/** The badges an all-time rank earns with this run: first and top10 at 1, top10 at 2 to 10, none after. */
export function rankAwards(rank: number, board: Board, runId: string): Award[] {
  const runs = [{ runId, board }];
  if (rank === 1) return [{ badge: 'first', runs }, { badge: 'top10', runs: [{ runId, board }] }];
  if (rank >= 2 && rank <= 10) return [{ badge: 'top10', runs }];
  return [];
}
