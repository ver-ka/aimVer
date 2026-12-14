// The server's store over Supabase, as the service role (the secret key): the service_role functions
// of the migrations through rpc, the submissions table for an outcome, the private logs bucket, the
// avatars and banners buckets, and the auth admin API for a deletion.
// Server only: it holds a client with the secret key, so nothing the browser loads may import it
// (secret.test.ts checks).

import { createClient, isAuthRetryableFetchError, type SupabaseClient } from '@supabase/supabase-js';
import type { RunRow, SubmitResult } from '../account/backend';
import type { Board } from '../account/boards';
import { AVATAR_BUCKET, avatarOfPath, avatarPaths, storageAvatarPath, storageAvatarUrl } from '../account/avatarUpload';
import { BANNER_BUCKET, bannerPath, bannerPaths, isBannerExt, type BannerExt } from '../account/bannerUpload';
import { rowOfRun, seedOf } from '../account/supabase/map';
import type { RoomStatus } from '../rooms/score';
import type { RoundConfig, StoredRoomSettings } from '../rooms/settings';
import { ATTACK_KINDS, type Level } from '../sim';
import type { DailyRow, RoomAttackOf, RoomResultRow, RoomResultStored, RoomRoundRow, ServerStore } from './store';

const GUARD_ANSWERS = ['ok', 'done', 'pending', 'ticket_used', 'too_fast', 'daily_cap'] as const;
/** The auth server's statuses that refuse a token itself. */
const TOKEN_REFUSED: readonly number[] = [400, 401, 403, 404];
/** foreign_key_violation: a row naming a user that is gone. */
const FK_VIOLATION = '23503';
/** A log's path, `<user id>/<run id>.avl.gz`: its user id. */
const LOG_USER = /^([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})\//;
/** Objects one storage delete is given (storage takes 1000 at most). */
const REMOVE_MAX = 500;
/** Objects one list-v2 page holds at most. */
const LIST_MAX = 1000;
/** Runs one read of logsInUse asks for. */
const RUNS_PAGE = 1000;
/** Ids in one `in` filter of a profiles read or write, so its URL stays short. */
const IDS_BATCH = 100;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
type Bucket = 'logs' | typeof AVATAR_BUCKET | typeof BANNER_BUCKET;

/** A database error as an Error, its code kept. */
class DbError extends Error {
  constructor(
    readonly call: string,
    readonly code: string,
    message: string,
  ) {
    super(`${call}: ${code} ${message}`);
    this.name = 'DbError';
  }
}

/** The data of a PostgREST answer, or a DbError for its error. */
async function data(call: string, q: PromiseLike<{ data: unknown; error: { code?: string; message?: string } | null }>): Promise<unknown> {
  const { data, error } = await q;
  if (error) throw new DbError(call, error.code ?? '', error.message ?? '');
  return data;
}

const num = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : null);

export class SupabaseServerStore implements ServerStore {
  /** The project's origin, from its configured URL: the only one a storage avatar URL is written under. */
  private readonly origin: string;

  constructor(
    private readonly db: SupabaseClient,
    /** The project's URL (NEXT_PUBLIC_SUPABASE_URL). */
    projectUrl: string,
  ) {
    this.origin = new URL(projectUrl).origin;
  }

  /** The auth server checks the token (signature, expiry, a session not signed out); it is never decoded here. */
  async userOf(token: string): Promise<string | null> {
    const { data, error } = await this.db.auth.getUser(token);
    if (error) {
      // A token the auth server refuses is no user: malformed (400), forged or expired (401), of a
      // session signed out or revoked (session_not_found, which auth-js reports as
      // AuthSessionMissingError, 400; or 403), or of a user deleted (404). Anything else, a rate
      // limit (429) or the auth server failing or out of reach (AuthRetryableFetchError, 5xx), is an
      // error, not an answer about the token.
      if (!isAuthRetryableFetchError(error) && TOKEN_REFUSED.includes(error.status ?? 0)) return null;
      throw error;
    }
    return data.user?.id ?? null;
  }

  /** A row whose flags or supporter time do not read is none: the cores refuse it rather than guess. */
  async profileOf(userId: string): Promise<{ handle: string; banned: boolean; avatarHidden: boolean; bannerHidden: boolean; supporterUntil: string | null } | null> {
    const q = this.db.from('profiles').select('handle, banned, avatar_hidden, banner_hidden, supporter_until').eq('id', userId).maybeSingle();
    const row = (await data('profileOf', q)) as Record<string, unknown> | null;
    if (!row || typeof row.handle !== 'string' || typeof row.banned !== 'boolean' || typeof row.avatar_hidden !== 'boolean' || typeof row.banner_hidden !== 'boolean') return null;
    const until = row.supporter_until === null ? null : typeof row.supporter_until === 'string' ? Date.parse(row.supporter_until) : NaN;
    if (until !== null && !Number.isFinite(until)) return null;
    return {
      handle: row.handle,
      banned: row.banned,
      avatarHidden: row.avatar_hidden,
      bannerHidden: row.banner_hidden,
      supporterUntil: until === null ? null : new Date(until).toISOString(),
    };
  }

