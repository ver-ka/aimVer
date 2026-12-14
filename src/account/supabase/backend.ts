// The Backend over Supabase, in the browser, with the publishable key: the player's own rows under
// row-level security, the public reads through the functions of the migrations, the logs bucket's
// reads under its policy, and the server's routes (/api/tickets,
// /api/runs, /api/avatar, /api/banner, /api/account/delete) with the session's access token. Held to the same contract as the fake (contract.ts; Task 24 runs
// it against the real project).

import { StorageApiError, createClient, isAuthRetryableFetchError, type Session, type SupabaseClient } from '@supabase/supabase-js';
import type { RunSummary } from '../../store';
import type { AccountExport, Backend, UnreadRow, BestRow, BoardRow, DailyDay, DailyMe, Doc, DocKind, Page, ProfilePage, Provider, PublicRun, RecentRow, Res, RunRow, SeasonPodium, SeriesPoint, SessionUser, SubmitError, SubmitResult, Ticket } from '../backend';
import { ROOM_ATTACK_ERRORS, ROOM_JOIN_ERRORS, ROOM_SETTINGS_ERRORS, ROOM_START_ERRORS, roomCreateResOf, roomResOf, roomSubmitResOf, submitResOf } from '../backend';
import type { AttackRow, AttackSend, RoomAttackError, RoomCreateRes, RoomJoinError, RoomRun, RoomSettingsError, RoomStartError, RoomStateRes, RoomSubmitError } from '../backend';
import type { RoomBus } from '../../rooms/bus';
import { ATTACK_KINDS, type AttackKind } from '../../sim';
import type { RoomStatus } from '../../rooms/score';
import type { RoomSettingsInput } from '../../rooms/settings';
import type { RoomAction, RoomActError, RoomPeek } from '../../rooms/state';
import { SupabaseRoomBus } from './roomBus';
import { avatarResOf, checkAvatar, encodeAvatar, isStorageAvatar, type EncodeAvatar } from '../avatarUpload';
import { isBadgeId } from '../badges';
import { isNameColourId } from '../nameColours';
import { bannerResOf, checkBanner, encodeBanner, storageBannerUrl, type BannerError, type EncodeBanner } from '../bannerUpload';
import { PAGE_SIZE, type Board } from '../boards';
import type { OwnProfile, ProfilePatch } from '../profile';
import { isSeason, utcDay } from '../periods';
import { repairSocials } from '../socials';
import { parseRunSummary } from '../summary';
import { parseTicket } from '../ticket';
import type { DailyToday } from '../../daily/def';
import { streakOf } from '../../daily/streak';
import {
  bestRowOf,
  boardRowOf,
  cursorOf,
  dailyDayOf,
  dailyMeOf,
  dailyTodayOf,
  docOf,
  errorOf,
  inList,
  keysetAfter,
  reaching,
  parseCursor,
  profileOfRow,
  publicProfileOfJson,
  publicRunOf,
  recentRowOf,
  roomPeekOf,
  roomPeeksOf,
  roomReadOf,
  rowOfDoc,
  rowOfRun,
  runRowOf,
  seasonRowOf,
  seriesPointOf,
  sessionUserOf,
  timed,
  type ServiceError,
} from './map';

/** How the backend reaches the app's own routes: same-origin fetch, or (in the live test) the cores in-process. */
export type Api = (path: string, init: RequestInit) => Promise<Response>;

// Where the browser keeps the session (localStorage): client.ts, which reads it without this chunk.
import { AUTH_STORAGE_KEY } from '../client';
export { AUTH_STORAGE_KEY };

/** The user of the session held in `storage`, refreshed or not; null when none is held. */
export function storedUser(storage: Pick<Storage, 'getItem'>): unknown {
  try {
    const s: unknown = JSON.parse(storage.getItem(AUTH_STORAGE_KEY) ?? 'null');
    return typeof s === 'object' && s !== null ? ((s as { user?: unknown }).user ?? null) : null;
  } catch {
    return null;
  }
}

/** Rows a pull asks for at once (PostgREST's default max-rows on Supabase). */
const PULL_MAX = 1000;
/** Ids in one delete filter, so its URL stays short. */
const DELETE_BATCH = 100;
const PROFILE_COLUMNS =
  'id, handle, avatar_url, bio, country, socials, setup, finder, badge, avatar_hidden, show_setup, show_finder, handle_changed_at, created_at, supporter_until, supporter_months, name_colour, banner_at, banner_ext, banner_hidden';
const RUN_COLUMNS = 'id, data, verified, held, log_path, updated_at';
const DOC_COLUMNS = 'kind, id, data, changed_at, deleted, updated_at';
const DOC_KINDS: readonly DocKind[] = ['settings', 'finder', 'preset', 'playlist'];
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const DAY = /^\d{4}-\d{2}-\d{2}$/;
/** A daily's number as the reads take it: a whole number of at least 1 (the fake checks the same). */
const dailyDayOk = (day: number) => Number.isSafeInteger(day) && day >= 1;

const FAILED = { ok: false, error: 'failed' } as const;
const OFFLINE = { ok: false, error: 'offline' } as const;
/** A push the database's checks refuse (or would): sending it again cannot help. */
const INVALID = { ok: false, error: 'invalid' } as const;
const ok = <T>(data: T) => ({ ok: true, data }) as const;

type Row = Record<string, unknown>;
type Fail<E extends string> = { ok: false; error: 'offline' | 'failed' | E };

const notNull = <T>(v: T | null): v is T => v !== null;
const isObjectOrNull = (v: unknown) => v === null || (typeof v === 'object' && !Array.isArray(v));
const online = () => typeof navigator === 'undefined' || navigator.onLine !== false;

/** A thrown error as a call's answer: its meaning when the call may answer it, else `failed`. */
function failure<E extends ServiceError>(e: unknown, allowed: readonly E[]): Fail<E> {
  const error = errorOf(e, online());
  if (error === 'offline' || error === 'failed') return { ok: false, error };
  return (allowed as readonly ServiceError[]).includes(error) ? { ok: false, error: error as E } : FAILED;
}

