// The client's view of the account service. The fake (in the page, for tests and local play) and the
// Supabase adapter both implement Backend, and the contract suite (contract.ts) holds both to it.

import type { DailyToday } from '../daily/def';
import type { DailyStreak } from '../daily/streak';
import type { DrillId } from '../sim';
import type { RunSummary } from '../store';
import type { BadgeId, EarnedBadge } from './badges';
import type { BannerFile } from './bannerUpload';
import type { Board } from './boards';
import type { Inhuman } from './plausibility';
import type { OwnProfile, ProfilePatch, PublicProfile } from './profile';
import type { BadShape, Ineligible } from './verify';

export type Provider = 'discord' | 'google' | 'x';
/** The sign-in buttons, in this order. */
export const PROVIDERS: readonly Provider[] = ['discord', 'google', 'x'];

/** A call's answer: the data, or why not. `offline` when the service cannot be reached, `failed` for anything else unnamed. */
export type Res<T, E extends string = never> = { ok: true; data: T } | { ok: false; error: 'offline' | 'failed' | E };

/** Who is signed in, and with which provider (null when it is none of ours). Never the email or the provider's id. */
export interface SessionUser { id: string; avatarUrl: string | null; provider: Provider | null }
/** A signed, single-use permission to submit one run of a board (Task 9). */
/** `daily`, a daily's day number, only on a daily's ticket: it is signed (the v2 message), so it cannot be added, changed or removed. */
export interface Ticket { id: string; uid: string; drill: DrillId; durationMs: number; seed: number; iat: number; daily?: number; sig: string }

export type DocKind = 'settings' | 'finder' | 'preset' | 'playlist';
/**
 * A synced document: settings, a finder session, a preset or a playlist. `deleted` marks a tombstone,
 * which carries no data (null); a live doc has some. Its id holds no `|` (the pull cursor's separator).
 */
export interface Doc { kind: DocKind; id: string; data: unknown; changedAt: string; deleted: boolean }
/** One of the player's own runs as the account holds it. */
/** `consistency` is the server's replay's (0 to 100), on the rows it writes only: the perfect badge reads it. */
export interface RunRow { summary: RunSummary; verified: boolean; held: boolean; logPath: string | null; consistency?: number | null }
/**
 * One page of a pull: at most 1000 rows. Pass `cursor` back until `rows` is empty; an empty page
 * returns the cursor it was given, so a stored cursor carries on from where the last pull ended.
 * The cursor is opaque to callers and keeps the database's full timestamp precision (microseconds
 * in Postgres), or a page could repeat or skip rows. An adapter that drops rows it cannot map still
 * builds the cursor from the last raw row it read, and never answers an empty `rows` while more
 * rows remain.
 */
export interface Page<T> { rows: T[]; cursor: string | null }

/** A cursor's time as both backends write it: ISO (the fake) or Postgres's text (`2026-12-04 10:00:00.123456+00`). */
const CURSOR_TIME = /^(\d{4}-\d{2}-\d{2})[T ](\d{2}:\d{2}:\d{2})(?:\.(\d+))?(Z|[+-]\d{2}(?::?\d{2})?)$/i;

/**
 * A pull cursor moved `ms` earlier, for a pull that overlaps the last one (a row stamped before the
 * cursor but committed after that pull read past it is seen). Both backends read it: the time as
 * toISOString writes it (milliseconds, a little earlier still), the key after it unchanged. A cursor
 * that does not read is given back as it is.
 */
