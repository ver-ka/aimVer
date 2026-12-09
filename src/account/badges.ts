// Badges: trophies a player earns and keeps. Only the server awards them (on a ranked submit, in the
// daily cron and in the launch backfill); a profile shows every one earned, a leaderboard row one: the
// player's pick when earned, else the rarest. The rules are in badgeRules.ts, the art in the app.
//
// The database mirrors this list (supabase/migrations/20261204000020_badges.sql; a test holds them
// equal), and the list's order is rarity, rarest first.

import { BOARDS, type Board } from './boards';

export type BadgeFamily = 'dev' | 'beta' | 'supporter' | 'first' | 'top10' | 'podium' | 'perfect' | 'time' | 'runs' | 'streak' | 'all-rounder';

/** `tier` is the number drawn beside a tier's icon, null for a badge without tiers. `about` is its tooltip line, under the name (so it never restates it). */
export interface BadgeDef { id: string; name: string; family: BadgeFamily; tier: string | null; about: string }

/** Rarest first. */
export const BADGES = [
  { id: 'dev', name: 'dev', family: 'dev', tier: null, about: 'made aimVer' },
  { id: 'supporter', name: 'early supporter', family: 'supporter', tier: null, about: 'supported aimVer early' },
  { id: 'first', name: '#1', family: 'first', tier: null, about: 'on an all-time board' },
  { id: 'perfect', name: 'perfect', family: 'perfect', tier: null, about: '100% accuracy in a 60 s gridshot or precision run' },
  { id: 'podium', name: 'season podium', family: 'podium', tier: null, about: 'top 3 in a monthly season' },
  { id: 'time-100h', name: '100 h', family: 'time', tier: '100', about: 'played in ranked runs' },
  { id: 'runs-10000', name: '10,000 runs', family: 'runs', tier: '10k', about: 'ranked runs played' },
  { id: 'streak-30', name: '30-day streak', family: 'streak', tier: '30', about: 'ranked runs 30 days in a row' },
  { id: 'top10', name: 'top 10', family: 'top10', tier: null, about: 'on an all-time board' },
  { id: 'time-50h', name: '50 h', family: 'time', tier: '50', about: 'played in ranked runs' },
  { id: 'runs-1000', name: '1,000 runs', family: 'runs', tier: '1k', about: 'ranked runs played' },
  { id: 'all-rounder', name: 'all-rounder', family: 'all-rounder', tier: null, about: 'a ranked run on every drill' },
  { id: 'streak-7', name: '7-day streak', family: 'streak', tier: '7', about: 'ranked runs 7 days in a row' },
  { id: 'time-10h', name: '10 h', family: 'time', tier: '10', about: 'played in ranked runs' },
  { id: 'beta', name: 'beta tester', family: 'beta', tier: null, about: 'joined before 2027' },
  { id: 'runs-100', name: '100 runs', family: 'runs', tier: '100', about: 'ranked runs played' },
  { id: 'time-1h', name: '1 h', family: 'time', tier: '1', about: 'played in ranked runs' },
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
export const RUN_BOUND: readonly BadgeId[] = ['first', 'top10', 'podium', 'perfect'];

/** An account made before this is a beta tester. */
export const BETA_BEFORE = '2027-01-01T00:00:00.000Z';

/** Played time (ms) each time tier asks for. */
export const TIME_TIERS: readonly (readonly [BadgeId, number])[] = [
  ['time-1h', 3_600_000],
  ['time-10h', 36_000_000],
  ['time-50h', 180_000_000],
  ['time-100h', 360_000_000],
];

/** Runs each runs tier asks for. */
export const RUNS_TIERS: readonly (readonly [BadgeId, number])[] = [
  ['runs-100', 100],
  ['runs-1000', 1000],
  ['runs-10000', 10000],
];

/** Consecutive UTC days each streak tier asks for. */
export const STREAK_TIERS: readonly (readonly [BadgeId, number])[] = [
  ['streak-7', 7],
  ['streak-30', 30],
];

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
