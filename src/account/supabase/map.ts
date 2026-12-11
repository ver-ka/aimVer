// Supabase's rows and JSON (as PostgREST returns them) to the Backend's types, and back. Pure: no
// client, no DOM, no clock.
//
// PostgREST writes timestamptz as `2026-12-04T06:00:00.123456+00:00`, often without the fraction.
// Every time handed to the app is re-serialised with toISOString; the pull cursors alone keep the
// database's text, microseconds and all, so a page never repeats or skips rows.

import type { BestRow, BoardRow, DailyDay, DailyMe, Doc, DocKind, ProfilePage, Provider, PublicRun, RecentRow, RunRow, SeasonPodium, SeriesPoint, SessionUser } from '../backend';
import { isStorageAvatar } from '../avatarUpload';
import { bannerOfPage, bannerUrlOf } from '../bannerUpload';
import { drawnTier, isBadgeId, sortBadges, type EarnedBadge } from '../badges';
import { isBoard, type Board } from '../boards';
import { isNameColourId } from '../nameColours';
import { isSeason } from '../periods';
import { avatarOk, cleanBio, type FinderCard, type OwnProfile, type PublicProfile, type SetupCard } from '../profile';
import { repairSocials } from '../socials';
import type { SupporterTier } from '../supporter';
import { HIDDEN_SETUP, parseRunSummary } from '../summary';
import type { RunSummary } from '../../store';
import { addDays, dailyFor, dayIndex, type DailyToday } from '../../daily/def';
import type { DailyStreak } from '../../daily/streak';
import { isTwistId } from '../../daily/twists';
import type { RoomStatus } from '../../rooms/score';
import { storedSettingsOf, type RoundConfig } from '../../rooms/settings';
import type { RoomMember, RoomPeek, RoomPhase, RoomRead, RoomResult, RoomRoundView } from '../../rooms/state';
import { DRILL_IDS } from '../../sim';

type Row = Record<string, unknown>;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const COUNTRY = /^[a-z]{2}$/;
const DOC_KINDS: readonly DocKind[] = ['settings', 'finder', 'preset', 'playlist'];
const FINDER_STATES: readonly FinderCard['state'][] = ['found', 'edge', 'flat'];
/** A timestamptz as PostgREST writes it, or an ISO time. */
const TIMESTAMP = /^\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}:\d{2}(\.\d{1,6})?(Z|[+-]\d{2}(:?\d{2})?)$/;

const rowOf = (v: unknown): Row | null => (typeof v === 'object' && v !== null && !Array.isArray(v) ? (v as Row) : null);
const num = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);
const count = (v: unknown): v is number => Number.isSafeInteger(v) && (v as number) >= 0;
const str = (v: unknown): v is string => typeof v === 'string';
const uuid = (v: unknown): v is string => str(v) && UUID.test(v);
const strOrNull = (v: unknown): v is string | null => v === null || str(v);

/** A time from the database as toISOString writes it, or null when it does not parse. */
function time(v: unknown): string | null {
  if (!str(v)) return null;
  const ms = Date.parse(v);
  return Number.isFinite(ms) ? new Date(ms).toISOString() : null;
}

/** An avatar URL the profile may show, normalised to its href (the database's check takes only that form); else null. */
export function avatarOf(v: unknown, storageOrigin: string | null = null): string | null {
  if (!str(v) || !avatarOk(v, storageOrigin)) return null;
  const href = new URL(v).href;
  return avatarOk(href, storageOrigin) ? href : null;
}

/**
 * An avatar a public read may show: exactly a storage avatar of this project (isStorageAvatar of
 * `storageOrigin`), as it is; anything else, a provider's picture among them, null. A provider's
 * picture names the player at the provider (a Discord one carries their Discord id), so only the
 * player's own row keeps one (avatarOf), for their browser to copy (src/account/adoptAvatar.ts).
 */
export function publicAvatarOf(v: unknown, storageOrigin: string | null): string | null {
  return str(v) && isStorageAvatar(v, storageOrigin) ? v : null;
}

/** The sign-in provider of an auth user's app_metadata.provider: X's older name `twitter` is `x`; anything else null. */
function providerOf(v: unknown): Provider | null {
  if (v === 'twitter') return 'x';
  return v === 'discord' || v === 'google' || v === 'x' ? v : null;
}