  async mintAllowed(userId: string, board: Board, count: number): Promise<'ok' | 'too_fast' | 'no_user'> {
    const { data, error } = await this.db.rpc('mint_guard', { p_user: userId, p_drill: board.drill, p_duration_ms: board.durationMs, p_count: count });
    if (error?.code === FK_VIOLATION) return 'no_user';
    if (error) throw new DbError('mint_guard', error.code ?? '', error.message ?? '');
    if (data === 'ok' || data === 'too_fast') return data;
    throw new DbError('mint_guard', '', `unexpected answer ${JSON.stringify(data)}`);
  }

  async guard(userId: string, ticketId: string, runId: string): Promise<(typeof GUARD_ANSWERS)[number]> {
    const answer = await data('submit_guard', this.db.rpc('submit_guard', { p_user: userId, p_ticket: ticketId, p_run: runId }));
    if (GUARD_ANSWERS.includes(answer as (typeof GUARD_ANSWERS)[number])) return answer as (typeof GUARD_ANSWERS)[number];
    throw new DbError('submit_guard', '', `unexpected answer ${JSON.stringify(answer)}`);
  }

  async outcome(ticketId: string): Promise<SubmitResult | null> {
    const row = (await data('outcome', this.db.from('submissions').select('outcome').eq('ticket_id', ticketId).maybeSingle())) as { outcome?: unknown } | null;
    const o = row?.outcome;
    return typeof o === 'object' && o !== null && !Array.isArray(o) ? (o as SubmitResult) : null;
  }

  async finish(ticketId: string, result: SubmitResult, detail: unknown): Promise<void> {
    await data('submit_finish', this.db.rpc('submit_finish', { p_ticket: ticketId, p_outcome: result, p_detail: detail ?? null }));
  }

  /** board_page's first all-time row (the board rule's #1, with the board's size): no row is an empty board. */
  async boardTop(board: Board): Promise<{ top: number | null; total: number }> {
    const args = { p_drill: board.drill, p_duration_ms: board.durationMs, p_since: null, p_limit: 1, p_offset: 0 };
    const rows = await data('board_page', this.db.rpc('board_page', args));
    if (!Array.isArray(rows)) throw new DbError('board_page', '', `unexpected answer ${JSON.stringify(rows)}`);
    if (rows.length === 0) return { top: null, total: 0 };
    const { score, total } = (typeof rows[0] === 'object' && rows[0] !== null ? rows[0] : {}) as Record<string, unknown>;
    const top = num(score);
    if (top === null || typeof total !== 'number' || !Number.isSafeInteger(total)) throw new DbError('board_page', '', `unexpected row ${JSON.stringify(rows[0])}`);
    return { top, total };
  }

  async bestOf(userId: string, board: Board, since: string | null): Promise<number | null> {
    const args = { p_user: userId, p_drill: board.drill, p_duration_ms: board.durationMs, p_since: since };
    return num(await data('best_score', this.db.rpc('best_score', args)));
  }

  async writeRun(userId: string, row: RunRow): Promise<boolean> {
    return (await data('server_write_run', this.db.rpc('server_write_run', { p_user: userId, p_run: rowOfRun(userId, row) }))) === true;
  }

  async putLog(path: string, gz: Uint8Array): Promise<boolean> {
    const { error } = await this.db.storage.from('logs').upload(path, gz, { upsert: true, contentType: 'application/gzip' });
    return error === null;
  }

  async clearLog(userId: string, runId: string): Promise<void> {
    await this.clearLogPaths([{ userId, runId }]);
  }

  async runFlags(userId: string, runId: string): Promise<{ verified: boolean; held: boolean } | null> {
    const row = (await data('runFlags', this.db.from('runs').select('verified, held').eq('user_id', userId).eq('id', runId).maybeSingle())) as Record<string, unknown> | null;
    return row && typeof row.verified === 'boolean' && typeof row.held === 'boolean' ? { verified: row.verified, held: row.held } : null;
  }

  async pruneSubmissions(limit: number): Promise<number> {
    const n = await data('prune_submissions', this.db.rpc('prune_submissions', { p_limit: limit }));
    if (typeof n !== 'number' || !Number.isSafeInteger(n)) throw new DbError('prune_submissions', '', `unexpected answer ${JSON.stringify(n)}`);
    return n;
  }