export function overlapCursor(cursor: string | null, ms: number): string | null {
  if (cursor === null) return null;
  const bar = cursor.indexOf('|');
  const m = bar < 0 ? null : CURSOR_TIME.exec(cursor.slice(0, bar));
  if (m === null) return cursor;
  const [, date, time, frac = '', zone] = m;
  const z = zone.toUpperCase() === 'Z' ? 'Z' : zone.length === 3 ? `${zone}:00` : zone.length === 5 ? `${zone.slice(0, 3)}:${zone.slice(3)}` : zone;
  const t = Date.parse(`${date}T${time}.${(frac + '000').slice(0, 3)}${z}`);
  return Number.isFinite(t) ? `${new Date(t - ms).toISOString()}${cursor.slice(bar)}` : cursor;
}
/** `badge`: the one badge the row shows, the player's pick while earned, else their rarest, else null (shownBadge). */
export interface BoardRow { rank: number; userId: string; handle: string; avatarUrl: string | null; country: string | null; runId: string; score: number; accuracy: number; cm360: number; at: string; hasLog: boolean; badge: BadgeId | null }
export interface BestRow { board: Board; rank: number; total: number; runId: string; score: number; accuracy: number; cm360: number; at: string; hasLog: boolean }
export interface RecentRow { runId: string; board: Board; score: number; accuracy: number; cm360: number; at: string; hasLog: boolean; held: boolean }
/**
 * A player's place on a daily's board and their streak (daily_me): `own` null when they are not on it
 * (no counted run that day, held or hidden ones aside); the streak as raw facts, which the browser reads
 * against today's number (src/daily/streak.ts currentStreak), and only to the player themself (another
 * player, or anyone signed out, reads a streak of none: it counts held days).
 */
export interface DailyMe { own: { row: BoardRow; total: number } | null; streak: DailyStreak }

/** A day the player played (daily_days): their rank on its board and its size, or nulls when no run of theirs ranks there (held). */
export interface DailyDay { day: number; rank: number | null; total: number | null }

/** The longest span daily_days reads: a month's calendar grid. */
export const DAILY_DAYS_SPAN = 42;
/** A run on a player's progress graph: its score and when it was played. */
export interface SeriesPoint { score: number; at: string }
/** `badges`: every badge the player holds, rarest first. */
export interface ProfilePage { profile: PublicProfile; runs: number; playedMs: number; drills: number; badges: EarnedBadge[] }
/** What the profile page paints before its own reads (from the server's public reads): the profile, its bests, and a custom banner's URL. */
export interface ProfileInitial { page: ProfilePage; bests: BestRow[]; customUrl: string | null }
/** One of a finished season's top 3 on a board. `month` is `yyyy-mm`. */
export interface SeasonPodium { month: string; board: Board; rank: 1 | 2 | 3; userId: string; handle: string; avatarUrl: string | null; score: number }
/** A counted run, with its player's handle, avatar and country; the summary's setup fields are HIDDEN_SETUP when the player hides their setup. */
export interface PublicRun { userId: string; handle: string; avatarUrl: string | null; country: string | null; summary: RunSummary; logPath: string | null }
/** Why a submitted run is held or unverified. */
export type Reason =
  | 'ticket_used'
  | 'ticket_mismatch'
  | 'bad_log'
  | 'too_soon'
  | 'expired'
  | 'banned'
  | 'mismatch'
  | 'over_top'
  /** A daily run submitted after its day closed (the day's end plus DAILY_GRACE_MS, src/server/daily.ts). */
  | 'daily_closed'
  /** The server failed while judging the run. */
  | 'error'
  | `ineligible:${Ineligible}`
  | `shape:${BadShape}`
  | `inhuman:${Inhuman}`;
/** `newBest`: verified, not held, and above the player's counted all-time best read before the write (none: a first counted run); an equal score is not. False otherwise. */
export interface SubmitResult { status: 'verified' | 'held' | 'unverified'; reason: Reason | null; rank: number | null; total: number | null; logStored: boolean; newBest: boolean }
/**
 * Why a submission was not judged: `too_fast` and `daily_cap` (the rate limits; send it later),
 * `rejected` (refused for good: too large, malformed, a ticket of another player or board, or a
 * ticket or run id already used with another; sending it again cannot help, so the run goes up as
 * an unverified summary instead).
 */
export type SubmitError = 'too_fast' | 'daily_cap' | 'rejected';
/** The statuses of a submission refused for good: malformed, a ticket that is not this run's, already used, too large. */
const REJECTED: readonly number[] = [400, 403, 409, 413];

/**
 * A submit's answer from POST /api/runs's status and JSON body: 200 the result; 429 its `too_fast` or
 * `daily_cap`; 400, 403, 409 and 413 `rejected`; anything else (401, 404, 408, 503 `pending` while a
 * first call holds the ticket, 5xx) `failed`, which is sent again later.
 */
