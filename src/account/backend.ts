// The client's view of the account service. The fake (in the page, for tests and local play) and the
// Supabase adapter both implement Backend, and the contract suite (contract.ts) holds both to it.

import type { DailyToday } from '../daily/def';
import type { DailyStreak } from '../daily/streak';
import type { RoomBus } from '../rooms/bus';
import type { RoomStatus } from '../rooms/score';
import type { RoomSettingsInput } from '../rooms/settings';
import type { RoomAction, RoomActError, RoomPeek, RoomRead } from '../rooms/state';
import type { AttackKind, DrillId, Level } from '../sim';
import type { RunSummary } from '../store';
import type { BadgeId, EarnedBadge } from './badges';
import type { BannerError } from './bannerUpload';
import type { Board } from './boards';
import type { NameColourId } from './nameColours';
import type { Inhuman } from './plausibility';
import type { OwnProfile, ProfilePatch, PublicProfile } from './profile';
import type { SupporterTier } from './supporter';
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
/**
 * `badge`: the one badge the row shows, the player's pick while earned, else null (shownBadge).
 * `nameColour`: the player's name colour while they are a supporter, else null (none on a daily's rows).
 * `badgeTier`: the supporter badge's tier (1 to 3, from the months ever) when that is the badge shown, else null.
 */
export interface BoardRow { rank: number; userId: string; handle: string; avatarUrl: string | null; country: string | null; runId: string; score: number; accuracy: number; cm360: number; at: string; hasLog: boolean; badge: BadgeId | null; nameColour: NameColourId | null; badgeTier: SupporterTier | null }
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
/** What the profile page paints before its own reads (from the server's public reads): the profile and its bests. */
export interface ProfileInitial { page: ProfilePage; bests: BestRow[] }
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
// The rooms' answers. The routes (src/server/rooms.ts) answer JSON `{ error }` with a status; both
// backends read them through these, so a code the app does not name is `failed`.

/** A create's answer: the new room's code, or why not; `have_room` carries the code of the open room the player already hosts or is in. */
export type RoomCreateRes = Res<{ code: string }, 'busy' | 'too_fast' | 'one_drill' | 'banned'> | { ok: false; error: 'have_room'; code: string };
export type RoomJoinError = 'not_found' | 'full' | 'kicked' | 'locked' | 'too_fast' | 'banned';
export type RoomSettingsError = 'one_drill' | 'not_host' | 'busy' | 'not_found' | 'banned';
export type RoomStartError = 'not_host' | 'busy' | 'not_ready' | 'need_2' | 'over' | 'not_found' | 'banned' | 'too_fast';
/** `pending`: another call of this run is being judged (ask again); `too_fast`: past the replay limits (final). */
export type RoomSubmitError = 'not_roster' | 'closed' | 'no_round' | 'pending' | 'too_fast';
/** A room run as it is submitted: the summary (labelled with the room, never a twist) and its gzipped log, or a forfeit. */
export type RoomRun = { summary: RunSummary; logGz: Uint8Array } | 'forfeit';
/**
 * room_attack's refusals, first to last (supabase/migrations/20261204000025_arcade.sql); `network` is
 * a call that did not work out (the service failed or answered something this app does not know).
 */
export type RoomAttackError = 'banned' | 'not_found' | 'closed' | 'done' | 'judging' | 'bad_target' | 'bad_seq' | 'bad_time' | 'too_fast' | 'network';
export const ROOM_ATTACK_ERRORS: readonly Exclude<RoomAttackError, 'network'>[] = ['banned', 'not_found', 'closed', 'done', 'judging', 'bad_target', 'bad_seq', 'bad_time', 'too_fast'];
/** An attack the player sends: `seq` rises per sender per round (gaps allowed), `sentMs` is the sender's run time. */
export interface AttackSend { to: string; seq: number; kind: AttackKind; level: Level; sentMs: number }
/** An attack aimed at the caller, as room_arcade gives it: `atMs` is the server's time since go. */
export interface AttackRow { from: string; seq: number; kind: AttackKind; level: Level; sentMs: number; atMs: number }
/** room_state's answer: `too_fast` past the peek limit (a stranger's read is a peek), `banned` for a player with no profile or banned. */
export type RoomStateRes = Res<RoomRead, 'too_fast' | 'banned'>;

