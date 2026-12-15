// The daily log cleanup (netlify/functions/cleanup-logs.mts). A log is kept only while its run is the
// player's best of its board for all time or this week; a held run is no best, but keeps its own log.
// The logs that stopped being a best are removed, and their runs forget the path, but only for the
// objects actually removed, so a removal that fails is tried again the next day. Then one shard of
// the bucket is swept for logs no run names, which a request that died between its run's write and
// its log's upload, or an account deleted while a submission was on its way, leaves behind.
// The stale logs go a batch at a time while full batches come back, within STALE_BUDGET_MS.
// cleanupAvatars removes the custom avatars of banned players and hidden ones, every day, and sweeps
// the same shard of the avatars bucket for files no player's avatar_url (matched exactly) names.
// cleanupBanners does the same for supporters' custom banners, and removes too the banners of players
// whose supporter time ended more than BANNER_KEEP_MS ago (both formats' files); its sweep keeps the
// file a stamp names (its id and format), so the other format's file left by a failed removal goes too.
// cleanupSubmissions forgets old submissions (prune_submissions).

import { avatarOfPath, avatarPaths } from '../account/avatarUpload';
import { bannerOfPath, bannerPaths } from '../account/bannerUpload';
import { periodStart } from '../account/periods';
import type { ServerDeps } from './store';

/** Stale logs removed a call at most, and the bucket's objects read a page. */
export const CLEANUP_BATCH = 500;
/**
 * A log no run names is removed only once it is this old: a submission writes its run before its
 * upload, so an object this old with no run naming it is no upload still on its way.
 */
export const ORPHAN_AGE_MS = 3_600_000;
/** Pages of the bucket swept a call at most: the scheduled function has 30 s. */
export const ORPHAN_PAGES = 10;
/** No orphan page is started once this long has passed since the cleanup started (of its 30 s). */
export const ORPHAN_BUDGET_MS = 20_000;
/** No further batch of stale logs is started once this long has passed (the first always runs), so the sweeps keep some of the 30 s. */
export const STALE_BUDGET_MS = 10_000;
/** Stale-log batches a call at most. */
export const STALE_BATCHES = 20;
/** How long a lapsed supporter's banner is kept, so one who returns has it back: 60 days. */
export const BANNER_KEEP_MS = 60 * 86_400_000;
/** Submissions forgotten a call of prune_submissions at most. */
export const SUBMISSIONS_BATCH = 5000;

const DAY_MS = 86_400_000;
/** A log's path starts with its player's id, a lowercase UUID: its first digit picks its shard. */
const SHARDS = '0123456789abcdef';

/** The shard of the bucket swept on the 24 h period (a rotation, not a calendar day) of `now`: each one every 16 days. */
export function orphanShard(now: number): string {
  return SHARDS[Math.floor(now / DAY_MS) % SHARDS.length];
}

export async function cleanupLogs(deps: ServerDeps): Promise<{ removed: number; failed: number }> {
  const now = deps.now();
  const { store } = deps;
  const weekStart = periodStart('week', new Date(now))!;
  let removed = 0;
  let failed = 0;
  // Batches while full ones come back and the budget allows; a batch that cleared nothing would come back the same.
  for (let batch = 0; batch < STALE_BATCHES && (batch === 0 || deps.now() - now < STALE_BUDGET_MS); batch++) {
    const stale = await store.staleLogs(weekStart, CLEANUP_BATCH);
    const gone = new Set(stale.length > 0 ? await store.removeLogs(stale.map((l) => l.path)) : []);
    const cleared = stale.filter((l) => gone.has(l.path));
    if (cleared.length > 0) await store.clearLogPaths(cleared.map(({ userId, runId }) => ({ userId, runId })));
    removed += cleared.length;
    failed += stale.length - cleared.length;
    if (stale.length < CLEANUP_BATCH || cleared.length === 0) break;
  }

  let cursor: string | null = null;
  for (let page = 0; page < ORPHAN_PAGES && deps.now() - now < ORPHAN_BUDGET_MS; page++) {
    const { logs, next }: Awaited<ReturnType<typeof store.listLogs>> = await store.listLogs(orphanShard(now), cursor, CLEANUP_BATCH);
    // An unknown time (NaN) is never old enough.
    const old = logs.filter((l) => l.at <= now - ORPHAN_AGE_MS).map((l) => l.path);
    if (old.length > 0) {
      const named = new Set(await store.logsInUse(old));
      const orphans = old.filter((path) => !named.has(path));
      if (orphans.length > 0) {
        const n = (await store.removeLogs(orphans)).length;
        removed += n;
        failed += orphans.length - n;
      }
    }
    if (next === null) break;
    cursor = next;
  }
  return { removed, failed };
}

/**
 * The custom avatars: first every player who is banned or whose avatar
 * is hidden and who has a file in the bucket (the flag alone decides, whatever avatar_url holds) loses
 * both files, then the URL, a batch at a time; then one shard of the bucket (orphanShard of
 * `startedAt`) is swept for files that are not the path of a shown player's own storage avatar URL,
 * taken from an exact match of the raw URL (storageAvatarPath; no profile, banned or hidden, a
 * provider's picture or none, a URL that only parses to the path, or the other extension, left by an
 * upload whose removal failed), once ORPHAN_AGE_MS old (an upload sets the URL after it writes). A path
 * that is no avatar's is left alone: only the server writes.
 */
