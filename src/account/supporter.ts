// Supporter: cosmetic status a player holds while `supporter_until` is ahead. The time is derived from
// a ledger of grants (supabase/migrations/20261204000024_supporter.sql, private.supporter_recompute):
// walked in purchase order, each grant starts at the later of the previous grant's end and its own
// purchase, and adds its days; revoked grants count for nothing. stackGrants mirrors it (the shared
// cases in supporterCases.ts hold the two equal). A month is 30 days.

/** Total months ever supported at which the badge's tiers 1, 2 and 3 start. */
export const TIER_MONTHS = [1, 6, 24] as const;

export type SupporterTier = 0 | 1 | 2 | 3;

/** The badge tier for a total of months ever supported: 0 below the first threshold. */
export function supporterTier(months: number): SupporterTier {
  let tier: SupporterTier = 0;
  TIER_MONTHS.forEach((m, i) => {
    if (months >= m) tier = (i + 1) as SupporterTier;
  });
  return tier;
}

/**
 * The tier the supporter badge shows for a total of months ever supported: supporterTier, but never
 * under 1 (the badge is kept when revokes take the months under the first threshold). profile_page's
 * badges and the boards' badge_tier read the same (supabase/migrations/20261204000024_supporter.sql).
 */
export function badgeTierOf(months: number): Exclude<SupporterTier, 0> {
  return Math.max(1, supporterTier(months)) as Exclude<SupporterTier, 0>;
}

/** One grant of the ledger: when it was bought, the time and the months it gives, whether it was revoked. */
export interface Grant { createdAt: string; days: number; months: number; revoked: boolean }

const DAY_MS = 86_400_000;

/** The end of a recipient's supporter time (null without a live grant) and their total months ever. */
export function stackGrants(grants: readonly Grant[]): { until: string | null; months: number } {
  const live = grants.filter((g) => !g.revoked).sort((a, b) => Date.parse(a.createdAt) - Date.parse(b.createdAt));
  let end: number | null = null;
  let months = 0;
  for (const g of live) {
    const start: number = Math.max(end ?? -Infinity, Date.parse(g.createdAt));
    end = start + g.days * DAY_MS;
    months += g.months;
  }
  return { until: end === null ? null : new Date(end).toISOString(), months };
}

/** Whether a player is a supporter at `now`. */
export function isActive(until: string | null, now: Date): boolean {
  return until !== null && Date.parse(until) > now.getTime();
}

/** Whole days of supporter time left at `now`, rounded up; 0 once lapsed. */
export function daysLeft(until: string | null, now: Date): number {
  if (until === null) return 0;
  const ms = Date.parse(until) - now.getTime();
  return ms > 0 ? Math.ceil(ms / DAY_MS) : 0;
}

/** The packs, shown (not sold) in phase 1. */
export const PACKS = [
  { id: '1m', days: 30, months: 1, usd: 2.99 },
  { id: '3m', days: 90, months: 3, usd: 7.99 },
  { id: '12m', days: 360, months: 12, usd: 24.99 },
] as const;