const ROOM_CREATE_ERRORS = ['busy', 'too_fast', 'one_drill', 'banned'] as const;
export const ROOM_JOIN_ERRORS: readonly RoomJoinError[] = ['not_found', 'full', 'kicked', 'locked', 'too_fast', 'banned'];
export const ROOM_SETTINGS_ERRORS: readonly RoomSettingsError[] = ['one_drill', 'not_host', 'busy', 'not_found', 'banned'];
export const ROOM_START_ERRORS: readonly RoomStartError[] = ['not_host', 'busy', 'not_ready', 'need_2', 'over', 'not_found', 'banned', 'too_fast'];
const ROOM_SUBMIT_ERRORS: readonly RoomSubmitError[] = ['not_roster', 'closed', 'no_round', 'pending', 'too_fast'];
const ROOM_STATUSES: readonly RoomStatus[] = ['ok', 'void', 'dnf'];

const fieldOf = (body: unknown, key: string): unknown => (typeof body === 'object' && body !== null && !Array.isArray(body) ? (body as Record<string, unknown>)[key] : undefined);

/** A room route's answer: 2xx is `okOf(body)` (`failed` when it gives undefined: a body that does not read); otherwise the body's error when `allowed` names it, else `failed`. */
export function roomResOf<T, E extends string>(status: number, body: unknown, allowed: readonly E[], okOf: (body: unknown) => T | undefined): Res<T, E> {
  if (status >= 200 && status < 300) {
    const v = okOf(body);
    return v === undefined ? { ok: false, error: 'failed' } : { ok: true, data: v };
  }
  const e = fieldOf(body, 'error');
  return typeof e === 'string' && (allowed as readonly string[]).includes(e) ? { ok: false, error: e as E } : { ok: false, error: 'failed' };
}

/** POST /api/rooms: 200 `{ code }`; 409 `have_room` with the open room's code; `busy` (429, or 503 when no free code was drawn), `too_fast`, `one_drill`, `banned`. */
export function roomCreateResOf(status: number, body: unknown): RoomCreateRes {
  const code = fieldOf(body, 'code');
  if (status === 409 && fieldOf(body, 'error') === 'have_room' && typeof code === 'string') return { ok: false, error: 'have_room', code };
  return roomResOf(status, body, ROOM_CREATE_ERRORS, () => (typeof code === 'string' ? { code } : undefined));
}

/**
 * POST /api/rooms/<code>/submit: 200 `{ status }`, and 409 `{ error: 'done', status }` (the player's
 * result stored before: a retry, or the dnf the close gave after the deadline) is the same answer, the
 * stored status; `not_roster`, `closed`, `no_round`; 503 `pending` (another call of the run holds the
 * slot's replay claim) and 429 `too_fast` (past the replay limits).
 */
export function roomSubmitResOf(status: number, body: unknown): Res<{ status: RoomStatus }, RoomSubmitError> {
  const s = fieldOf(body, 'status');
  const stored = (ROOM_STATUSES as readonly unknown[]).includes(s) ? (s as RoomStatus) : null;
  if (status === 409 && fieldOf(body, 'error') === 'done') return stored === null ? { ok: false, error: 'failed' } : { ok: true, data: { status: stored } };
  return roomResOf(status, body, ROOM_SUBMIT_ERRORS, () => (stored === null ? undefined : { status: stored }));
}

/**
 * Whether a room page reads roomState again (on its poll or a nudge) after `res`; `was` is the last
 * decision. Only a member (`in`) is read again: a signed-in stranger's read is a peek that counts
 * against their ROOM_PEEKS_HOUR_MAX an hour, so a visitor who has not joined is read once, and again
 * only after they act (join). `offline` and `failed` keep the last decision.
 */