/** A doc the database would take, keyed so a cursor can name it (no `|` in its id, pre-flight N8). */
function docOk(d: Doc): boolean {
  if (typeof d !== 'object' || d === null || !DOC_KINDS.includes(d.kind) || typeof d.id !== 'string') return false;
  if (d.id === '' || d.id.includes('|') || typeof d.deleted !== 'boolean') return false;
  if (typeof d.changedAt !== 'string' || !Number.isFinite(Date.parse(d.changedAt))) return false;
  // A tombstone's data is not stored (map.ts docOf); a live doc needs some.
  return d.deleted || (d.data !== null && d.data !== undefined);
}

/** The patch as columns of public.profiles, or 'invalid' for a field of the wrong type (as the fake checks). */
function columnsOf(patch: ProfilePatch): Row | 'invalid' {
  const { handle, bio, country, socials, setup, finder, showSetup, showFinder, badgeChoice, nameColour } = patch;
  const cols: Row = {};
  if (handle !== undefined) cols.handle = handle;
  if (bio !== undefined) cols.bio = bio;
  if (country !== undefined) cols.country = country;
  // Stored as the fake stores them: unknown platforms and invalid values dropped.
  if (socials !== undefined) cols.socials = repairSocials(socials);
  if (setup !== undefined) cols.setup = setup;
  if (finder !== undefined) cols.finder = finder;
  if (showSetup !== undefined) cols.show_setup = showSetup;
  if (showFinder !== undefined) cols.show_finder = showFinder;
  if (badgeChoice !== undefined) cols.badge = badgeChoice;
  if (nameColour !== undefined) cols.name_colour = nameColour;
  if (bio !== undefined && typeof bio !== 'string') return 'invalid';
  if (country !== undefined && country !== null && typeof country !== 'string') return 'invalid';
  if (!isObjectOrNull(setup ?? null) || !isObjectOrNull(finder ?? null)) return 'invalid';
  if ((showSetup !== undefined && typeof showSetup !== 'boolean') || (showFinder !== undefined && typeof showFinder !== 'boolean')) return 'invalid';
  // Likewise the badges' ids (profiles_badge_check).
  if (badgeChoice !== undefined && badgeChoice !== null && !isBadgeId(badgeChoice)) return 'invalid';
  // And the name colours (profiles_name_colour_check), supporter or not: the reads show it only while one.
  if (nameColour !== undefined && nameColour !== null && !isNameColourId(nameColour)) return 'invalid';
  return cols;
}

export class SupabaseBackend implements Backend {
  readonly kind = 'supabase';

  constructor(
    private readonly db: SupabaseClient,
    private readonly api: Api,
    /** The user of the session the browser holds, read without the auth client (storedUser). */
    private readonly held: () => unknown = () => null,
    /** How an avatar is cropped and re-encoded before it goes up: encodeAvatar by default. */
    private readonly encodeAvatarFile: EncodeAvatar = encodeAvatar,
    /** How a banner is re-encoded before it goes up: encodeBanner by default. */
    private readonly encodeBannerFile: EncodeBanner = encodeBanner,
  ) {
    // The latest access token, for a request that must go out synchronously (a keepalive forfeit as
    // the page goes): kept from the auth state (a sign in, a refresh, a sign out) and from each read
    // of the session.
    try {
      this.db.auth.onAuthStateChange((_event, session) => {
        this.token = session?.access_token ?? null;
      });
    } catch {
      // No auth client to listen to (a server-side reader): no token, and no keepalive forfeit.
    }
  }

  /** The latest access token known; null when none (signed out, or not yet read). */
  private token: string | null = null;

  /** The project's storage origin (its URL's), which a custom avatar's URL must be under; null when it does not read. */
  private get origin(): string | null {
    try {
      return new URL(this.db.storage.from('avatars').getPublicUrl('x').data.publicUrl).origin;
    } catch {
      return null;
    }
  }

  /**
   * The session, refreshed when due; `offline` when one is held but its refresh could not reach the
   * auth server (it stays held). Never throws.
   */
  private async current(): Promise<{ session: Session | null; offline: boolean }> {
    try {
      const { data, error } = await this.db.auth.getSession();
      if (data.session !== null || error === null) this.token = data.session?.access_token ?? null;
      return { session: data.session, offline: data.session === null && error !== null && isAuthRetryableFetchError(error) };
    } catch {
      return { session: null, offline: false };
    }
  }

  /** A call whose throw is answered as its meaning (failure). */
  private async call<T, E extends ServiceError = never>(allowed: readonly E[], fn: () => Promise<Res<T, E>>): Promise<Res<T, E>> {
    try {
      return await fn();
    } catch (e) {
      return failure(e, allowed);
    }
  }

  /** A call on the player's own data: `failed` while signed out, `offline` (unasked) while the browser is. */
  private own<T, E extends ServiceError = never>(allowed: readonly E[], fn: (s: Session) => Promise<Res<T, E>>): Promise<Res<T, E>> {
    return this.call(allowed, async () => {
      if (!online()) return OFFLINE;
      const { session, offline } = await this.current();
      if (session === null) return offline ? OFFLINE : FAILED;
      return fn(session);
    });
  }

  /**
   * The player the browser holds a session for, online or not (pre-flight S7): offline, the held
   * session is read as it is, without waiting on a refresh that cannot reach the auth server.
   */
  async session(): Promise<SessionUser | null> {
    if (!online()) return sessionUserOf(this.held());
    const { session, offline } = await this.current();
    if (session) return sessionUserOf(session.user);
    return offline ? sessionUserOf(this.held()) : null;
  }

  onSession(cb: (u: SessionUser | null) => void): () => void {
    let live = true;
    // undefined until the client reports the session it started with, which is not a change.
    let last: string | null | undefined;
    const { data } = this.db.auth.onAuthStateChange((event, session) => {
      const user = session ? sessionUserOf(session.user) : null;
      const id = user?.id ?? null;
      if (event === 'INITIAL_SESSION') {
        last = id;
        return;
      }
      // A token refresh or user update keeps the player: only a change of player is reported.
      if (id === last) return;
      last = id;
      // Outside the auth client's lock, so cb may call the backend at once.
      setTimeout(() => {
        if (live) cb(user);
      }, 0);
    });
    return () => {
      live = false;
      data.subscription.unsubscribe();
    };
  }

  /** Leaves the page for the provider; when that cannot start (the auth client's error), the promise rejects with it. */
  async signIn(provider: Provider): Promise<void> {
    const { error } = await this.db.auth.signInWithOAuth({ provider, options: { redirectTo: `${location.origin}/auth/callback` } });
    if (error) throw error;
  }