  async rankOf(userId: string, board: Board): Promise<{ rank: number; total: number } | null> {
    const args = { p_drill: board.drill, p_duration_ms: board.durationMs, p_since: null, p_user: userId };
    const rows = await data('board_rank', this.db.rpc('board_rank', args));
    const r: unknown = Array.isArray(rows) ? rows[0] : null;
    if (typeof r !== 'object' || r === null) return null;
    const { rank, total } = r as { rank: unknown; total: unknown };
    return typeof rank === 'number' && typeof total === 'number' ? { rank, total } : null;
  }

  async awardBadges(userId: string, place: { runId: string; rank: number } | null): Promise<boolean> {
    const n = await data('award_badges', this.db.rpc('award_badges', { p_user: userId, p_run: place?.runId ?? null, p_rank: place?.rank ?? null }));
    // null: a rank grant passed over its locked run.
    if (n === null) return false;
    if (typeof n !== 'number' || !Number.isSafeInteger(n) || n < 0) throw new DbError('award_badges', '', `unexpected answer ${JSON.stringify(n)}`);
    return true;
  }

  async awardRanks(now: number): Promise<number> {
    const n = await data('award_ranks', this.db.rpc('award_ranks', { p_now: new Date(now).toISOString() }));
    if (typeof n !== 'number' || !Number.isSafeInteger(n) || n < 0) throw new DbError('award_ranks', '', `unexpected answer ${JSON.stringify(n)}`);
    return n;
  }

  async sweepBadges(after: string | null, limit: number): Promise<string | null> {
    const last = await data('award_sweep', this.db.rpc('award_sweep', { p_after: after, p_limit: limit }));
    if (last === null) return null;
    if (typeof last !== 'string' || !UUID.test(last)) throw new DbError('award_sweep', '', `unexpected answer ${JSON.stringify(last)}`);
    return last;
  }

  async keepBan(userId: string): Promise<void> {
    const n = await data('keep_ban', this.db.rpc('keep_ban', { p_user: userId }));
    if (typeof n !== 'number' || !Number.isSafeInteger(n) || n < 0) throw new DbError('keep_ban', '', `unexpected answer ${JSON.stringify(n)}`);
  }

  /**
   * The player's banner, their avatar and every object under their folder of the logs bucket first (a
   * log no run names included), then the auth user, whose rows go by cascade. A banner, avatar or log
   * that is not removed stops it before the user goes, so the player can try again; one an upload
   * still on its way puts back after is an orphan for the cleanup (cleanup.ts).
   */
  async deleteUser(userId: string): Promise<boolean> {
    const banners = bannerPaths(userId);
    if ((await this.removeBanners(banners)).length !== banners.length) throw new DbError('deleteUser', '', 'a banner was not removed');
    const avatars = avatarPaths(userId);
    if ((await this.removeAvatars(avatars)).length !== avatars.length) throw new DbError('deleteUser', '', 'an avatar was not removed');
    const paths: string[] = [];
    let cursor: string | null = null;
    do {
      const page: Awaited<ReturnType<SupabaseServerStore['listLogs']>> = await this.listLogs(`${userId}/`, cursor, LIST_MAX);
      paths.push(...page.logs.map((l) => l.path));
      cursor = page.next;
    } while (cursor !== null);
    for (let i = 0; i < paths.length; i += REMOVE_MAX) {
      const batch = paths.slice(i, i + REMOVE_MAX);
      if ((await this.removeLogs(batch)).length !== batch.length) throw new DbError('deleteUser', '', 'a log was not removed');
    }
    const { error } = await this.db.auth.admin.deleteUser(userId);
    if (error) {
      if (error.status === 404) return false;
      throw error;
    }
    return true;
  }

  async staleLogs(weekStart: string, limit: number): Promise<{ userId: string; runId: string; path: string }[]> {
    const rows = await data('stale_logs', this.db.rpc('stale_logs', { p_week_start: weekStart, p_limit: limit }));
    return (Array.isArray(rows) ? rows : []).flatMap((r: unknown) => {
      const { user_id, run_id, log_path } = (typeof r === 'object' && r !== null ? r : {}) as Record<string, unknown>;
      return typeof user_id === 'string' && typeof run_id === 'string' && typeof log_path === 'string' ? [{ userId: user_id, runId: run_id, path: log_path }] : [];
    });
  }

  /**
   * Storage deletes the objects that are there and passes over those that are not, so once it
   * answers none of the paths is stored: a path already gone counts as removed, and a run whose path
   * was not cleared after its object went is cleared the next time.
   */
  async removeLogs(paths: readonly string[]): Promise<string[]> {
    return this.removeFrom('logs', paths);
  }