export async function cleanupAvatars(deps: ServerDeps, startedAt: number): Promise<{ removed: number; failed: number }> {
  const { store } = deps;
  const now = deps.now();
  const within = (page: number) => page === 0 || deps.now() - startedAt < ORPHAN_BUDGET_MS;
  let removed = 0;
  let failed = 0;

  for (let page = 0; page < ORPHAN_PAGES && within(page); page++) {
    const players = await store.hiddenAvatars(CLEANUP_BATCH);
    if (players.length === 0) break;
    const gone = new Set(await store.removeAvatars(players.flatMap(avatarPaths)));
    const cleared = players.filter((id) => avatarPaths(id).every((p) => gone.has(p)));
    if (cleared.length > 0) await store.clearAvatarUrls(cleared);
    removed += cleared.length;
    failed += players.length - cleared.length;
    // Nothing cleared: the same players would come back.
    if (cleared.length === 0) break;
  }

  let cursor: string | null = null;
  for (let page = 0; page < ORPHAN_PAGES && within(page); page++) {
    const { avatars, next }: Awaited<ReturnType<typeof store.listAvatars>> = await store.listAvatars(orphanShard(startedAt), cursor, CLEANUP_BATCH);
    const old = avatars.flatMap((a) => {
      const of = avatarOfPath(a.path);
      // An unknown time (NaN) is never old enough.
      return of !== null && a.at <= now - ORPHAN_AGE_MS ? [{ path: a.path, userId: of.userId }] : [];
    });
    if (old.length > 0) {
      const named = new Set((await store.avatarPathsOf([...new Set(old.map((a) => a.userId))])).flatMap((x) => x.path ?? []));
      const orphans = old.filter((a) => !named.has(a.path)).map((a) => a.path);
      if (orphans.length > 0) {
        const n = (await store.removeAvatars(orphans)).length;
        removed += n;
        failed += orphans.length - n;
      }
    }
    if (next === null) break;
    cursor = next;
  }
  return { removed, failed };
}

/**
 * The supporters' custom banners: first every player whose banner goes (lapsedBanners: banned, hidden,
 * or whose supporter time ended more than BANNER_KEEP_MS before `deps.now()`, or who has none) and who
 * has a file or a stamp loses both possible files, then the stamp, a batch at a time; then one shard
 * of the bucket (orphanShard of `startedAt`) is swept for files no stamp names (no profile, a stamp
 * cleared by a removal whose file stayed, or the other format's file after a change of format whose
 * removal failed), once ORPHAN_AGE_MS old (an upload stamps after it writes). Pages go on
 * while the cleanup that started at `startedAt` is within ORPHAN_BUDGET_MS; the first of each part
 * always runs. A path that is no banner's is left alone: only the server writes.
 */
export async function cleanupBanners(deps: ServerDeps, startedAt: number): Promise<{ removed: number; failed: number }> {
  const { store } = deps;
  const now = deps.now();
  const within = (page: number) => page === 0 || deps.now() - startedAt < ORPHAN_BUDGET_MS;
  let removed = 0;
  let failed = 0;

  for (let page = 0; page < ORPHAN_PAGES && within(page); page++) {
    const players = await store.lapsedBanners(now - BANNER_KEEP_MS, CLEANUP_BATCH);
    if (players.length === 0) break;
    const gone = new Set(await store.removeBanners(players.flatMap(bannerPaths)));
    const cleared = players.filter((id) => bannerPaths(id).every((p) => gone.has(p)));
    if (cleared.length > 0) await store.clearBannerStamps(cleared);
    removed += cleared.length;
    failed += players.length - cleared.length;
    // Nothing cleared: the same players would come back.
    if (cleared.length === 0) break;
  }

  let cursor: string | null = null;
  for (let page = 0; page < ORPHAN_PAGES && within(page); page++) {
    const { banners, next }: Awaited<ReturnType<typeof store.listBanners>> = await store.listBanners(orphanShard(startedAt), cursor, CLEANUP_BATCH);
    const old = banners.flatMap((b) => {
      const of = bannerOfPath(b.path);
      // An unknown time (NaN) is never old enough.
      return of !== null && b.at <= now - ORPHAN_AGE_MS ? [{ path: b.path, userId: of.userId }] : [];
    });
    if (old.length > 0) {
      const stamped = new Set(await store.stampedBanners([...new Set(old.map((b) => b.userId))]));
      const orphans = old.filter((b) => !stamped.has(b.path)).map((b) => b.path);
      if (orphans.length > 0) {
        const n = (await store.removeBanners(orphans)).length;
        removed += n;
        failed += orphans.length - n;
      }
    }
    if (next === null) break;
    cursor = next;
  }
  return { removed, failed };
}

/**
 * Forgets submissions past their keep (7 days, 30 with a detail), SUBMISSIONS_BATCH a call, while full
 * batches come back and the cleanup that started at `startedAt` is within ORPHAN_BUDGET_MS (the first
 * always runs). How many it forgot.
 */
export async function cleanupSubmissions(deps: ServerDeps, startedAt: number): Promise<number> {
  let pruned = 0;
  for (let batch = 0; batch < ORPHAN_PAGES && (batch === 0 || deps.now() - startedAt < ORPHAN_BUDGET_MS); batch++) {
    const n = await deps.store.pruneSubmissions(SUBMISSIONS_BATCH);
    pruned += n;
    if (n < SUBMISSIONS_BATCH) break;
  }
  return pruned;
}