  async signOut(): Promise<void> {
    // This device only: it works offline, and other devices stay signed in.
    await this.db.auth.signOut({ scope: 'local' });
  }

  /** The player's `profiles` row as the database holds it, or null for none. */
  private async rawProfile(uid: string): Promise<UnreadRow | null> {
    const { data } = await this.db.from('profiles').select(PROFILE_COLUMNS).eq('id', uid).maybeSingle().throwOnError();
    return data as UnreadRow | null;
  }

  /** The player's profile, or null for none; a row that does not map is an error. */
  private async profileRow(uid: string): Promise<OwnProfile | null> {
    const data = await this.rawProfile(uid);
    if (data === null) return null;
    const p = profileOfRow(data, this.origin);
    if (p === null) throw new Error('profile row');
    return p;
  }

  ownProfile(): Promise<Res<OwnProfile | null>> {
    return this.own([], async (s) => ok(await this.profileRow(s.user.id)));
  }

  claimHandle(handle: string): Promise<Res<OwnProfile, 'taken' | 'invalid'>> {
    return this.own(['taken', 'invalid'] as const, async (s) => {
      // No avatar: the provider's picture is copied into storage afterwards (src/account/adoptAvatar.ts),
      // never stored as a link.
      const row = { id: s.user.id, handle };
      const { data } = await this.db.from('profiles').insert(row).select(PROFILE_COLUMNS).single().throwOnError();
      const p = profileOfRow(data, this.origin);
      return p ? ok(p) : FAILED;
    });
  }

  updateProfile(patch: ProfilePatch): Promise<Res<OwnProfile, 'taken' | 'invalid' | 'cooldown'>> {
    return this.own(['taken', 'invalid', 'cooldown'] as const, async (s) => {
      const cols = columnsOf(patch);
      if (cols === 'invalid') return { ok: false, error: 'invalid' };
      if (Object.keys(cols).length === 0) {
        const p = await this.profileRow(s.user.id);
        return p ? ok(p) : FAILED;
      }
      // No profile to update: no row comes back, which single() answers as an error (failed).
      const { data } = await this.db.from('profiles').update(cols).eq('id', s.user.id).select(PROFILE_COLUMNS).single().throwOnError();
      const p = profileOfRow(data, this.origin);
      return p ? ok(p) : FAILED;
    });
  }

  profile(handle: string): Promise<Res<ProfilePage | null>> {
    return this.call([], async () => {
      const { data } = await this.db.rpc('profile_page', { p_handle: handle }).throwOnError();
      if (data === null) return ok(null);
      const page = publicProfileOfJson(data, this.origin);
      return page ? ok(page) : FAILED;
    });
  }

  bests(userId: string): Promise<Res<BestRow[]>> {
    return this.call([], async () => {
      if (!UUID.test(userId)) return ok([]);
      const { data } = await this.db.rpc('profile_bests', { p_user: userId }).throwOnError();
      return ok(rows(data).map(bestRowOf).filter(notNull));
    });
  }

  activity(userId: string, sinceDay: string): Promise<Res<{ day: string; runs: number }[]>> {
    return this.call([], async () => {
      if (typeof sinceDay !== 'string' || !DAY.test(sinceDay) || !Number.isFinite(Date.parse(sinceDay)) || utcDay(sinceDay) !== sinceDay) return FAILED;
      if (!UUID.test(userId)) return ok([]);
      const { data } = await this.db.rpc('profile_activity', { p_user: userId, p_since: sinceDay }).throwOnError();
      return ok(
        rows(data)
          .filter((r) => typeof r.day === 'string' && Number.isSafeInteger(r.runs))
          .map((r) => ({ day: r.day as string, runs: r.runs as number })),
      );
    });
  }

  recent(userId: string): Promise<Res<RecentRow[]>> {
    return this.call([], async () => {
      if (!UUID.test(userId)) return ok([]);
      const { data } = await this.db.rpc('profile_recent', { p_user: userId }).throwOnError();
      return ok(rows(data).map(recentRowOf).filter(notNull));
    });
  }

  series(userId: string, board: Board): Promise<Res<SeriesPoint[]>> {
    return this.call([], async () => {
      if (!UUID.test(userId)) return ok([]);
      const { data } = await this.db.rpc('profile_series', { p_user: userId, p_drill: board.drill, p_duration_ms: board.durationMs }).throwOnError();
      return ok(rows(data).map(seriesPointOf).filter(notNull));
    });
  }

  private boardPage(board: Board, since: string | null, limit: number, offset: number) {
    const args = { p_drill: board.drill, p_duration_ms: board.durationMs, p_since: since, p_limit: limit, p_offset: offset };
    return this.db.rpc('board_page', args).throwOnError();
  }

  board(board: Board, since: string | null, page: number): Promise<Res<{ rows: BoardRow[]; total: number }>> {
    return this.call([], async () => {
      if ((since !== null && !Number.isFinite(Date.parse(since))) || !Number.isInteger(page) || page < 1) return FAILED;
      const raw = rows((await this.boardPage(board, since, PAGE_SIZE, (page - 1) * PAGE_SIZE)).data);
      // A page past the end has no row to carry the board's size: the first row is asked for it.
      const first = raw.length > 0 || page === 1 ? raw : rows((await this.boardPage(board, since, 1, 0)).data);
      const total = typeof first[0]?.total === 'number' ? first[0].total : 0;
      return ok({ rows: raw.map((r) => boardRowOf(r, this.origin)).filter(notNull), total });
    });
  }

  boardRank(board: Board, since: string | null, userId: string): Promise<Res<{ row: BoardRow; total: number } | null>> {
    return this.call([], async () => {
      if (since !== null && !Number.isFinite(Date.parse(since))) return FAILED;
      if (!UUID.test(userId)) return ok(null);
      const args = { p_drill: board.drill, p_duration_ms: board.durationMs, p_since: since, p_user: userId };
      const [raw] = rows((await this.db.rpc('board_rank', args).throwOnError()).data);
      const row = raw ? boardRowOf(raw, this.origin) : null;
      return ok(row && typeof raw.total === 'number' ? { row, total: raw.total } : null);
    });
  }