  /** As removeLogs, in the avatars bucket. */
  async removeAvatars(paths: readonly string[]): Promise<string[]> {
    return this.removeFrom(AVATAR_BUCKET, paths);
  }

  /** As removeLogs, in the banners bucket. */
  async removeBanners(paths: readonly string[]): Promise<string[]> {
    return this.removeFrom(BANNER_BUCKET, paths);
  }

  private async removeFrom(bucket: Bucket, paths: readonly string[]): Promise<string[]> {
    if (paths.length === 0) return [];
    const { error } = await this.db.storage.from(bucket).remove([...paths]);
    return error === null ? [...paths] : [];
  }

  async clearLogPaths(refs: readonly { userId: string; runId: string }[]): Promise<void> {
    if (refs.length === 0) return;
    await data('clear_log_paths', this.db.rpc('clear_log_paths', { p_refs: refs.map((x) => ({ user_id: x.userId, run_id: x.runId })) }));
  }

  async listLogs(prefix: string, cursor: string | null, limit: number): Promise<{ logs: { path: string; at: number }[]; next: string | null }> {
    const { objects, next } = await this.listBucket('logs', prefix, cursor, limit);
    return { logs: objects, next };
  }

  async listAvatars(prefix: string, cursor: string | null, limit: number): Promise<{ avatars: { path: string; at: number }[]; next: string | null }> {
    const { objects, next } = await this.listBucket(AVATAR_BUCKET, prefix, cursor, limit);
    return { avatars: objects, next };
  }

  /** list-v2, flat (no folders). */
  private async listBucket(bucket: Bucket, prefix: string, cursor: string | null, limit: number): Promise<{ objects: { path: string; at: number }[]; next: string | null }> {
    const { data, error } = await this.db.storage
      .from(bucket)
      .listV2({ prefix, limit, sortBy: { column: 'name', order: 'asc' }, ...(cursor === null ? {} : { cursor }) });
    if (error) throw new DbError(`list_${bucket}`, '', error.message);
    const objects = data.objects.flatMap((o) => {
      // The whole path is the key where storage gives one (its name may then be the last segment).
      const path: unknown = o.key ?? o.name;
      if (typeof path !== 'string' || !path.startsWith(prefix)) return [];
      // The later of its creation and its last overwrite; NaN when either does not parse.
      return [{ path, at: Math.max(Date.parse(o.created_at), Date.parse(o.updated_at)) }];
    });
    return { objects, next: data.hasNext && data.nextCursor ? data.nextCursor : null };
  }

  async claimAvatar(userId: string, upload: boolean): Promise<'ok' | 'too_fast' | 'no_profile'> {
    const answer = await data('avatar_claim', this.db.rpc('avatar_claim', { p_user: userId, p_upload: upload }));
    if (answer === 'ok' || answer === 'too_fast' || answer === 'no_profile') return answer;
    throw new DbError('avatar_claim', '', `unexpected answer ${JSON.stringify(answer)}`);
  }

  /** Cached 300 s: a hidden avatar's file may be served from a cache that long after it goes. */
  async putAvatar(path: string, bytes: Uint8Array, type: string): Promise<boolean> {
    const { error } = await this.db.storage.from(AVATAR_BUCKET).upload(path, bytes, { upsert: true, contentType: type, cacheControl: '300' });
    return error === null;
  }

  /** Built from this project's origin and the path's id and extension alone; a path that is no avatar's throws. */
  avatarPublicUrl(path: string, v: number): string {
    const of = avatarOfPath(path);
    if (of === null) throw new Error(`avatarPublicUrl: no avatar's path: ${JSON.stringify(path)}`);
    return storageAvatarUrl(this.origin, of.userId, of.ext, v);
  }

  async setAvatarUrl(userId: string, url: string | null): Promise<boolean> {
    const rows = await data('setAvatarUrl', this.db.from('profiles').update({ avatar_url: url }).eq('id', userId).select('id'));
    return Array.isArray(rows) && rows.length > 0;
  }

  /** In batches of IDS_BATCH; an id that is no UUID has none. A path only where both flags read false. */
  async avatarPathsOf(userIds: readonly string[]): Promise<{ userId: string; path: string | null }[]> {
    const ids = [...new Set(userIds.filter((id) => UUID.test(id)))];
    const out: { userId: string; path: string | null }[] = [];
    for (let i = 0; i < ids.length; i += IDS_BATCH) {
      const rows = await data('avatarPathsOf', this.db.from('profiles').select('id, avatar_url, banned, avatar_hidden').in('id', ids.slice(i, i + IDS_BATCH)));
      if (!Array.isArray(rows)) throw new DbError('avatarPathsOf', '', 'an answer that is no list of profiles');
      for (const r of rows as Record<string, unknown>[]) {
        if (typeof r.id !== 'string') continue;
        const shown = r.banned === false && r.avatar_hidden === false;
        out.push({ userId: r.id, path: shown && typeof r.avatar_url === 'string' ? storageAvatarPath(r.avatar_url, this.origin) : null });
      }
    }
    return out;
  }

