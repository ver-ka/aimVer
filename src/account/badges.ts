// Badges: trophies a player earns and keeps. Only the server awards them (on a ranked submit, in the
// daily cron, in the launch backfill, and supporter when a supporter grant is recomputed); a profile
// shows every one earned, a leaderboard row one: the player's pick, when they hold it, else none. The
// rules are in badgeRules.ts, the art in the app.
//
// The database mirrors this list (supabase/migrations/20261204000020_badges.sql; a test holds them
// equal), and the list's order is rarity, rarest first.

import { BOARDS, type Board } from './boards';
import { TIER_MONTHS, type SupporterTier } from './supporter';

export type BadgeFamily = 'dev' | 'beta' | 'supporter' | 'first' | 'podium' | 'perfect';

/** `about` is its tooltip line, under the name (so it never restates it). */
export interface BadgeDef { id: string; name: string; family: BadgeFamily; about: string }

/** Rarest first. */
export const BADGES = [
  { id: 'dev', name: 'dev', family: 'dev', about: 'made aimVer' },
  { id: 'supporter', name: 'supporter', family: 'supporter', about: 'helped keep aimVer running' },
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

/** An account made before this is a beta tester. It is 2027-01-01 00:00 in New York (EST, UTC-5). */
export const BETA_BEFORE = '2027-01-01T05:00:00.000Z';

/** A perfect run's consistency (the result screen's, 0 to 100) must be over this. */
export const PERFECT_CONSISTENCY = 90;

/** The boards a perfect run is played on: 60 s of gridshot or precision. */
export const PERFECT_BOARDS: readonly Board[] = BOARDS.filter((b) => (b.drill === 'gridshot' || b.drill === 'precision') && b.durationMs === 60000);

/**
 * A badge a player holds: when it was earned, the boards of the runs that hold it (run-bound badges
 * only), and whether the launch backfill granted it (its time is then the launch, not when it was
 * earned). The supporter badge also has its tier (from the months ever supported, badgeTierOf of
 * supporter.ts); none (a database before the tiers) is drawn as the first.
 */
export interface EarnedBadge { id: BadgeId; at: string; boards: Board[]; backfill: boolean; tier?: SupporterTier }

/** The tier a badge is drawn at: the supporter badge's 1 to 3 (none, or 0, is the first); null for every other badge. */
export function drawnTier(id: BadgeId, tier: SupporterTier | null | undefined): Exclude<SupporterTier, 0> | null {
  return id === 'supporter' ? (tier === 2 || tier === 3 ? tier : 1) : null;
}

/** A badge's name as its tip heads it: the supporter badge with its tier's months (`supporter · 6+ months`), the rest their name. */
export function badgeTitle(id: BadgeId, tier: SupporterTier | null | undefined): string {
  const t = drawnTier(id, tier);
  return t === null ? badgeDef(id).name : `${badgeDef(id).name} · ${TIER_MONTHS[t - 1]}+ months`;
}

/** A copy in rarity order, rarest first. */
export function sortBadges<T extends { id: BadgeId }>(xs: readonly T[]): T[] {
  return [...xs].sort((a, b) => RARITY.get(a.id)! - RARITY.get(b.id)!);
}

/** The badge a row shows: the player's choice while it is earned, else none (a badge is opt-in). */
export function shownBadge(choice: string | null, earned: readonly BadgeId[]): BadgeId | null {
  return choice !== null && isBadgeId(choice) && earned.includes(choice) ? choice : null;
}