/** X hands out the 48 px `_normal` picture; the same file at `_400x400` is the one to show. */
export function biggerTwimg(v: unknown): unknown {
  return str(v) ? v.replace(/^(https:\/\/pbs\.twimg\.com\/[^?#]*)_normal(\.\w+)(?=$|[?#])/, '$1_400x400$2') : v;
}

/** Who is signed in, from an auth user: the id, the provider's avatar and which provider it is. Nothing else is read. */
export function sessionUserOf(user: unknown): SessionUser | null {
  const u = rowOf(user);
  if (u === null || !str(u.id)) return null;
  return { id: u.id, avatarUrl: avatarOf(biggerTwimg(rowOf(u.user_metadata)?.avatar_url)), provider: providerOf(rowOf(u.app_metadata)?.provider) };
}

function setupOf(v: unknown): SetupCard | null {
  const s = rowOf(v);
  if (s === null || !str(s.mouse) || !num(s.dpi) || !num(s.cm360) || !strOrNull(s.gameId)) return null;
  return { mouse: s.mouse, dpi: s.dpi, cm360: s.cm360, gameId: s.gameId };
}

function finderOf(v: unknown): FinderCard | null {
  const f = rowOf(v);
  if (f === null || !FINDER_STATES.includes(f.state as FinderCard['state']) || !num(f.cm360)) return null;
  return { state: f.state as FinderCard['state'], cm360: f.cm360 };
}

/** A profile's fields a public read and its owner's row share. */
type ProfileCore = Omit<PublicProfile, 'supporter' | 'supporterTier' | 'nameColour' | 'banner'>;

/** The public columns of a profile; a field the app would not show (an avatar off the hosts, a card of another shape) is dropped. */
function publicOf(r: Row, origin: string | null): ProfileCore | null {
  const createdAt = time(r.created_at);
  if (!uuid(r.id) || !str(r.handle) || createdAt === null) return null;
  return {
    id: r.id,
    handle: r.handle,
    avatarUrl: avatarOf(r.avatar_url, origin),
    // Repaired on read too: a bio stored before cleanBio, or past its length, reads as cleanBio's text or none.
    bio: str(r.bio) ? (cleanBio(r.bio) ?? '') : '',
    country: str(r.country) && COUNTRY.test(r.country) ? r.country : null,
    socials: repairSocials(r.socials),
    setup: setupOf(r.setup),
    finder: finderOf(r.finder),
    createdAt,
  };
}

/** A `profiles` row as its owner sees it (never the banned flag). */
export function profileOfRow(row: unknown, storageOrigin: string | null = null): OwnProfile | null {
  const r = rowOf(row);
  const pub = r && publicOf(r, storageOrigin);
  if (!r || !pub || typeof r.show_setup !== 'boolean' || typeof r.show_finder !== 'boolean') return null;
  const handleChangedAt = r.handle_changed_at === null ? null : time(r.handle_changed_at);
  if (r.handle_changed_at !== null && handleChangedAt === null) return null;
  const bannerAt = time(r.banner_at);
  return {
    id: pub.id,
    handle: pub.handle,
    avatarUrl: pub.avatarUrl,
    bio: pub.bio,
    country: pub.country,
    socials: pub.socials,
    setup: pub.setup,
    finder: pub.finder,
    createdAt: pub.createdAt,
    showSetup: r.show_setup,
    showFinder: r.show_finder,
    handleChangedAt,
    // The pick as stored; a database before the badges has no column: none.
    badgeChoice: isBadgeId(r.badge) ? r.badge : null,
    avatarCustom: pub.avatarUrl !== null && isStorageAvatar(pub.avatarUrl, storageOrigin),
    avatarHidden: r.avatar_hidden === true,
    // As stored; a database before the supporter columns has none: no time, no months, no pick.
    supporterUntil: time(r.supporter_until),
    supporterMonths: count(r.supporter_months) ? r.supporter_months : 0,
    nameColourChoice: isNameColourId(r.name_colour) ? r.name_colour : null,
    // The server's stamp: the stored file's URL (shown or not) under the project's origin; none without
    // either, or from a database before the column.
    bannerSet: bannerAt !== null,
    bannerUrl: bannerAt === null ? null : bannerUrlOf(storageOrigin, pub.id, r.banner_ext, Date.parse(bannerAt)),
    bannerHidden: r.banner_hidden === true,
  };
}

/** One of profile_page's badges ({ id, at, backfill, boards: [{ drill, duration_ms }] }), or null when any of it does not read. */
function earnedOf(v: unknown): EarnedBadge | null {
  const b = rowOf(v);
  const at = b && time(b.at);
  if (!b || !isBadgeId(b.id) || at === null || typeof b.backfill !== 'boolean' || !Array.isArray(b.boards)) return null;
  const boards: Board[] = [];
  for (const x of b.boards) {
    const board = rowOf(x) && boardOf(x as Row);
    if (!board) return null;
    boards.push(board);
  }
  // the supporter entry's tier, 1 to 3; none (a database before the tiers) or one off the list: drawn as the first
  const tier = b.id === 'supporter' && (b.tier === 1 || b.tier === 2 || b.tier === 3) ? b.tier : null;
  return tier === null ? { id: b.id, at, backfill: b.backfill, boards } : { id: b.id, at, backfill: b.backfill, boards, tier };
}

/** profile_page's supporter_tier: 0 to 3, anything else (no key: a database before it) 0. */
const tierOf = (v: unknown): SupporterTier => (v === 1 || v === 2 || v === 3 ? v : 0);

/**
 * profile_page's JSON: its avatar a storage avatar of this project only (publicAvatarOf); its badges
 * rarest first, those that do not read left out, none from a database before the badges (no key). The
 * supporter facts as the database decided them: supporter only when true, a colour only of the list
 * (and only with supporter), none from a database before them; the banner only as this player's file
 * under the project's origin (bannerOfPage).
 */
export function publicProfileOfJson(v: unknown, storageOrigin: string | null = null): ProfilePage | null {
  const r = rowOf(v);
  const profile = r && publicOf(r, storageOrigin);
  if (!r || !profile || !count(r.runs) || !count(r.played_ms) || !count(r.drills)) return null;
  const badges = sortBadges((Array.isArray(r.badges) ? r.badges : []).map(earnedOf).filter((b): b is EarnedBadge => b !== null));
  const supporter = r.supporter === true;
  const nameColour = supporter && isNameColourId(r.name_colour) ? r.name_colour : null;
  return {
    profile: {
      ...profile,
      avatarUrl: publicAvatarOf(r.avatar_url, storageOrigin),
      supporter,
      supporterTier: tierOf(r.supporter_tier),
      nameColour,
      // As profile_page decided it (set only while a supporter), its shape held to this player's file.
      banner: bannerOfPage(r.banner, profile.id, storageOrigin),
    },
    runs: r.runs,
    playedMs: r.played_ms,
    drills: r.drills,
    badges,
  };
}

/** A stored summary (the `data` column) through parseRunSummary, its time re-serialised. */
function summaryOf(data: unknown): RunSummary | null {
  const d = rowOf(data);
  const at = d && time(d.at);
  return d && at ? parseRunSummary({ ...d, at }) : null;
}

/** A `runs` row of the player's own. */
export function runRowOf(row: unknown): RunRow | null {
  const r = rowOf(row);
  const summary = r && summaryOf(r.data);
  if (!r || !summary || typeof r.verified !== 'boolean' || typeof r.held !== 'boolean' || !strOrNull(r.log_path)) return null;
  return { summary, verified: r.verified, held: r.held, logPath: r.log_path };
}

/**
 * The columns of public.runs for a run (user_id, and hidden, are the database's to keep). played_ms
 * is an integer column: the played time rounded.
 */
export function rowOfRun(userId: string, r: RunRow): Record<string, unknown> {
  const s = r.summary;
  return {
    user_id: userId,
    id: s.id,
    at: s.at,
    drill: s.drill,
    duration_ms: s.durationMs,
    played_ms: Math.round(s.endedAtMs ?? s.durationMs),
    score: s.score,
    accuracy: s.accuracy,
    cm360: s.cm360,
    data: s,
    verified: r.verified,
    held: r.held,
    log_path: r.logPath,
    // only the server's rows carry it; a browser's insert names no consistency column
    ...(r.consistency !== undefined ? { consistency: r.consistency } : {}),
  };
}

/**
 * A `docs` row. A tombstone carries no data: PostgREST writes a JSON null as SQL NULL, which the
 * not-null column refuses, so it is stored as {} (rowOfDoc) and read back as null.
 */
export function docOf(row: unknown): Doc | null {
  const r = rowOf(row);
  // An id holding `|` is no doc of the app's (pre-flight N8): skipped, as any row that does not map.
  if (!r || !DOC_KINDS.includes(r.kind as DocKind) || !str(r.id) || r.id === '' || r.id.includes('|') || typeof r.deleted !== 'boolean') return null;
  const changedAt = time(r.changed_at);
  if (changedAt === null) return null;
  return { kind: r.kind as DocKind, id: r.id, data: r.deleted ? null : r.data, changedAt, deleted: r.deleted };
}

/** The columns of public.docs for a doc; see docOf for a tombstone's data. */
export function rowOfDoc(userId: string, d: Doc): Record<string, unknown> {
  return { user_id: userId, kind: d.kind, id: d.id, data: d.deleted ? {} : d.data, changed_at: new Date(d.changedAt).toISOString(), deleted: d.deleted };
}

function boardOf(r: Row): Board | null {
  if (!str(r.drill) || !num(r.duration_ms)) return null;
  const b = { drill: r.drill, durationMs: r.duration_ms };
  return isBoard(b) ? b : null;
}

/** The figures every listed run carries, or null. */
function figuresOf(r: Row): { runId: string; score: number; accuracy: number; cm360: number; at: string; hasLog: boolean } | null {
  const at = time(r.at);
  if (!uuid(r.run_id) || !num(r.score) || !num(r.accuracy) || !num(r.cm360) || at === null || typeof r.has_log !== 'boolean') return null;
  return { runId: r.run_id, score: r.score, accuracy: r.accuracy, cm360: r.cm360, at, hasLog: r.has_log };
}

/** A row of board_page or board_rank (its `total` is read by the caller), with the badge and the name colour it shows. */
export function boardRowOf(row: unknown, storageOrigin: string | null = null): BoardRow | null {
  const r = rowOf(row);
  const f = r && figuresOf(r);
  if (!r || !f || !count(r.rank) || !uuid(r.user_id) || !str(r.handle) || !strOrNull(r.country)) return null;
  // badge and name_colour: an id the app knows, else none (a database before them has no column; a daily's row has no badge).
  const badge = isBadgeId(r.badge) ? r.badge : null;
  return {
    rank: r.rank,
    userId: r.user_id,
    handle: r.handle,
    avatarUrl: publicAvatarOf(r.avatar_url, storageOrigin),
    country: r.country,
    ...f,
    badge,
    nameColour: isNameColourId(r.name_colour) ? r.name_colour : null,
    // badge_tier with a supporter badge only (a database before it has no column: the first)
    badgeTier: badge === null ? null : drawnTier(badge, tierOf(r.badge_tier)),
  };
}

/** A row of season_podiums: month `yyyy-mm-01` is the season `yyyy-mm` (a real month from the first season on); a board, a place 1 to 3, a player. */
export function seasonRowOf(row: unknown, storageOrigin: string | null = null): SeasonPodium | null {
  const r = rowOf(row);
  const board = r && boardOf(r);
  const month = r && str(r.month) && /^\d{4}-\d{2}-01$/.test(r.month) ? r.month.slice(0, 7) : null;
  if (!r || !board || month === null || !isSeason(month) || (r.rank !== 1 && r.rank !== 2 && r.rank !== 3)) return null;
  if (!uuid(r.user_id) || !str(r.handle) || !num(r.score)) return null;
  return { month, board, rank: r.rank, userId: r.user_id, handle: r.handle, avatarUrl: publicAvatarOf(r.avatar_url, storageOrigin), score: r.score };
}

/**
 * GET /api/daily's answer: a date, a number (a whole number of at least 1), a uint32 seed, and the drill,
 * length and twist that date's rules give (dailyFor under the epoch the number implies). Anything else,
 * a twist the app would not pick among them, means the app and the server disagree: null.
 */
export function dailyTodayOf(v: unknown): DailyToday | null {
  const r = rowOf(v);
  if (!r || !str(r.date) || !Number.isFinite(dayIndex(r.date)) || !Number.isSafeInteger(r.number) || (r.number as number) < 1) return null;
  if (!Number.isInteger(r.seed) || (r.seed as number) < 0 || (r.seed as number) > 0xffffffff) return null;
  const epoch = addDays(r.date, 1 - (r.number as number));
  const def = epoch === null ? null : dailyFor(r.date, epoch);
  if (def === null || def.number !== r.number || def.drill !== r.drill || def.durationMs !== r.durationMs || def.twist !== r.twist) return null;
  return { ...def, seed: r.seed as number };
}

/** daily_me's streak, `{ best, last_day, last_run }`. */
function streakOfJson(v: unknown): DailyStreak | null {
  const r = rowOf(v);
  if (!r || !count(r.best) || !count(r.last_run) || !(r.last_day === null || Number.isSafeInteger(r.last_day))) return null;
  return { best: r.best, lastDay: r.last_day as number | null, lastRun: r.last_run };
}

/** daily_me's answer: `row` (a daily_page row, its `total` with it) or null, and the streak; null when any of it does not read. */
export function dailyMeOf(v: unknown, storageOrigin: string | null = null): DailyMe | null {
  const r = rowOf(v);
  const streak = r && streakOfJson(r.streak);
  if (!r || !streak || !('row' in r)) return null;
  if (r.row === null) return { own: null, streak };
  const row = boardRowOf(r.row, storageOrigin);
  const total = rowOf(r.row)?.total;
  return row && count(total) ? { own: { row, total }, streak } : null;
}

/** A row of daily_days: a day from 1, and a rank from 1 within its board's size, or both null. */
export function dailyDayOf(row: unknown): DailyDay | null {
  const r = rowOf(row);
  if (!r || !Number.isSafeInteger(r.day) || (r.day as number) < 1) return null;
  const day = r.day as number;
  if (r.rank === null && r.total === null) return { day, rank: null, total: null };
  return count(r.rank) && r.rank >= 1 && count(r.total) && r.rank <= r.total ? { day, rank: r.rank, total: r.total } : null;
}

/** A row of profile_bests. */
export function bestRowOf(row: unknown): BestRow | null {
  const r = rowOf(row);
  const f = r && figuresOf(r);
  const board = r && boardOf(r);
  if (!r || !f || !board || !count(r.rank) || !count(r.total)) return null;
  return { board, rank: r.rank, total: r.total, ...f };
}

/** A row of profile_recent. */
export function recentRowOf(row: unknown): RecentRow | null {
  const r = rowOf(row);
  const f = r && figuresOf(r);
  const board = r && boardOf(r);
  if (!r || !f || !board || typeof r.held !== 'boolean') return null;
  return { ...f, board, held: r.held };
}

/** A profile_series row: a finite score and a readable time (as toISOString writes it); else null. */
export function seriesPointOf(row: unknown): SeriesPoint | null {
  const r = rowOf(row);
  const at = r && time(r.at);
  return r && at && num(r.score) ? { score: r.score, at } : null;
}

/** public_run's JSON for the run of `userId`. */
export function publicRunOf(userId: string, v: unknown, storageOrigin: string | null = null): PublicRun | null {
  const r = rowOf(v);
  const data = r && rowOf(r.data);
  // A player who hides their setup has it left out of the summary: HIDDEN_SETUP stands in.
  const summary = data && summaryOf({ ...HIDDEN_SETUP, ...data });
  if (!r || !summary || !str(r.handle) || !strOrNull(r.log_path)) return null;
  const country = str(r.country) && COUNTRY.test(r.country) ? r.country : null;
  return { userId, handle: r.handle, avatarUrl: publicAvatarOf(r.avatar_url, storageOrigin), country, summary, logPath: r.log_path };
}

/** What a call may answer. errorOf never gives `too_large` or `too_fast`: only the avatar route's refusals do (avatarResOf). */
export type ServiceError = 'offline' | 'failed' | 'taken' | 'invalid' | 'cooldown' | 'quota' | 'capacity' | 'too_large' | 'too_fast' | 'not_supporter';

/**
 * A request that could not reach the service: the fetch itself rejected (no network, DNS, CORS).
 * reaching() tags those rejections, so only they, and not every TypeError, read as offline.
 */
export class Unreachable extends Error {
  constructor(cause: unknown) {
    super(`unreachable: ${cause instanceof Error ? cause.message : String(cause)}`, { cause });
    this.name = 'Unreachable';
  }
}

const isUnreachable = (v: unknown) => v instanceof Unreachable || (typeof v === 'object' && v !== null && (v as { name?: unknown }).name === 'Unreachable');

/** `f` with its rejections tagged Unreachable; an abort is passed on as it is. */
export function reaching<A extends unknown[]>(f: (...args: A) => Promise<Response>): (...args: A) => Promise<Response> {
  return async (...args) => {
    try {
      return await f(...args);
    } catch (e) {
      const name = typeof e === 'object' && e !== null ? (e as { name?: unknown }).name : undefined;
      if (name === 'AbortError' || name === 'TimeoutError') throw e;
      throw new Unreachable(e);
    }
  };
}

/** A request with no answer by then is given up. */
export const FETCH_TIMEOUT_MS = 30_000;

/**
 * `f` given up after `ms` with no answer: the request is aborted and rejects as Unreachable (offline),
 * so a hung request never holds the sync engine. An abort of the caller's own signal passes on as it is.
 */
export function timed(f: (input: RequestInfo | URL, init?: RequestInit) => Promise<Response>, ms = FETCH_TIMEOUT_MS): (input: RequestInfo | URL, init?: RequestInit) => Promise<Response> {
  return async (input, init) => {
    const ctl = new AbortController();
    const own = init?.signal;
    if (own?.aborted) ctl.abort(own.reason);
    const follow = () => ctl.abort(own?.reason);
    own?.addEventListener('abort', follow);
    let timedOut = false;
    const timer = setTimeout(() => {
      timedOut = true;
      ctl.abort();
    }, ms);
    try {
      return await f(input, { ...init, signal: ctl.signal });
    } catch (e) {
      if (timedOut) throw new Unreachable(new Error(`no answer in ${ms} ms`));
      throw e;
    } finally {
      clearTimeout(timer);
      own?.removeEventListener('abort', follow);
    }
  };
}

/**
 * What an error from Supabase or a fetch means to the app. `online` is the browser's
 * navigator.onLine (pre-flight N16: passed in, so this stays pure).
 * - offline: the browser says so, or the service could not be reached: an Unreachable (a fetch
 *   wrapped by reaching()), postgrest's answer to a fetch that rejected (a plain object with an empty
 *   code and a message naming the rejection, `Unreachable: …` or, unwrapped, `TypeError: …`), a
 *   StorageUnknownError wrapping such a rejection, or an AuthRetryableFetchError. Any other
 *   TypeError is a fault, so failed;
 * - taken: a unique violation (23505), or a reserved handle; invalid: a value the database refuses
 *   (class 22 data exceptions, 23514 check, 23502 missing);
 *   cooldown: a handle changed too soon; quota: the player's storage budget (raise 'quota');
 *   capacity: the whole database is full (raise 'capacity'), for a while;
 * - failed: anything else.
 */
export function errorOf(e: unknown, online = true): ServiceError {
  if (!online || isUnreachable(e)) return 'offline';
  // An Error is an object too: its name, code and message are read alike.
  const r = rowOf(e);
  if (r === null) return 'failed';
  const name = str(r.name) ? r.name : '';
  const code = str(r.code) ? r.code : '';
  const message = str(r.message) ? r.message : '';
  if (name === 'AuthRetryableFetchError') return 'offline';
  const fetchFailed = (x: unknown) => isUnreachable(x) || x instanceof TypeError;
  if (name === 'StorageUnknownError' && fetchFailed(r.originalError)) return 'offline';
  const failedFetchShape = !(e instanceof Error) && r.code === '' && /^(Unreachable|TypeError):/.test(message);
  if (failedFetchShape) return 'offline';
  if (code === '23505' || message.includes('handle_reserved')) return 'taken';
  // Any data exception (class 22: malformed, out of range, too long, a NUL), a check, a missing value.
  // Permissions, conflicts, resources, timeouts, connections and server errors stay `failed`.
  if (/^22[0-9A-Z]{3}$/.test(code) || code === '23514' || code === '23502') return 'invalid';
  if (message.includes('handle_cooldown')) return 'cooldown';
  if (code === 'P0001' && message === 'quota') return 'quota';
  if (code === 'P0001' && message === 'capacity') return 'capacity';
  return 'failed';
}

/**
 * A pull cursor: the last row's `updated_at` as the database wrote it, then `|`, then its id (a
 * run's id, or a doc's `<kind>:<id>`). It splits on the first `|`, which no timestamp holds, so a
 * stray id holding `|` (which no backend stores, pre-flight N8) still moves the cursor past its row.
 */
export function cursorOf(updatedAt: string, id: string): string {
  if (id === '') throw new Error('cursor id');
  return `${updatedAt}|${id}`;
}

/** A cursor's parts, or null for null and for anything cursorOf would not write. */
export function parseCursor(c: string | null): { updatedAt: string; id: string } | null {
  if (typeof c !== 'string') return null;
  const bar = c.indexOf('|');
  if (bar < 0) return null;
  const updatedAt = c.slice(0, bar);
  const id = c.slice(bar + 1);
  if (!TIMESTAMP.test(updatedAt) || !Number.isFinite(Date.parse(updatedAt)) || id === '') return null;
  return { updatedAt, id };
}

/** A PostgREST value in double quotes, its backslashes and quotes escaped, so any text is one value. */
const quoted = (v: string) => `"${v.replace(/[\\"]/g, (ch) => `\\${ch}`)}"`;

/** A PostgREST `in` list of these values, each quoted. */
export function inList(values: readonly string[]): string {
  return `(${values.map(quoted).join(',')})`;
}

/**
 * A PostgREST `or` filter for the rows after `values` in the order of `columns` (keyset paging):
 * c1 > v1, or c1 = v1 and c2 > v2, and so on.
 */
export function keysetAfter(columns: readonly string[], values: readonly string[]): string {
  return columns
    .map((col, i) => {
      const eq = columns.slice(0, i).map((c, j) => `${c}.eq.${quoted(values[j])}`);
      const gt = `${col}.gt.${quoted(values[i])}`;
      return i === 0 ? gt : `and(${[...eq, gt].join(',')})`;
    })
    .join(',');
}

// Rooms (20261204000022_rooms.sql). Times arrive as epoch ms (room_ms), numbers in the jsonb.

const ROOM_PHASES: readonly RoomPhase[] = ['lobby', 'round', 'between', 'over'];
const ROOM_STATUSES: readonly RoomStatus[] = ['ok', 'void', 'dnf'];
const bool = (v: unknown): v is boolean => typeof v === 'boolean';
const whole = (v: unknown, min: number): v is number => Number.isSafeInteger(v) && (v as number) >= min;
const msOrNull = (v: unknown): v is number | null => v === null || num(v);
/** A handle as the fake gives one: a member with no profile (deleted) has ''. */
const handleOf = (v: unknown): string | null => (v === null ? '' : str(v) ? v : null);
/** An avatar shown in a room: a storage avatar of this project only (publicAvatarOf); a value of another type does not read. */
const roomAvatarOf = (v: unknown, origin: string | null): string | null | undefined => (v === null ? null : str(v) ? publicAvatarOf(v, origin) : undefined);

/**
 * A round's seed as the client plays it: a uint32 JS number. room_state writes it into jsonb (a JSON
 * number); a decimal string or a BigInt (a driver's bigint) is the same number. Anything else is
 * undefined (does not read), so a seed can never arrive as a string and void every run.
 */
export function seedOf(v: unknown): number | undefined {
  const n = typeof v === 'bigint' ? Number(v) : typeof v === 'string' && /^\d{1,10}$/.test(v) ? Number(v) : v;
  return Number.isInteger(n) && (n as number) >= 0 && (n as number) <= 0xffffffff ? (n as number) : undefined;
}

/** A round's config: an object naming a drill with a finite length (its own fields as stored). */
function roundConfigOf(v: unknown): RoundConfig | null {
  const c = rowOf(v);
  return c && (DRILL_IDS as readonly unknown[]).includes(c.drill) && num(c.durationMs) ? (c as unknown as RoundConfig) : null;
}

/** room_peek_of's jsonb `{ code, settings, players, phase, public, locked }`, its settings through storedSettingsOf; else null. */
export function roomPeekOf(v: unknown): RoomPeek | null {
  const r = rowOf(v);
  const settings = r && storedSettingsOf(r.settings);
  if (!r || !settings || !str(r.code) || !count(r.players) || !ROOM_PHASES.includes(r.phase as RoomPhase) || !bool(r.public) || !bool(r.locked)) return null;
  return { code: r.code, settings, players: r.players, phase: r.phase as RoomPhase, public: r.public, locked: r.locked };
}

/** rooms_public's jsonb array: each peek through roomPeekOf, one that does not read dropped; null for no array. */
export function roomPeeksOf(v: unknown): RoomPeek[] | null {
  return Array.isArray(v) ? v.map(roomPeekOf).filter((p): p is RoomPeek => p !== null) : null;
}

function roomMemberOf(v: unknown, origin: string | null): RoomMember | null {
  const m = rowOf(v);
  if (!m || !uuid(m.user_id) || !msOrNull(m.ready_at) || !bool(m.watching) || !num(m.joined_at) || !num(m.seen_at)) return null;
  const handle = handleOf(m.handle);
  const avatarUrl = roomAvatarOf(m.avatar_url, origin);
  if (handle === null || avatarUrl === undefined) return null;
  // name_colour: an id the app knows, else none (a database before 000024 has no key)
  const nameColour = isNameColourId(m.name_colour) ? m.name_colour : null;
  return { userId: m.user_id, handle, avatarUrl, nameColour, readyAt: m.ready_at, watching: m.watching, joinedAt: m.joined_at, seenAt: m.seen_at };
}

function roomRoundOf(v: unknown): RoomRoundView | null {
  const x = rowOf(v);
  const config = x && roundConfigOf(x.config);
  if (!x || !config || !whole(x.round, 1) || !whole(x.match, 1) || !num(x.go_at) || !num(x.deadline) || !bool(x.closed)) return null;
  const seed = x.seed === null ? null : seedOf(x.seed);
  if (seed === undefined || !(x.twist === null || isTwistId(x.twist))) return null;
  if (!Array.isArray(x.roster) || !x.roster.every(uuid)) return null;
  return { round: x.round, match: x.match, config, seed, twist: x.twist, goAt: x.go_at, deadline: x.deadline, roster: [...x.roster], closed: x.closed };
}

function roomResultOf(v: unknown, origin: string | null): RoomResult | null {
  const y = rowOf(v);
  if (!y || !whole(y.round, 1) || !uuid(y.user_id) || !ROOM_STATUSES.includes(y.status as RoomStatus)) return null;
  if (!num(y.score) || !count(y.hits) || !count(y.shots) || !num(y.accuracy) || !whole(y.place, 0) || !whole(y.points, 0)) return null;
  const handle = handleOf(y.handle);
  const avatarUrl = roomAvatarOf(y.avatar_url, origin);
  if (handle === null || avatarUrl === undefined) return null;
  return {
    round: y.round,
    userId: y.user_id,
    handle,
    avatarUrl,
    status: y.status as RoomStatus,
    score: y.score,
    hits: y.hits,
    shots: y.shots,
    accuracy: y.accuracy,
    place: y.place,
    points: y.points,
  };
}

/**
 * room_state's jsonb as a RoomRead: `{ member: false, kicked, peek }` is outside; the member's answer
 * (snake case, times as epoch ms) is `in`, its settings through storedSettingsOf, its ids UUIDs, its
 * numbers finite and its phase one of the four. Anything else, an `{ error }` and null included, is
 * null (the caller reads SQL null and the errors itself). An avatar shows only when it is a storage
 * avatar of `storageOrigin` (publicAvatarOf).
 */
export function roomReadOf(v: unknown, storageOrigin: string | null = null): RoomRead | null {
  const r = rowOf(v);
  if (!r) return null;
  if (r.member === false) {
    const peek = roomPeekOf(r.peek);
    return peek && bool(r.kicked) ? { kind: 'outside', kicked: r.kicked, peek } : null;
  }
  const settings = storedSettingsOf(r.settings);
  if (!settings || !uuid(r.id) || !str(r.code) || !(r.host === null || uuid(r.host)) || !bool(r.public) || !bool(r.locked)) return null;
  if (!whole(r.match, 1) || !ROOM_PHASES.includes(r.phase as RoomPhase) || !num(r.now)) return null;
  if (!Array.isArray(r.members) || !Array.isArray(r.results)) return null;
  const members = r.members.map((m) => roomMemberOf(m, storageOrigin));
  const results = r.results.map((y) => roomResultOf(y, storageOrigin));
  const round = r.round === null ? null : roomRoundOf(r.round);
  if (!members.every((m) => m !== null) || !results.every((y) => y !== null) || (r.round !== null && round === null)) return null;
  return {
    kind: 'in',
    state: {
      id: r.id,
      code: r.code,
      host: r.host,
      public: r.public,
      locked: r.locked,
      settings,
      match: r.match,
      phase: r.phase as RoomPhase,
      members: members as RoomMember[],
      round,
      results: results as RoomResult[],
      now: r.now,
    },
  };
}