  async hiddenAvatars(limit: number): Promise<string[]> {
    const rows = await data('hidden_avatar_owners', this.db.rpc('hidden_avatar_owners', { p_limit: limit }));
    // An answer of another shape throws: never read as fewer players to clean.
    if (!Array.isArray(rows) || !rows.every((id): id is string => typeof id === 'string')) throw new DbError('hidden_avatar_owners', '', 'an answer that is no list of ids');
    return rows;
  }

  async clearAvatarUrls(userIds: readonly string[]): Promise<void> {
    for (let i = 0; i < userIds.length; i += IDS_BATCH) {
      await data('clearAvatarUrls', this.db.from('profiles').update({ avatar_url: null }).in('id', userIds.slice(i, i + IDS_BATCH)));
    }
  }

  async claimBanner(userId: string, upload: boolean): Promise<'ok' | 'too_fast' | 'no_profile' | 'not_supporter'> {
    const answer = await data('banner_claim', this.db.rpc('banner_claim', { p_user: userId, p_upload: upload }));
    if (answer === 'ok' || answer === 'too_fast' || answer === 'no_profile' || answer === 'not_supporter') return answer;
    throw new DbError('banner_claim', '', `unexpected answer ${JSON.stringify(answer)}`);
  }

  /** As `type` (the sniffed one), cached 300 s: a hidden or removed banner's file may be served from a cache that long after it goes. */
  async putBanner(path: string, bytes: Uint8Array, type: string): Promise<boolean> {
    const { error } = await this.db.storage.from(BANNER_BUCKET).upload(path, bytes, { upsert: true, contentType: type, cacheControl: '300' });
    return error === null;
  }

  /** banner_at and banner_ext in one update: the database holds them set or cleared together. */
  async stampBanner(userId: string, stamp: { at: number; ext: BannerExt } | null): Promise<boolean> {
    const set = stamp === null ? { banner_at: null, banner_ext: null } : { banner_at: new Date(stamp.at).toISOString(), banner_ext: stamp.ext };
    const rows = await data('stampBanner', this.db.from('profiles').update(set).eq('id', userId).select('id'));
    return Array.isArray(rows) && rows.length > 0;
  }

  async clearBannerStamps(userIds: readonly string[]): Promise<void> {
    for (let i = 0; i < userIds.length; i += IDS_BATCH) {
      await data('clearBannerStamps', this.db.from('profiles').update({ banner_at: null, banner_ext: null }).in('id', userIds.slice(i, i + IDS_BATCH)));
    }
  }

  /** In batches of IDS_BATCH; an id that is no UUID has none, nor a stamp whose format is off the list. */
  async stampedBanners(userIds: readonly string[]): Promise<string[]> {
    const ids = [...new Set(userIds.filter((id) => UUID.test(id)))];
    const out: string[] = [];
    for (let i = 0; i < ids.length; i += IDS_BATCH) {
      const rows = await data('stampedBanners', this.db.from('profiles').select('id,banner_ext').in('id', ids.slice(i, i + IDS_BATCH)).not('banner_at', 'is', null));
      if (!Array.isArray(rows)) throw new DbError('stampedBanners', '', 'an answer that is no list of profiles');
      for (const r of rows as { id?: unknown; banner_ext?: unknown }[]) if (typeof r.id === 'string' && isBannerExt(r.banner_ext)) out.push(bannerPath(r.id, r.banner_ext));
    }
    return out;
  }

  async listBanners(prefix: string, cursor: string | null, limit: number): Promise<{ banners: { path: string; at: number }[]; next: string | null }> {
    const { objects, next } = await this.listBucket(BANNER_BUCKET, prefix, cursor, limit);
    return { banners: objects, next };
  }

  async lapsedBanners(before: number, limit: number): Promise<string[]> {
    const rows = await data('banner_lapsed_owners', this.db.rpc('banner_lapsed_owners', { p_before: new Date(before).toISOString(), p_limit: limit }));
    // An answer of another shape throws: never read as fewer players to clean.
    if (!Array.isArray(rows) || !rows.every((id): id is string => typeof id === 'string')) throw new DbError('banner_lapsed_owners', '', 'an answer that is no list of ids');
    return rows;
  }

