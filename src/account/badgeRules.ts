// The award rules, pure: which badges a player's runs and account earn, and which a board rank
// earns. The SQL award functions (supabase/migrations/20261204000020_badges.sql) and the fake backend
// apply the same rules; BADGE_CASES (badgeCases.ts) runs on both.

import type { DrillId } from '../sim';
import { BETA_BEFORE, PERFECT_BOARDS, PERFECT_CONSISTENCY, sortBadges, type BadgeId } from './badges';
import { BOARDS, type Board } from './boards';
import type { FakeRun } from './fake/state';

/** What the rules read of a run, as the runs table holds it. */
export interface RuleRun {
  id: string;
  at: string;
  drill: DrillId;
  durationMs: number;
  accuracy: number;
  /** The replay's consistency (0 to 100), set by the server on a verified run; null when it had none, or was not replayed. */
  consistency: number | null;
  verified: boolean;
  held: boolean;
  hidden: boolean;
}

/** A badge due, with the runs that earn it (empty for a badge outside RUN_BOUND). */
export interface Award { badge: BadgeId; runs: { runId: string; board: Board }[] }

/** A fake run as the rules read it. */
export function ruleRunOf(r: FakeRun): RuleRun {
  const s = r.summary;
  return {
    id: s.id,
    at: s.at,
    drill: s.drill,
    durationMs: s.durationMs,
    accuracy: s.accuracy,
    consistency: r.consistency ?? null,
    verified: r.verified,
    held: r.held,
    hidden: r.hidden,
  };
}

function boardOf(r: RuleRun): Board | undefined {
  return BOARDS.find((b) => b.drill === r.drill && b.durationMs === r.durationMs);
}

/**
 * The badges a player's account and runs earn, rarest first: perfect reads counted runs (verified, not
 * held, not hidden, on a board). Dev, supporter and the rank badges are not decided here.
 */
export function badgesDue(createdAt: string, runs: readonly RuleRun[]): Award[] {
  const due: Award[] = [];
  const counted = runs.flatMap((r) => {
    const board = r.verified && !r.held && !r.hidden ? boardOf(r) : undefined;
    return board ? [{ run: r, board }] : [];
  });
  const perfect = counted.filter(
    (c) =>
      c.run.accuracy >= 1 &&
      c.run.consistency !== null &&
      c.run.consistency > PERFECT_CONSISTENCY &&
      PERFECT_BOARDS.some((b) => b.drill === c.board.drill && b.durationMs === c.board.durationMs),
  );
  if (perfect.length > 0) due.push({ badge: 'perfect', runs: perfect.map((c) => ({ runId: c.run.id, board: c.board })) });
  if (Date.parse(createdAt) < Date.parse(BETA_BEFORE)) due.push({ badge: 'beta', runs: [] });
  return sortBadges(due.map((a) => ({ id: a.badge, a }))).map((x) => x.a);
}

/** The badges an all-time rank earns with this run: first at 1, none after. */
export function rankAwards(rank: number, board: Board, runId: string): Award[] {
  return rank === 1 ? [{ badge: 'first', runs: [{ runId, board }] }] : [];
}
