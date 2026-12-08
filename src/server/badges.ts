// The daily cron's badges stage (cleanupDaily.ts, last): award_ranks (#1 and top 10 from the current
// standings, podiums for the seasons that have ended), then award_sweep over every shown player a batch
// at a time, so a badge a submit missed (a rank lost to no new best, effort crossed by held runs freed,
// a slow award past its timeout) lands within a day. The sweep starts at a random id and wraps round
// once, so a day cut short leaves a different tail each day rather than the same one; every award is
// idempotent, so whatever a day misses the next one catches.

import type { ServerDeps } from './store';

/** Players a sweep batch (one award_sweep call) awards. */
export const SWEEP_BATCH = 500;

/**
 * The stage ends once the cleanup that started at `startedAt` is this old: no call starts after it, and
 * a call still running then is given up on (left to finish on its own). It is under the hosts' limits:
 * Netlify's scheduled function (netlify/functions/cleanup-logs.mts) may take 30 s, the Vercel route
 * 60 s (maxDuration). Once the Netlify function is retired it can grow towards 45 s.
 */
export const BADGES_BUDGET_MS = 25_000;

/** The call's answer, or 'timeout' after `ms` (the call left running; a later throw is logged). */
async function racing<T>(call: Promise<T>, ms: number): Promise<T | 'timeout'> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  let late = false;
  call.catch((e: unknown) => {
    if (late) console.error('cleanup-logs', 'badges', e instanceof Error ? e.message : String(e));
  });
  const out = new Promise<'timeout'>((resolve) => {
    timer = setTimeout(() => resolve('timeout'), ms);
  });
  try {
    const r = await Promise.race([call, out]);
    if (r === 'timeout') {
      late = true;
      console.error('cleanup-logs', 'badges', 'timeout');
    }
    return r;
  } finally {
    clearTimeout(timer);
  }
}

/**
 * awardRanks, then sweepBadges from a random id (deps.uuid) to the last player and from the first back
 * round to that id, within the budget. `awarded` is the new rank badges, `swept` the batches that
 * awarded players (award_sweep answers its last id, not a count), `done` whether the sweep got all the
 * way round, and `last` the last id reached when it did not (also logged). Throws when a call does in time.
 */
export async function awardDaily(
  deps: ServerDeps,
  startedAt: number,
): Promise<{ awarded: number; swept: number; done: boolean; last: string | null }> {
  const left = () => BADGES_BUDGET_MS - (deps.now() - startedAt);
  let awarded = 0;
  let swept = 0;
  let after: string | null = null;
  const stopped = () => {
    console.log('cleanup-logs', 'badges stopped at', after);
    return { awarded, swept, done: false, last: after };
  };
  if (left() <= 0) return stopped();
  const ranks = await racing(deps.store.awardRanks(deps.now()), left());
  if (ranks === 'timeout') return stopped();
  awarded = ranks;
  const from = deps.uuid();
  after = from;
  let wrapped = false;
  while (left() > 0) {
    const next: string | null | 'timeout' = await racing(deps.store.sweepBadges(after, SWEEP_BATCH), left());
    if (next === 'timeout') return stopped();
    if (next === null) {
      if (wrapped) return { awarded, swept, done: true, last: null };
      wrapped = true;
      after = null;
      continue;
    }
    swept++;
    after = next;
    if (wrapped && next >= from) return { awarded, swept, done: true, last: null };
  }
  return stopped();
}