  /**
   * The log paths of the runs of every user from the paths' lowest user id to their highest (the
   * primary key's range, so a page of the bucket in path order is one read), in pages by key. Only
   * an empty page ends it: the server's row cap may be below RUNS_PAGE, and missing a run here would
   * delete its log.
   */
  async logsInUse(paths: readonly string[]): Promise<string[]> {
    const users = paths.flatMap((p) => LOG_USER.exec(p)?.[1] ?? []).sort();
    if (users.length === 0) return [];
    const named = new Set<unknown>();
    let after: { userId: string; id: string } | null = null;
    for (;;) {
      let q = this.db.from('runs').select('user_id, id, log_path').gte('user_id', users[0]).lte('user_id', users[users.length - 1]).not('log_path', 'is', null);
      if (after) q = q.or(`user_id.gt.${after.userId},and(user_id.eq.${after.userId},id.gt.${after.id})`);
      const rows = await data('logsInUse', q.order('user_id').order('id').limit(RUNS_PAGE));
      if (!Array.isArray(rows)) throw new DbError('logsInUse', '', 'an answer that is no list of runs');
      if (rows.length === 0) break;
      for (const r of rows as { log_path?: unknown }[]) named.add(r.log_path);
      const last = rows[rows.length - 1] as { user_id?: unknown; id?: unknown };
      if (typeof last.user_id !== 'string' || typeof last.id !== 'string') throw new DbError('logsInUse', '', 'a run without its key');
      after = { userId: last.user_id, id: last.id };
    }
    return paths.filter((p) => named.has(p));
  }

  /** daily_write: the row's columns by name; the user is p_user, never the row's. */
  async writeDaily(userId: string, row: DailyRow): Promise<boolean> {
    const p_row = { run_id: row.runId, day: row.day, at: row.at, score: row.score, accuracy: row.accuracy, cm360: row.cm360, held: row.held };
    const answer = await data('daily_write', this.db.rpc('daily_write', { p_user: userId, p_row }));
    if (typeof answer !== 'boolean') throw new DbError('daily_write', '', `unexpected answer ${JSON.stringify(answer)}`);
    return answer;
  }

  /** daily_top always answers one row: an empty board is (null, 0). */
  async dailyTop(day: number): Promise<{ top: number | null; total: number }> {
    const rows = await data('daily_top', this.db.rpc('daily_top', { p_day: day }));
    const r: unknown = Array.isArray(rows) && rows.length === 1 ? rows[0] : null;
    const { top, total } = (typeof r === 'object' && r !== null ? r : {}) as Record<string, unknown>;
    if ((top !== null && num(top) === null) || typeof total !== 'number' || !Number.isSafeInteger(total)) throw new DbError('daily_top', '', `unexpected answer ${JSON.stringify(rows)}`);
    return { top: top === null ? null : (top as number), total };
  }

  /** A malformed answer throws: read as no best, it would make any run a new best. */
  async dailyBest(userId: string, day: number): Promise<number | null> {
    const best = await data('daily_best', this.db.rpc('daily_best', { p_user: userId, p_day: day }));
    if (best !== null && num(best) === null) throw new DbError('daily_best', '', `unexpected answer ${JSON.stringify(best)}`);
    return best as number | null;
  }

  /** daily_verdict answers no row for a run with no daily row, else one. */
  async dailyVerdict(userId: string, runId: string): Promise<{ day: number; held: boolean } | null> {
    const rows = await data('daily_verdict', this.db.rpc('daily_verdict', { p_user: userId, p_run: runId }));
    if (!Array.isArray(rows) || rows.length > 1) throw new DbError('daily_verdict', '', `unexpected answer ${JSON.stringify(rows)}`);
    if (rows.length === 0) return null;
    const { day, held } = (typeof rows[0] === 'object' && rows[0] !== null ? rows[0] : {}) as Record<string, unknown>;
    if (typeof day !== 'number' || !Number.isSafeInteger(day) || typeof held !== 'boolean') throw new DbError('daily_verdict', '', `unexpected answer ${JSON.stringify(rows)}`);
    return { day, held };
  }

  async dailyRankOf(userId: string, day: number): Promise<{ rank: number; total: number } | null> {
    const rows = await data('daily_rank', this.db.rpc('daily_rank', { p_day: day, p_user: userId }));
    const r: unknown = Array.isArray(rows) ? rows[0] : null;
    if (typeof r !== 'object' || r === null) return null;
    const { rank, total } = r as { rank: unknown; total: unknown };
    return typeof rank === 'number' && typeof total === 'number' ? { rank, total } : null;
  }