  /** GET /api/seasons (the CDN-cached read of season_podiums), no session. Rows of a month not finished here, or that do not read, are left out. */
  seasons(): Promise<Res<SeasonPodium[]>> {
    return this.call([], async () => {
      const res = await this.api('/api/seasons', { method: 'GET' });
      if (res.status !== 200) return FAILED;
      const list: unknown = await res.json().catch(() => null);
      if (!Array.isArray(list)) return FAILED;
      const now = new Date();
      return ok(list.map((r) => seasonRowOf(r, this.origin)).filter(notNull).filter((r) => isSeason(r.month, now)));
    });
  }

  /** GET /api/daily, no session: 200 through dailyTodayOf (an answer that does not read is failed), 404 null, anything else failed. */
  daily(): Promise<Res<DailyToday | null>> {
    return this.call([], async () => {
      const res = await this.api('/api/daily', { method: 'GET' });
      if (res.status === 404) return ok(null);
      if (res.status !== 200) return FAILED;
      const today = dailyTodayOf(await res.json().catch(() => null));
      return today ? ok(today) : FAILED;
    });
  }

  /** POST /api/tickets `{ daily: true, count }`, as tickets: any answer but 200, or a ticket without its day, is failed. */
  dailyTickets(count: number): Promise<Res<Ticket[]>> {
    return this.own([], async (s) => {
      const res = await this.route(s, '/api/tickets', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ daily: true, count }),
      });
      if (res.status !== 200) return FAILED;
      const list: unknown = ((await res.json().catch(() => null)) as { tickets?: unknown } | null)?.tickets;
      if (!Array.isArray(list)) return FAILED;
      const tickets = list.map(parseTicket);
      return tickets.every((t) => t !== null && t.daily !== undefined) ? ok(tickets as Ticket[]) : FAILED;
    });
  }

  private dailyPage(day: number, limit: number, offset: number) {
    return this.db.rpc('daily_page', { p_day: day, p_limit: limit, p_offset: offset }).throwOnError();
  }

  dailyBoard(day: number, page: number): Promise<Res<{ rows: BoardRow[]; total: number }>> {
    return this.call([], async () => {
      if (!dailyDayOk(day) || !Number.isInteger(page) || page < 1) return FAILED;
      const raw = rows((await this.dailyPage(day, PAGE_SIZE, (page - 1) * PAGE_SIZE)).data);
      // A page past the end has no row to carry the board's size: the first row is asked for it.
      const first = raw.length > 0 || page === 1 ? raw : rows((await this.dailyPage(day, 1, 0)).data);
      const total = typeof first[0]?.total === 'number' ? first[0].total : 0;
      return ok({ rows: raw.map((r) => boardRowOf(r, this.origin)).filter(notNull), total });
    });
  }

  /** daily_me; a user id that is no UUID has no row and no streak, unasked. An answer that does not read is failed. */
  dailyMe(day: number, userId: string): Promise<Res<DailyMe>> {
    return this.call([], async () => {
      if (!dailyDayOk(day)) return FAILED;
      if (!UUID.test(userId)) return ok({ own: null, streak: streakOf([]) });
      const { data } = await this.db.rpc('daily_me', { p_day: day, p_user: userId }).throwOnError();
      const me = dailyMeOf(data, this.origin);
      return me ? ok(me) : FAILED;
    });
  }

  /** daily_days; a user id that is no UUID has no days, unasked. A row that does not read fails the answer. */
  dailyDays(from: number, to: number, userId: string): Promise<Res<DailyDay[]>> {
    return this.call([], async () => {
      if (!dailyDayOk(from) || !dailyDayOk(to)) return FAILED;
      if (!UUID.test(userId)) return ok([]);
      const { data } = await this.db.rpc('daily_days', { p_user: userId, p_from: from, p_to: to }).throwOnError();
      const days = rows(data).map(dailyDayOf);
      return days.every(notNull) ? ok(days as DailyDay[]) : FAILED;
    });
  }

  run(userId: string, runId: string): Promise<Res<PublicRun | null>> {
    return this.call([], async () => {
      if (!UUID.test(userId) || !UUID.test(runId)) return ok(null);
      const { data } = await this.db.rpc('public_run', { p_user: userId, p_id: runId }).throwOnError();
      return ok(data === null ? null : publicRunOf(userId, data, this.origin));
    });
  }

  /** From the private logs bucket, as the reader: the bucket's policy opens only a counted run's log. */
  log(path: string): Promise<Res<Uint8Array | null>> {
    return this.call([], async () => {
      const { data, error } = await this.db.storage.from('logs').download(path);
      if (error) {
        // Missing, or closed by the policy (which reads as missing): no log. Anything else (a key
        // refused, the service failing) is an error.
        const notFound = error instanceof StorageApiError && (error.status === 404 || error.statusCode === '404' || error.code === 'NoSuchKey');
        if (notFound) return ok(null);
        throw error;
      }
      return ok(new Uint8Array(await data.arrayBuffer()));
    });
  }

  pushRuns(runs: readonly RunSummary[]): Promise<Res<null, 'quota' | 'capacity' | 'invalid'>> {
    return this.own(['quota', 'capacity', 'invalid'] as const, async (s) => {
      const summaries = runs.map(parseRunSummary);
      if (summaries.some((x) => x === null)) return INVALID;
      // One id once (the first), as one insert of them would.
      const byId = new Map<string, RunSummary>();
      for (const x of summaries as RunSummary[]) if (!byId.has(x.id)) byId.set(x.id, x);
      if (byId.size === 0) return ok(null);
      const rowsIn = [...byId.values()].map((summary) => rowOfRun(s.user.id, { summary, verified: false, held: false, logPath: null }));
      // Insert only: a run already stored is left alone.
      await this.db.from('runs').upsert(rowsIn, { onConflict: 'user_id,id', ignoreDuplicates: true }).throwOnError();
      return ok(null);
    });
  }

  /**
   * One page of the player's rows after `cursor`, in (updated_at, key…) order. A row that does not map
   * is skipped, the cursor still moving past it; a page of such rows alone is followed by the next,
   * so `rows` is empty only when no row remains.
   */
  private async pull<T>(
    table: 'runs' | 'docs',
    columns: string,
    keys: readonly string[],
    /** A row's key after updated_at, as the cursor's id (one text). */
    idOf: (r: Row) => string,
    /** A cursor's id back into the key's values, one per column of `keys`; null when it is none. */
    keyOf: (id: string) => string[] | null,
    map: (r: Row) => T | null,
    uid: string,
    cursor: string | null,
  ): Promise<Res<Page<T>>> {
    let after = parseCursor(cursor);
    if (cursor !== null && (after === null || keyOf(after.id) === null)) return FAILED;
    let out = cursor;
    for (;;) {
      let q = this.db.from(table).select(columns).eq('user_id', uid);
      if (after !== null) q = q.or(keysetAfter(['updated_at', ...keys], [after.updatedAt, ...keyOf(after.id)!]));
      for (const k of ['updated_at', ...keys]) q = q.order(k, { ascending: true });
      const raw = rows((await q.limit(PULL_MAX).throwOnError()).data);
      if (raw.length === 0) return ok({ rows: [], cursor: out });
      const last = raw[raw.length - 1];
      if (typeof last.updated_at !== 'string') throw new Error('row without updated_at');
      // The database's own text of updated_at, microseconds kept.
      out = cursorOf(last.updated_at, idOf(last));
      after = parseCursor(out);
      if (after === null || keyOf(after.id) === null) throw new Error('cursor');
      const mapped = raw.map(map).filter(notNull);
      if (mapped.length > 0) return ok({ rows: mapped, cursor: out });
    }
  }

  private pullRunsOf<T>(uid: string, cursor: string | null, map: (r: Row) => T | null) {
    return this.pull('runs', RUN_COLUMNS, ['id'], (r) => String(r.id), (id) => [id], map, uid, cursor);
  }

  private pullDocsOf<T>(uid: string, cursor: string | null, map: (r: Row) => T | null) {
    return this.pull('docs', DOC_COLUMNS, ['kind', 'id'], (r) => `${String(r.kind)}:${String(r.id)}`, docKeyOf, map, uid, cursor);
  }

  pullRuns(cursor: string | null): Promise<Res<Page<RunRow>>> {
    return this.own([], (s) => this.pullRunsOf(s.user.id, cursor, runRowOf));
  }

  pushDocs(docs: readonly Doc[]): Promise<Res<null, 'quota' | 'capacity' | 'invalid'>> {
    return this.own(['quota', 'capacity', 'invalid'] as const, async (s) => {
      // One upsert: any bad doc, or a key twice, refuses the whole call.
      if (!docs.every(docOk)) return INVALID;
      if (new Set(docs.map((d) => `${d.kind}:${d.id}`)).size !== docs.length) return INVALID;
      if (docs.length === 0) return ok(null);
      // A doc not newer than the stored one is skipped by the docs_1_keep_newest trigger.
      await this.db.from('docs').upsert(docs.map((d) => rowOfDoc(s.user.id, d)), { onConflict: 'user_id,kind,id' }).throwOnError();
      return ok(null);
    });
  }

  pullDocs(cursor: string | null): Promise<Res<Page<Doc>>> {
    return this.own([], (s) => this.pullDocsOf(s.user.id, cursor, docOf));
  }

  deleteDocs(keys: readonly Pick<Doc, 'kind' | 'id'>[]): Promise<Res<null>> {
    return this.own([], async (s) => {
      const byKind = new Map<DocKind, string[]>();
      for (const k of keys) if (DOC_KINDS.includes(k.kind) && typeof k.id === 'string') byKind.set(k.kind, [...(byKind.get(k.kind) ?? []), k.id]);
      for (const [kind, ids] of byKind) {
        for (let i = 0; i < ids.length; i += DELETE_BATCH) {
          const list = inList(ids.slice(i, i + DELETE_BATCH));
          await this.db.from('docs').delete().eq('user_id', s.user.id).eq('kind', kind).filter('id', 'in', list).throwOnError();
        }
      }
      return ok(null);
    });
  }

  /** A route of the app, as the signed-in player. */
  private route(s: Session, path: string, init: RequestInit): Promise<Response> {
    return this.api(path, { ...init, headers: { ...(init.headers as Record<string, string> | undefined), authorization: `Bearer ${s.access_token}` } });
  }

  /** POST /api/tickets. Any answer but 200 is `failed`, and is not sent again here. */
  tickets(board: Board, count: number): Promise<Res<Ticket[]>> {
    return this.own([], async (s) => {
      const res = await this.route(s, '/api/tickets', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ drill: board.drill, durationMs: board.durationMs, count }),
      });
      if (res.status !== 200) return FAILED;
      const list: unknown = ((await res.json().catch(() => null)) as { tickets?: unknown } | null)?.tickets;
      if (!Array.isArray(list)) return FAILED;
      const tickets = list.map(parseTicket);
      return tickets.every(notNull) ? ok(tickets) : FAILED;
    });
  }

  /** POST /api/runs as multipart: `meta`, the JSON of `{ summary, ticket }`, and `log`, the gzip. */
  async submit(summary: RunSummary, ticket: Ticket, logGz: Uint8Array): Promise<Res<SubmitResult, SubmitError>> {
    try {
      if (!online()) return OFFLINE;
      const { session: s, offline } = await this.current();
      if (s === null) return offline ? OFFLINE : FAILED;
      const form = new FormData();
      form.set('meta', JSON.stringify({ summary, ticket }));
      form.set('log', new Blob([new Uint8Array(logGz)], { type: 'application/gzip' }));
      const res = await this.route(s, '/api/runs', { method: 'POST', body: form });
      return submitResOf(res.status, await res.json().catch(() => null));
    } catch (e) {
      return failure(e, []);
    }
  }

  /**
   * Checked first (checkAvatar: the centre square re-encoded at 256 × 256), for a quick answer; then
   * POST /api/avatar with the bytes, which the server checks again and alone writes. The URL it answers
   * must be a storage avatar of this project.
   */
  async uploadAvatar(file: Blob): Promise<Res<{ url: string }, 'invalid' | 'too_large' | 'too_fast'>> {
    let checked: Awaited<ReturnType<typeof checkAvatar>>;
    try {
      checked = await checkAvatar(file, this.encodeAvatarFile);
    } catch {
      return FAILED;
    }
    if (typeof checked === 'string') return { ok: false, error: checked };
    const { bytes, type } = checked;
    return this.own([], async (s) => {
      const res = await this.route(s, '/api/avatar', { method: 'POST', headers: { 'content-type': type }, body: new Uint8Array(bytes) });
      const answer = avatarResOf(res.status, await res.json().catch(() => null), (b) => {
        const url = typeof b === 'object' && b !== null ? (b as { url?: unknown }).url : null;
        return typeof url === 'string' && isStorageAvatar(url, this.origin) ? url : null;
      });
      return answer.ok ? ok({ url: answer.data }) : answer;
    });
  }

  /** DELETE /api/avatar: 200 is done (the profile has no picture now); 429 is `too_fast`. */
  removeAvatar(): Promise<Res<null, 'too_fast'>> {
    return this.own([], async (s) => {
      const res = await this.route(s, '/api/avatar', { method: 'DELETE' });
      if (res.status === 429) return { ok: false, error: 'too_fast' } as const;
      return res.status === 200 ? ok(null) : FAILED;
    });
  }

  /**
   * Checked first (checkBanner: scaled to fit 1500 × 500, re-encoded as a WebP, or a JPEG where the
   * browser writes no WebP), for a quick answer; then POST /api/banner with the bytes, which the server
   * checks again (a supporter's alone) and alone writes. The URL is built from this project's origin,
   * the player's id and the stamp and format it answers.
   */
  async uploadBanner(file: Blob): Promise<Res<{ url: string }, BannerError>> {
    let checked: Awaited<ReturnType<typeof checkBanner>>;
    try {
      checked = await checkBanner(file, this.encodeBannerFile);
    } catch {
      return FAILED;
    }
    if (typeof checked === 'string') return { ok: false, error: checked };
    const { bytes, type } = checked;
    return this.own([], async (s) => {
      const res = await this.route(s, '/api/banner', { method: 'POST', headers: { 'content-type': type }, body: new Uint8Array(bytes) });
      const answer = bannerResOf(res.status, await res.json().catch(() => null));
      if (!answer.ok) return answer;
      const origin = this.origin;
      return origin === null ? FAILED : ok({ url: storageBannerUrl(origin, s.user.id, answer.data.ext, answer.data.v) });
    });
  }

  /** DELETE /api/banner: 200 is done; 429 is `too_fast`. */
  removeBanner(): Promise<Res<null, 'too_fast'>> {
    return this.own([], async (s) => {
      const res = await this.route(s, '/api/banner', { method: 'DELETE' });
      if (res.status === 429) return { ok: false, error: 'too_fast' } as const;
      return res.status === 200 ? ok(null) : FAILED;
    });
  }

  exportAll(): Promise<Res<AccountExport>> {
    return this.own([], async (s) => {
      const uid = s.user.id;
      // Everything the account holds: a row the app cannot read goes out as the database holds it.
      const runs = await this.everything((c) => this.pullRunsOf<RunRow | UnreadRow>(uid, c, (r) => runRowOf(r) ?? r));
      const docs = await this.everything((c) => this.pullDocsOf<Doc | UnreadRow>(uid, c, (r) => docOf(r) ?? r));
      if (!runs.ok) return runs;
      if (!docs.ok) return docs;
      const submissions: unknown[] = [];
      for (let after: string | null = null; ; ) {
        let q = this.db.from('submissions').select('ticket_id, run_id, at, outcome, detail').eq('user_id', uid);
        if (after !== null) q = q.gt('ticket_id', after);
        const raw = rows((await q.order('ticket_id', { ascending: true }).limit(PULL_MAX).throwOnError()).data);
        if (raw.length === 0) break;
        for (const r of raw) {
          const at = typeof r.at === 'string' && Number.isFinite(Date.parse(r.at)) ? new Date(r.at).toISOString() : null;
          submissions.push({ ticketId: r.ticket_id, runId: r.run_id, at, outcome: r.outcome, detail: r.detail });
        }
        after = String(raw[raw.length - 1].ticket_id);
      }
      const p = await this.rawProfile(uid);
      const profile = p === null ? null : (profileOfRow(p, this.origin) ?? p);
      return ok({ profile, runs: runs.data, docs: docs.data, submissions });
    });
  }

  /** Every row of a pull. */
  private async everything<T>(pull: (cursor: string | null) => Promise<Res<Page<T>>>): Promise<Res<T[]>> {
    const all: T[] = [];
    for (let cursor: string | null = null; ; ) {
      const page = await pull(cursor);
      if (!page.ok) return page;
      if (page.data.rows.length === 0) return ok(all);
      all.push(...page.data.rows);
      cursor = page.data.cursor;
    }
  }

  /** POST /api/account/delete (Task 12), then sign out. */
  deleteAccount(): Promise<Res<null>> {
    return this.own([], async (s) => {
      const res = await this.route(s, '/api/account/delete', { method: 'POST' });
      if (res.status !== 200) return FAILED;
      await this.signOut();
      return ok(null);
    });
  }

  /**
   * A room call as the signed-in player: `failed` signed out and `offline` (unasked) while the browser
   * is; a throw is its meaning (failure: a fetch that could not reach the service is offline).
   */
  private async signedIn<R>(fn: (s: Session) => Promise<R>): Promise<R | typeof FAILED | typeof OFFLINE> {
    try {
      if (!online()) return OFFLINE;
      const { session, offline } = await this.current();
      if (session === null) return offline ? OFFLINE : FAILED;
      return await fn(session);
    } catch (e) {
      return failure(e, []);
    }
  }

  /** POST to a room route (`/api/rooms`, or `/api/rooms/<code>/<what>`) as the player, its answer read by `read` from the status and JSON body. */
  private roomRoute<R>(path: string, init: RequestInit, read: (status: number, body: unknown) => R): Promise<R | typeof FAILED | typeof OFFLINE> {
    return this.signedIn(async (s) => {
      const res = await this.route(s, path, { method: 'POST', ...init });
      return read(res.status, await res.json().catch(() => null));
    });
  }

  /** A JSON body for a room route. */
  private static json(body: unknown): RequestInit {
    return { headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) };
  }

  /** POST /api/rooms `{ settings }`; see roomCreateResOf. */
  roomCreate(settings: RoomSettingsInput): Promise<RoomCreateRes> {
    return this.roomRoute('/api/rooms', SupabaseBackend.json({ settings }), roomCreateResOf);
  }

  /** POST /api/rooms/<code>/join (no body): the room's id. */
  roomJoin(code: string): Promise<Res<{ id: string }, RoomJoinError>> {
    return this.roomRoute(roomPath(code, 'join'), {}, (status, body) =>
      roomResOf(status, body, ROOM_JOIN_ERRORS, (b) => {
        const id = (b as { id?: unknown } | null)?.id;
        return typeof id === 'string' && UUID.test(id) ? { id } : undefined;
      }),
    );
  }

  /** POST /api/rooms/<code>/settings `{ settings }`. */
  roomSettings(code: string, settings: RoomSettingsInput): Promise<Res<null, RoomSettingsError>> {
    return this.roomRoute(roomPath(code, 'settings'), SupabaseBackend.json({ settings }), (status, body) => roomResOf(status, body, ROOM_SETTINGS_ERRORS, () => null));
  }

  /** POST /api/rooms/<code>/start `{ force }`: the round's number and go time. */
  roomStart(code: string, force: boolean): Promise<Res<{ round: number; goAt: number }, RoomStartError>> {
    return this.roomRoute(roomPath(code, 'start'), SupabaseBackend.json({ force }), (status, body) =>
      roomResOf(status, body, ROOM_START_ERRORS, (b) => {
        const { round, goAt } = (b ?? {}) as { round?: unknown; goAt?: unknown };
        return Number.isSafeInteger(round) && typeof goAt === 'number' && Number.isFinite(goAt) ? { round: round as number, goAt } : undefined;
      }),
    );
  }

  /** POST /api/rooms/<code>/submit as multipart: `meta` `{ round, summary }` or `{ round, forfeit: true }`, `log` the gzip (empty for a forfeit). */
  roomSubmit(code: string, round: number, run: RoomRun, opts?: { keepalive?: boolean }): Promise<Res<{ status: RoomStatus }, RoomSubmitError>> {
    if (opts?.keepalive === true && run === 'forfeit') return this.forfeitNow(code, round);
    const form = new FormData();
    form.set('meta', JSON.stringify(run === 'forfeit' ? { round, forfeit: true } : { round, summary: run.summary }));
    form.set('log', new Blob(run === 'forfeit' ? [] : [new Uint8Array(run.logGz)], { type: 'application/gzip' }));
    return this.roomRoute(roomPath(code, 'submit'), { body: form }, roomSubmitResOf);
  }

  /**
   * The forfeit a page sends as it goes: the POST is issued synchronously inside this call (nothing is
   * awaited before it; a page being unloaded runs no later continuation), with keepalive and the
   * latest token known. No token: nothing is sent, and the answer is as signed out (`failed`).
   */
  private forfeitNow(code: string, round: number): Promise<Res<{ status: RoomStatus }, RoomSubmitError>> {
    try {
      if (!online()) return Promise.resolve(OFFLINE);
      const token = this.token;
      if (token === null) return Promise.resolve(FAILED);
      const form = new FormData();
      form.set('meta', JSON.stringify({ round, forfeit: true }));
      form.set('log', new Blob([], { type: 'application/gzip' }));
      const sent = this.api(roomPath(code, 'submit'), { method: 'POST', keepalive: true, headers: { authorization: `Bearer ${token}` }, body: form });
      return sent.then(
        async (res) => roomSubmitResOf(res.status, await res.json().catch(() => null)),
        (e: unknown) => failure(e, []),
      );
    } catch (e) {
      return Promise.resolve(failure(e, []));
    }
  }

  /**
   * room_state as the player (POST: it writes, marking the member seen or counting a stranger's peek):
   * SQL null is none, `{ error }` too_fast or banned, the rest through roomReadOf (`failed` when it
   * does not read).
   */
  roomState(code: string): Promise<RoomStateRes> {
    return this.signedIn(async (): Promise<RoomStateRes> => {
      const { data } = await this.db.rpc('room_state', { p_code: code }).throwOnError();
      if (data === null) return ok({ kind: 'none' });
      const error = errorField(data);
      if (error !== undefined) return error === 'too_fast' || error === 'banned' ? { ok: false, error } : FAILED;
      const read = roomReadOf(data, this.origin);
      return read === null ? FAILED : ok(read);
    });
  }

  /**
   * room_attack by rpc as the player. Its text answer is a RoomAttackError as it is, or 'ok'; any
   * other answer, a PostgREST error and a call that never arrived are `network` (a refusal the page
   * cannot act on, and which a retry may clear). Signed out is `failed`, offline (unasked) `offline`.
   */
  roomAttack(roomId: string, round: number, a: AttackSend): Promise<Res<null, RoomAttackError>> {
    return this.signedIn(async (): Promise<Res<null, RoomAttackError>> => {
      try {
        const { data } = await this.db
          .rpc('room_attack', { p_room: roomId, p_round: round, p_to: a.to, p_seq: a.seq, p_kind: a.kind, p_level: a.level, p_sent_ms: a.sentMs })
          .throwOnError();
        if (data === 'ok') return ok(null);
        return typeof data === 'string' && (ROOM_ATTACK_ERRORS as readonly string[]).includes(data) ? { ok: false, error: data as RoomAttackError } : NETWORK;
      } catch {
        return NETWORK;
      }
    });
  }

  /**
   * room_arcade by rpc as the player: the attacks aimed at them and who is out. `not_found` as the
   * database answers it; an answer this app cannot read, a PostgREST error or a call that never
   * arrived is `network`.
   */
  roomArcade(roomId: string, round: number): Promise<Res<{ attacks: AttackRow[]; out: string[] }, 'not_found' | 'network'>> {
    return this.signedIn(async (): Promise<Res<{ attacks: AttackRow[]; out: string[] }, 'not_found' | 'network'>> => {
      try {
        const { data } = await this.db.rpc('room_arcade', { p_room: roomId, p_round: round }).throwOnError();
        if (errorField(data) === 'not_found') return { ok: false, error: 'not_found' };
        const read = arcadeOf(data);
        return read === null ? NETWORK : ok(read);
      } catch {
        return NETWORK;
      }
    });
  }

  /** room_peek (signed in only; POST, never a read-only GET: it records the peek for its limit). */
  roomPeek(code: string): Promise<Res<RoomPeek | null, 'too_fast'>> {
    return this.signedIn(async (): Promise<Res<RoomPeek | null, 'too_fast'>> => {
      const { data } = await this.db.rpc('room_peek', { p_code: code }).throwOnError();
      if (data === null) return ok(null);
      if (errorField(data) === 'too_fast') return { ok: false, error: 'too_fast' };
      const peek = roomPeekOf(data);
      return peek === null ? FAILED : ok(peek);
    });
  }

  /** rooms_public(50). Public: no session needed. */
  roomsPublic(): Promise<Res<RoomPeek[]>> {
    return this.call([], async () => {
      if (!online()) return OFFLINE;
      const { data } = await this.db.rpc('rooms_public', { p_limit: ROOMS_PUBLIC_LIMIT }).throwOnError();
      const peeks = roomPeeksOf(data);
      return peeks === null ? FAILED : ok(peeks);
    });
  }

  /** A member call: its rpc with its arguments, the text answer passed through (`ok`, or a RoomActError as it is). */
  roomAct(code: string, action: RoomAction): Promise<Res<null, RoomActError>> {
    const call = actOf(code, action);
    // an action the switch does not know (none today, by its type) answers failed rather than throwing
    if (call === null) return Promise.resolve(FAILED);
    const [fn, args] = call;
    return this.signedIn(async (): Promise<Res<null, RoomActError>> => {
      const { data } = await this.db.rpc(fn, args).throwOnError();
      return actResOf(data);
    });
  }

  /** A bus over the room's private Realtime channel. */
  roomBus(): RoomBus {
    return new SupabaseRoomBus(this.db);
  }
}

