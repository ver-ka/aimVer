// Badges: trophies a player earns and keeps. Only the server awards them (on a ranked submit, in the
// daily cron and in the launch backfill); a profile shows every one earned, a leaderboard row one: the
// player's pick when earned, else the rarest. The rules are in badgeRules.ts, the art in the app.
//
// The database mirrors this list (supabase/migrations/20261204000020_badges.sql; a test holds them
// equal), and the list's order is rarity, rarest first.

import { BOARDS, type Board } from './boards';

export type BadgeFamily = 'dev' | 'beta' | 'supporter' | 'first' | 'podium' | 'perfect';

/** `about` is its tooltip line, under the name (so it never restates it). */
export interface BadgeDef { id: string; name: string; family: BadgeFamily; about: string }

/** Rarest first. */
export const BADGES = [
  { id: 'dev', name: 'dev', family: 'dev', about: 'made aimVer' },
  { id: 'supporter', name: 'early supporter', family: 'supporter', about: 'supported aimVer early' },
  { id: 'first', name: '#1', family: 'first', about: 'on an all-time board' },
  { id: 'perfect', name: 'perfect', family: 'perfect', about: '100% accuracy and over 90% consistency in a 60 s gridshot or precision run' },
  { id: 'podium', name: 'season podium', family: 'podium', about: 'top 3 in a monthly season' },
  { id: 'beta', name: 'beta tester', family: 'beta', about: 'joined before 2027' },
] as const satisfies readonly BadgeDef[];

export type BadgeId = (typeof BADGES)[number]['id'];

const RARITY: ReadonlyMap<string, number> = new Map(BADGES.map((b, i) => [b.id, i]));

export function isBadgeId(v: unknown): v is BadgeId {
  return typeof v === 'string' && RARITY.has(v);
}

export function badgeDef(id: BadgeId): BadgeDef {
  return BADGES[RARITY.get(id)!];
}

/** The badges that record the run that earned them, and go when no such run is left (hidden, or its player banned). */
export const RUN_BOUND: readonly BadgeId[] = ['first', 'podium', 'perfect'];

/** An account made before this is a beta tester. */
export const BETA_BEFORE = '2027-01-01T00:00:00.000Z';

/** A perfect run's consistency (the result screen's, 0 to 100) must be over this. */
export const PERFECT_CONSISTENCY = 90;

/** The boards a perfect run is played on: 60 s of gridshot or precision. */
export const PERFECT_BOARDS: readonly Board[] = BOARDS.filter((b) => (b.drill === 'gridshot' || b.drill === 'precision') && b.durationMs === 60000);

/** A badge a player holds: when it was earned, the boards of the runs that hold it (run-bound badges only), and whether the launch backfill granted it (its time is then the launch, not when it was earned). */
export interface EarnedBadge { id: BadgeId; at: string; boards: Board[]; backfill: boolean }

/** A copy in rarity order, rarest first. */
export function sortBadges<T extends { id: BadgeId }>(xs: readonly T[]): T[] {
  return [...xs].sort((a, b) => RARITY.get(a.id)! - RARITY.get(b.id)!);
}

/** The badge a row shows: the player's choice while it is earned, else the rarest earned, else none. */
export function shownBadge(choice: string | null, earned: readonly BadgeId[]): BadgeId | null {
  if (choice !== null && isBadgeId(choice) && earned.includes(choice)) return choice;
  let best: BadgeId | null = null;
  for (const id of earned) if (best === null || RARITY.get(id)! < RARITY.get(best)!) best = id;
  return best;
}