  // Rooms (20261204000022_rooms.sql): each method is its rpc, through data() (an error throws); an
  // answer the function never gives throws too, so a route answers 500 rather than act on it.

  async roomCreate(userId: string, code: string, settings: StoredRoomSettings): Promise<{ id: string } | { error: 'taken' | 'busy' | 'too_fast' } | { error: 'have_room'; code: string }> {
    const a = obj(await data('room_create', this.db.rpc('room_create', { p_user: userId, p_code: code, p_settings: settings })));
    if (a && typeof a.id === 'string' && UUID.test(a.id)) return { id: a.id };
    if (a?.error === 'have_room' && typeof a.code === 'string') return { error: 'have_room', code: a.code };
    if (a && (a.error === 'taken' || a.error === 'busy' || a.error === 'too_fast')) return { error: a.error };
    throw unexpected('room_create', a);
  }

  async roomJoin(userId: string, code: string): Promise<{ id: string } | { error: 'not_found' | 'full' | 'kicked' | 'locked' | 'too_fast' }> {
    const a = obj(await data('room_join', this.db.rpc('room_join', { p_user: userId, p_code: code })));
    if (a && typeof a.id === 'string' && UUID.test(a.id)) return { id: a.id };
    if (a && oneOf(a.error, JOIN_ERRORS)) return { error: a.error };
    throw unexpected('room_join', a);
  }

  async roomSettings(userId: string, code: string, settings: StoredRoomSettings): Promise<'ok' | 'not_found' | 'not_host' | 'busy' | 'banned'> {
    const a = await data('room_settings', this.db.rpc('room_settings', { p_user: userId, p_code: code, p_settings: settings }));
    if (oneOf(a, SETTINGS_ANSWERS)) return a;
    throw unexpected('room_settings', a);
  }

  async roomStart(
    userId: string,
    code: string,
    seed: number,
    force: boolean,
  ): Promise<{ round: number; goAt: number } | { error: 'not_found' | 'not_host' | 'busy' | 'not_ready' | 'need_2' | 'over' | 'banned' | 'too_fast' }> {
    const a = obj(await data('room_start', this.db.rpc('room_start', { p_user: userId, p_code: code, p_seed: seed, p_force: force })));
    const goAt = a ? msOf(a.go_at) : null;
    if (a && Number.isSafeInteger(a.round) && goAt !== null) return { round: a.round as number, goAt };
    if (a && oneOf(a.error, START_ERRORS)) return { error: a.error };
    throw unexpected('room_start', a);
  }

  /** room_round: snake case to RoomRoundRow; the seed (a bigint column) as the client's JS number, the times as ms. */
  async roomRound(userId: string, code: string, claim: number | null): Promise<RoomRoundRow | null> {
    const raw = await data('room_round', this.db.rpc('room_round', { p_user: userId, p_code: code, p_claim: claim }));
    if (raw === null) return null;
    const a = obj(raw);
    const seed = a ? seedOf(a.seed) : undefined;
    const goAt = a ? msOf(a.go_at) : null;
    const deadline = a ? msOf(a.deadline) : null;
    const now = a ? msOf(a.now) : null;
    const config = a ? obj(a.config) : null;
    if (
      !a ||
      typeof a.room_id !== 'string' ||
      !UUID.test(a.room_id) ||
      !Number.isSafeInteger(a.round) ||
      config === null ||
      seed === undefined ||
      goAt === null ||
      deadline === null ||
      !Array.isArray(a.roster) ||
      !a.roster.every((u) => typeof u === 'string' && UUID.test(u)) ||
      typeof a.closed !== 'boolean' ||
      !(a.mine === null || oneOf(a.mine, ROOM_STATUSES)) ||
      !(a.claim === null || a.claim === 'ok' || a.claim === 'pending' || a.claim === 'too_fast') ||
      now === null
    ) {
      throw unexpected('room_round', raw);
    }
    return { roomId: a.room_id, round: a.round as number, config: config as unknown as RoundConfig, seed, goAt, deadline, roster: [...(a.roster as string[])], closed: a.closed, mine: a.mine as RoomStatus | null, claim: a.claim as RoomRoundRow['claim'], now };
  }