const NETWORK = { ok: false, error: 'network' } as const;

/** room_arcade's answer `{ attacks, out }` as the app reads it, or null for anything else. */
function arcadeOf(v: unknown): { attacks: AttackRow[]; out: string[] } | null {
  const a = typeof v === 'object' && v !== null && !Array.isArray(v) ? (v as Record<string, unknown>) : null;
  if (a === null || !Array.isArray(a.attacks) || !Array.isArray(a.out) || !a.out.every((u) => typeof u === 'string')) return null;
  const attacks: AttackRow[] = [];
  for (const x of a.attacks) {
    const k = typeof x === 'object' && x !== null && !Array.isArray(x) ? (x as Record<string, unknown>) : null;
    if (
      k === null ||
      typeof k.from !== 'string' ||
      !Number.isSafeInteger(k.seq) ||
      !(ATTACK_KINDS as readonly unknown[]).includes(k.kind) ||
      !(k.level === 1 || k.level === 2 || k.level === 3 || k.level === 4) ||
      !Number.isSafeInteger(k.sentMs) ||
      !Number.isSafeInteger(k.atMs)
    ) {
      return null;
    }
    attacks.push({ from: k.from, seq: k.seq as number, kind: k.kind as AttackKind, level: k.level, sentMs: k.sentMs as number, atMs: k.atMs as number });
  }
  return { attacks, out: [...(a.out as string[])] };
}

