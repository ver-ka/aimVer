// The daily cron's badges stage (cleanupDaily.ts, last): award_ranks (#1 and top 10 from the current
// standings, podiums for the seasons that have ended), then award_sweep over every shown player a batch
// at a time, so a badge a submit missed (a rank lost to no new best, effort crossed by held runs freed,
// a slow award past its timeout) lands within a day. Every award is idempotent, so a run cut short is
// picked up by the next day's sweep, which starts again from the first player.

import type { ServerDeps } from './store';

/** Players a sweep batch (one award_sweep call) awards. */
export const SWEEP_BATCH = 500;

/**
 * Neither the rank award nor a batch starts once the cleanup that started at `startedAt` is this old.
 * It is under the hosts' limits with room for the one call that may still be running: Netlify's
 * scheduled function (netlify/functions/cleanup-logs.mts) may take 30 s, the Vercel route 60 s
 * (maxDuration). Once the Netlify function is retired it can grow towards 45 s.
 */
export const BADGES_BUDGET_MS = 25_000;

/**
 * awardRanks, then sweepBadges from the first player until none is left or the budget is spent. The
 * new rank badges, the batches that awarded players, and whether the sweep reached the last player.
 * Throws when a call does (the stage reports `error`).
 */
export async function awardDaily(deps: ServerDeps, startedAt: number): Promise<{ awarded: number; swept: number; done: boolean }> {
  const within = () => deps.now() - startedAt < BADGES_BUDGET_MS;
  if (!within()) return { awarded: 0, swept: 0, done: false };
  const awarded = await deps.store.awardRanks(deps.now());
  let swept = 0;
  let after: string | null = null;
  while (within()) {
    after = await deps.store.sweepBadges(after, SWEEP_BATCH);
    if (after === null) return { awarded, swept, done: true };
    swept++;
  }
  return { awarded, swept, done: false };
}