export function roomStatePolls(res: RoomStateRes, was: boolean): boolean {
  if (res.ok) return res.data.kind === 'in';
  return res.error === 'offline' || res.error === 'failed' ? was : false;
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
  /**
   * Stores the supporter's custom banner through the server (POST /api/banner), replacing theirs (one
   * file a player), and answers its URL. The file is checked and re-encoded first (bannerUpload.ts
   * checkBanner: scaled to fit 1500 × 500, a WebP, no metadata): `invalid` when it is no PNG, JPEG or
   * WebP by its bytes, does not decode, or the browser writes no WebP; `too_large` past 8 MiB or 6000
   * pixels a side. `not_supporter` while the player is no supporter; `too_fast` past the rate limit
   * (once every 30 s, 20 a UTC day). Refused for a player with no handle, banned, or whose banner is
   * hidden (`failed`).
   */
  uploadBanner(file: Blob): Promise<Res<{ url: string }, BannerError>>;
  /** Removes the player's custom banner (DELETE /api/banner), supporter or not; none stored is no error. `too_fast` within 30 s of an upload or removal. */
  removeBanner(): Promise<Res<null, 'too_fast'>>;
  exportAll(): Promise<Res<AccountExport>>;
  /** Deletes the account and everything it holds, then signs out. */
  deleteAccount(): Promise<Res<null>>;

  // Rooms. Create, join, settings, start and submit go to the server's routes (Bearer the session);
  // the rest are direct calls. Every one answers `failed` signed out.
  /** POST /api/rooms; see roomCreateResOf. The player is the host and only member of a new room in the lobby. */
  roomCreate(settings: RoomSettingsInput): Promise<RoomCreateRes>;
  /** POST /api/rooms/<code>/join: the room's id (the bus topic's), or why not. */
  roomJoin(code: string): Promise<Res<{ id: string }, RoomJoinError>>;
  /** POST /api/rooms/<code>/settings: host only, in the lobby only (`busy` otherwise); `not_found` for no open room or a caller who is not in it. */
  roomSettings(code: string, settings: RoomSettingsInput): Promise<Res<null, RoomSettingsError>>;
  /** POST /api/rooms/<code>/start `{ force }`: the round's number and go time (epoch ms); `not_found` for no open room or a caller who is not in it. */
  roomStart(code: string, force: boolean): Promise<Res<{ round: number; goAt: number }, RoomStartError>>;
  /**
   * POST /api/rooms/<code>/submit; see roomSubmitResOf. A forfeit is stored as dnf. `keepalive`, for the
   * forfeit a page sends as it goes mid-round, is honoured for a forfeit only (ignored for a run): the
   * request is issued synchronously inside the call with keepalive, with the latest token the backend
   * holds (none held: nothing is sent, and the answer is as signed out).
   */
  roomSubmit(code: string, round: number, run: RoomRun, opts?: { keepalive?: boolean }): Promise<Res<{ status: RoomStatus }, RoomSubmitError>>;
  /**
   * room_state: the room for a member (marked seen); for a signed-in stranger it is a peek (`none` or
   * `outside`) under the peek limit (`too_fast`), so do not poll it for one (roomStatePolls); a kicked
   * or left player is `outside`. `banned` for no profile or banned.
   */
  roomState(code: string): Promise<RoomStateRes>;
  /**
   * room_attack (a member call, never a nudge): an attack from the player to `a.to` in round `round` of
   * the room `roomId` (its id, as roomJoin and the room's state give it). The refusals are
   * RoomAttackError's, in the order the database answers them.
   */
  roomAttack(roomId: string, round: number, a: AttackSend): Promise<Res<null, RoomAttackError>>;
  /**
   * room_arcade: the attacks aimed at the player in the round, in the order they landed, and the
   * roster players who are out (have a result), in roster order. `not_found` for a round that is not
   * an arcade round, no such round, or a player not on its roster.
   */
  roomArcade(roomId: string, round: number): Promise<Res<{ attacks: AttackRow[]; out: string[] }, 'not_found' | 'network'>>;
  /** room_peek: the public facts of the open room of `code`, or null. Signed in only, ROOM_PEEKS_HOUR_MAX an hour (`too_fast`). */
  roomPeek(code: string): Promise<Res<RoomPeek | null, 'too_fast'>>;
  /** rooms_public: open public rooms, not locked, not full, newest first. Public: no session needed. */
  roomsPublic(): Promise<Res<RoomPeek[]>>;
  /**
   * A member call (room_seen, room_ready, …). No leave is sent as the page goes (a reload stays a member). `not_found`
   * for no open room of the code and for a stranger alike (a stranger learns nothing about a code);
   * `not_member` for a player who left the room or was kicked from it.
   */
  roomAct(code: string, action: RoomAction): Promise<Res<null, RoomActError>>;
  /** A new room bus (Realtime, or the fake's BroadcastChannel). */
  roomBus(): RoomBus;
}