/** rooms_public's limit: the most it gives. */
const ROOMS_PUBLIC_LIMIT = 50;
const ROOM_ACT_ERRORS: readonly RoomActError[] = ['not_found', 'not_member', 'not_host', 'busy', 'banned'];

/** A room route's path, the code one path segment. */
const roomPath = (code: string, what: string) => `/api/rooms/${encodeURIComponent(code)}/${what}`;

/** The `error` of an answer object, else undefined. */
function errorField(v: unknown): unknown {
  return typeof v === 'object' && v !== null && !Array.isArray(v) ? (v as { error?: unknown }).error : undefined;
}

/** A member call's rpc and arguments; null for an action it does not know. */
function actOf(code: string, a: RoomAction): [string, Record<string, unknown>] | null {
  switch (a.kind) {
    case 'seen':
      return ['room_seen', { p_code: code }];
    case 'ready':
      return ['room_ready', { p_code: code, p_on: a.on }];
    case 'watch':
      return ['room_watch', { p_code: code, p_on: a.on }];
    case 'kick':
      return ['room_kick', { p_code: code, p_user: a.userId }];
    case 'host':
      return ['room_make_host', { p_code: code, p_user: a.userId }];
    case 'public':
      return ['room_public', { p_code: code, p_on: a.on }];
    case 'lock':
      return ['room_lock', { p_code: code, p_on: a.on }];
    case 'leave':
      return ['room_leave', { p_code: code }];
    case 'new_match':
      return ['room_new_match', { p_code: code }];
    default:
      return null;
  }
}