export function submitResOf(status: number, body: unknown): Res<SubmitResult, SubmitError> {
  const error = typeof body === 'object' && body !== null && 'error' in body ? (body as { error: unknown }).error : undefined;
  if (status === 200 && typeof body === 'object' && body !== null && error === undefined) return { ok: true, data: body as SubmitResult };
  if (status === 429) return { ok: false, error: error === 'daily_cap' ? 'daily_cap' : 'too_fast' };
  if (REJECTED.includes(status)) return { ok: false, error: 'rejected' };
  return { ok: false, error: 'failed' };
}
/** A row the app cannot read, exported as the database holds it. */
export type UnreadRow = Record<string, unknown>;
/** Everything the account holds for the player, unreadable rows included. No email and no provider id. */
export interface AccountExport { profile: OwnProfile | UnreadRow | null; runs: (RunRow | UnreadRow)[]; docs: (Doc | UnreadRow)[]; submissions: unknown[] }

/**
 * Methods that return `Res` answer `failed` for private data while signed out. `session`, `onSession`,
 * `signIn` and `signOut` work from the session the browser holds, online or not.
 */
export interface Backend {
  readonly kind: 'fake' | 'supabase';
  session(): Promise<SessionUser | null>;
  /** `cb` runs on each sign in and sign out after subscribing (not at once); returns the unsubscribe. */
  onSession(cb: (u: SessionUser | null) => void): () => void;
  /** Supabase: leaves the page; fake: signed in at once. */
  signIn(provider: Provider): Promise<void>;
  signOut(): Promise<void>;
  ownProfile(): Promise<Res<OwnProfile | null>>;
  /** Creates the profile; a second claim by the same player is refused (`taken`). */
  claimHandle(handle: string): Promise<Res<OwnProfile, 'taken' | 'invalid'>>;
  updateProfile(patch: ProfilePatch): Promise<Res<OwnProfile, 'taken' | 'invalid' | 'cooldown'>>;
  profile(handle: string): Promise<Res<ProfilePage | null>>;
  bests(userId: string): Promise<Res<BestRow[]>>;
  activity(userId: string, sinceDay: string): Promise<Res<{ day: string; runs: number }[]>>;
  recent(userId: string): Promise<Res<RecentRow[]>>;
  /** The scores of the player's newest 200 counted runs of the board, oldest first, each with its time. */
  series(userId: string, board: Board): Promise<Res<SeriesPoint[]>>;
  board(board: Board, since: string | null, page: number): Promise<Res<{ rows: BoardRow[]; total: number }>>;
  boardRank(board: Board, since: string | null, userId: string): Promise<Res<{ row: BoardRow; total: number } | null>>;
  /** Every finished season's top 3 of every board, newest month first, in BOARDS order, by rank. Public: no session needed. */
  seasons(): Promise<Res<SeasonPodium[]>>;
  /**
   * Today's daily by the server's clock, with its seed (GET /api/daily); null before day 1. Public: no
   * session needed. `failed` while the server has no daily secret, or answers a daily the app does not
   * agree with.
   */
  daily(): Promise<Res<DailyToday | null>>;
  /** Tickets for today's daily (POST /api/tickets `{ daily: true, count }`): the server mints today's, each signing its day. */
  dailyTickets(count: number): Promise<Res<Ticket[]>>;
  /** A page of daily `day`'s board: each shown player's best counted run, ranked from 1. Public. `failed` for a day that is no whole number of at least 1. */
  dailyBoard(day: number, page: number): Promise<Res<{ rows: BoardRow[]; total: number }>>;
  /** The player's row of daily `day`'s board, or null (public), and their streak: the signed-in player's own only, none (0, null, 0) for anyone else or signed out. */
  dailyMe(day: number, userId: string): Promise<Res<DailyMe>>;
  /**
   * The days from `from` to `to` (DAILY_DAYS_SPAN at most from `from`; the rest is cut) the player played,
   * as their streak counts them, each with their rank, in day order. The signed-in player's own only: for
   * another player's id it answers none; signed out, none or `failed`. `failed` for a bound that is no
   * whole number of at least 1.
   */
  dailyDays(from: number, to: number, userId: string): Promise<Res<DailyDay[]>>;
  run(userId: string, runId: string): Promise<Res<PublicRun | null>>;
  /** The stored gzip bytes. */
  log(path: string): Promise<Res<Uint8Array | null>>;
  /**
   * Insert only, as unverified; an id already there is left alone. `quota` when the player would
   * hold more runs or bytes than the database allows: nothing lands, and a retry cannot help.
   * `capacity` when the whole database is full (20261204000011_capacity.sql): nothing lands, and
   * the same rows may go later.
   * `invalid` when a row is refused by the database's checks (a malformed or out-of-range value):
   * nothing lands, and sending the same rows again cannot help.
   */
  pushRuns(runs: readonly RunSummary[]): Promise<Res<null, 'quota' | 'capacity' | 'invalid'>>;
  pullRuns(cursor: string | null): Promise<Res<Page<RunRow>>>;
  /**
   * A doc not newer (changedAt) than the stored one is ignored. Each (kind, id) at most once per call.
   * `quota` and `invalid` as for pushRuns.
   */
  pushDocs(docs: readonly Doc[]): Promise<Res<null, 'quota' | 'capacity' | 'invalid'>>;
  pullDocs(cursor: string | null): Promise<Res<Page<Doc>>>;
  /** Removes the player's own docs of these keys (pruning); a key not stored is ignored. */
  deleteDocs(keys: readonly Pick<Doc, 'kind' | 'id'>[]): Promise<Res<null>>;
  tickets(board: Board, count: number): Promise<Res<Ticket[]>>;
  /** POST /api/runs; see submitResOf. */
  submit(summary: RunSummary, ticket: Ticket, logGz: Uint8Array): Promise<Res<SubmitResult, SubmitError>>;
  /**
   * Stores the player's custom banner through the server (POST /api/banner), replacing theirs (one
   * file a player), and answers its URL. The player's file is checked and re-encoded first
   * (bannerUpload.ts checkBanner): `invalid` when it is no PNG, JPEG or WebP by its bytes or does not
   * decode, `too_large` past 1 MiB or 3000 × 1000 pixels; the server holds what is sent to its own
   * rule again. `too_fast` past the rate limit (once every 30 s, 20 a UTC day).
   */
  uploadBanner(file: Blob): Promise<Res<{ url: string }, 'invalid' | 'too_large' | 'too_fast'>>;
  /** Removes the player's custom banner (DELETE /api/banner); none stored is no error. `too_fast` within 30 s of an upload or removal. */
  removeBanner(): Promise<Res<null, 'too_fast'>>;
  /**
   * Stores the player's custom avatar through the server (POST /api/avatar), replacing theirs, and
   * answers its URL. The file is checked and re-encoded first (avatarUpload.ts checkAvatar: the
   * centre square at 256 × 256, a JPEG, no metadata): `invalid` when it is no PNG, JPEG or WebP by its
   * bytes or does not decode, `too_large` past 8 MiB or 6000 pixels a side. `too_fast` past the rate
   * limit (once every 30 s, 20 a UTC day). Refused for a player with no handle, banned, or whose
   * avatar is hidden (`failed`).
   */
  uploadAvatar(file: Blob): Promise<Res<{ url: string }, 'invalid' | 'too_large' | 'too_fast'>>;
  /**
   * Removes the avatar (DELETE /api/avatar): the profile has no picture afterwards, a provider's
   * picture it still held included (src/account/adoptAvatar.ts clears one that is gone that way).
   * None stored is no error. `too_fast` within 30 s of an upload or removal.
   */
  removeAvatar(): Promise<Res<null, 'too_fast'>>;
  /** A stored banner's URL, from the player's id and the file's known extension alone, `?v=` its upload time; null when it cannot be built. */
  bannerUrl(userId: string, file: BannerFile): string | null;
  exportAll(): Promise<Res<AccountExport>>;
  /** Deletes the account and everything it holds, then signs out. */
  deleteAccount(): Promise<Res<null>>;
}