  async roomSubmit(userId: string, roomId: string, round: number, result: RoomResultRow): Promise<{ fresh: boolean; result: RoomResultStored } | { error: 'no_round' }> {
    // standing is left out when there is none (null), as room_submit stores null for it either way
    const p_result = { status: result.status, reason: result.reason, score: result.score, hits: result.hits, shots: result.shots, accuracy: result.accuracy, ...(result.standing !== null && { standing: result.standing }) };
    const a = obj(await data('room_submit', this.db.rpc('room_submit', { p_user: userId, p_room: roomId, p_round: round, p_result })));
    if (a?.error === 'no_round') return { error: 'no_round' };
    const r = a ? obj(a.result) : null;
    if (
      a &&
      typeof a.fresh === 'boolean' &&
      r &&
      oneOf(r.status, ROOM_STATUSES) &&
      (r.reason === null || typeof r.reason === 'string') &&
      num(r.score) !== null &&
      Number.isSafeInteger(r.hits) &&
      Number.isSafeInteger(r.shots) &&
      num(r.accuracy) !== null
    ) {
      return { fresh: a.fresh, result: { status: r.status, reason: r.reason as string | null, score: r.score as number, hits: r.hits as number, shots: r.shots as number, accuracy: r.accuracy as number } };
    }
    throw unexpected('room_submit', a);
  }

  async roomArcade(roomId: string, round: number): Promise<{ attacks: RoomAttackOf[]; results: { userId: string; status: RoomStatus; standing: number | null }[] }> {
    const raw = await data('room_arcade_of', this.db.rpc('room_arcade_of', { p_room: roomId, p_round: round }));
    const a = obj(raw);
    if (a && Array.isArray(a.attacks) && Array.isArray(a.results)) {
      const attacks: RoomAttackOf[] = [];
      for (const x of a.attacks) {
        const k = obj(x);
        if (k && typeof k.from === 'string' && typeof k.to === 'string' && Number.isSafeInteger(k.seq) && oneOf(k.kind, ATTACK_KINDS) && (ATTACK_LEVELS as readonly unknown[]).includes(k.level) && Number.isSafeInteger(k.sentMs) && Number.isSafeInteger(k.atMs)) {
          attacks.push({ from: k.from, to: k.to, seq: k.seq as number, kind: k.kind, level: k.level as Level, sentMs: k.sentMs as number, atMs: k.atMs as number });
        } else throw unexpected('room_arcade_of', raw);
      }
      const results: { userId: string; status: RoomStatus; standing: number | null }[] = [];
      for (const x of a.results) {
        const y = obj(x);
        if (y && typeof y.user === 'string' && oneOf(y.status, ROOM_STATUSES) && (y.standing === null || num(y.standing) !== null)) {
          results.push({ userId: y.user, status: y.status, standing: y.standing === null ? null : (y.standing as number) });
        } else throw unexpected('room_arcade_of', raw);
      }
      return { attacks, results };
    }
    throw unexpected('room_arcade_of', raw);
  }

  async roomsCleanup(): Promise<{ closed: number; deleted: number }> {
    const a = obj(await data('rooms_cleanup', this.db.rpc('rooms_cleanup')));
    if (a && Number.isSafeInteger(a.closed) && Number.isSafeInteger(a.deleted)) return { closed: a.closed as number, deleted: a.deleted as number };
    throw unexpected('rooms_cleanup', a);
  }
}

const JOIN_ERRORS = ['not_found', 'full', 'kicked', 'locked', 'too_fast'] as const;
const SETTINGS_ANSWERS = ['ok', 'not_found', 'not_host', 'busy', 'banned'] as const;
const START_ERRORS = ['not_found', 'not_host', 'busy', 'not_ready', 'need_2', 'over', 'banned', 'too_fast'] as const;
const ROOM_STATUSES = ['ok', 'void', 'dnf'] as const;
const ATTACK_LEVELS: readonly Level[] = [1, 2, 3, 4];

const obj = (v: unknown): Record<string, unknown> | null => (typeof v === 'object' && v !== null && !Array.isArray(v) ? (v as Record<string, unknown>) : null);
const oneOf = <T extends string>(v: unknown, list: readonly T[]): v is T => (list as readonly unknown[]).includes(v);
const unexpected = (call: string, answer: unknown) => new DbError(call, '', `unexpected answer ${JSON.stringify(answer)}`);
/** Epoch ms as room_ms gives it: a JSON number (in jsonb), or a bigint's decimal text or BigInt from a driver; else null. */
function msOf(v: unknown): number | null {
  const n = typeof v === 'bigint' ? Number(v) : typeof v === 'string' && /^-?\d{1,16}$/.test(v) ? Number(v) : v;
  return Number.isSafeInteger(n) ? (n as number) : null;
}

/** The service-role client: no session of its own to keep or refresh. */
export function serviceClient(url: string, secretKey: string, fetchImpl?: typeof fetch): SupabaseClient {
  return createClient(url, secretKey, {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
    ...(fetchImpl ? { global: { fetch: fetchImpl } } : {}),
  });
}

export function supabaseServerStore(url: string, secretKey: string): ServerStore {
  return new SupabaseServerStore(serviceClient(url, secretKey), url);
}