/** A member call's text answer: 'ok', a RoomActError as it is, anything else failed. */
function actResOf(v: unknown): Res<null, RoomActError> {
  if (v === 'ok') return ok(null);
  return (ROOM_ACT_ERRORS as readonly unknown[]).includes(v) ? { ok: false, error: v as RoomActError } : FAILED;
}

/** A doc cursor's id, `<kind>:<id>`, as its key's values: a kind holds no colon, so the first one splits them. */
function docKeyOf(id: string): string[] | null {
  const colon = id.indexOf(':');
  const kind = id.slice(0, colon);
  return colon > 0 && DOC_KINDS.includes(kind as DocKind) && colon < id.length - 1 ? [kind, id.slice(colon + 1)] : null;
}

/** A function's rows, or none. */
function rows(data: unknown): Row[] {
  return Array.isArray(data) ? data.filter((r): r is Row => typeof r === 'object' && r !== null) : [];
}

/**
 * The browser's backend: PKCE sign-in, the session kept in localStorage and read back from the
 * callback URL. Both its fetches tag a rejected request Unreachable (errorOf: offline); an `api`
 * passed in tags its own (wrap it with reaching()), so a fault inside it stays `failed`.
 */
export function supabaseBackend(url: string, publishableKey: string, api: Api = reaching(timed((path, init) => fetch(path, init)))): Backend {
  const db = createClient(url, publishableKey, {
    auth: { flowType: 'pkce', detectSessionInUrl: true, persistSession: true, storageKey: AUTH_STORAGE_KEY },
    // Every request is given up after FETCH_TIMEOUT_MS (offline), so none can hold a sync pass.
    global: { fetch: reaching(timed((input, init) => fetch(input, init))) },
  });
  return new SupabaseBackend(db, api, () => storedUser(localStorage));
}
