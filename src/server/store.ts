// What the server's cores (tickets.ts, and Tasks 10 and 12's) are given: the store they read and write,
// the ticket key and their sources of time, seeds and ids. The route handlers build it from the
// Supabase keys (env.ts); the fake backend builds it over its own state (src/account/fake/server.ts),
// so one core answers both. Nothing here holds a secret, so the fake may import it.

import type { AttackRow, RunRow, SubmitResult } from '../account/backend';
import type { Board } from '../account/boards';
import type { BannerExt } from '../account/bannerUpload';
import type { RoomStatus } from '../rooms/score';
import type { RoundConfig, StoredRoomSettings } from '../rooms/settings';

export interface ServerStore {
  /** The user a session token belongs to, or null. */
  userOf(token: string): Promise<string | null>;
  /**
   * The player's profile, or null when the player has not claimed a handle; `avatarHidden` and
   * `bannerHidden` are the owner's flags on their custom avatar and banner, `supporterUntil` when their
   * supporter time ends (ISO; null for none).
   */
  profileOf(userId: string): Promise<{ handle: string; banned: boolean; avatarHidden: boolean; bannerHidden: boolean; supporterUntil: string | null } | null>;
  /**
   * Whether the player may be given `count` more tickets of `board` (mint_guard): 'too_fast' past 30
   * a board in a rolling hour or 300 in all in a rolling day, recording nothing; else the grant is
   * recorded and 'ok'; 'no_user' when the player's user is gone by then (the grant's foreign key).
   */
  mintAllowed(userId: string, board: Board, count: number): Promise<'ok' | 'too_fast' | 'no_user'>;
  /**
   * Whether a submission of `runId` on ticket `ticketId` may go ahead (submit_guard), under a lock on
   * the player: the ticket already recorded for this player and run gives 'done' once finished, and
   * while pending 'ok' (the claim renewed) once the last claim is SUBMIT_LEASE_MS old, else 'pending';
   * then a submission or ticket reuse of the player in the last SUBMIT_GAP_MS gives 'too_fast', and
   * SUBMITS_DAY_MAX of them in a rolling day 'daily_cap'; then a ticket recorded for anything else,
   * or the run recorded under another ticket, gives 'ticket_used' (the attempt recorded); else the
   * pending submission is recorded: 'ok'.
   */
  guard(userId: string, ticketId: string, runId: string): Promise<'ok' | 'done' | 'pending' | 'ticket_used' | 'too_fast' | 'daily_cap'>;
  /** A submission's outcome, or null while pending or unknown. */
  outcome(ticketId: string): Promise<SubmitResult | null>;
  /** Sets a pending submission's outcome and detail; the first one set stays. */
  finish(ticketId: string, result: SubmitResult, detail: unknown): Promise<void>;
  /** The board's all-time #1 score (its counted runs; null when it is empty) and how many players it counts. */
  boardTop(board: Board): Promise<{ top: number | null; total: number }>;
  /** The player's best score of the board at or after `since` (all time when null) over verified runs that are not hidden or held; null for none. */
  bestOf(userId: string, board: Board, since: string | null): Promise<number | null>;
  /**
   * Inserts the run, or writes every column of it over a stored row that is not verified (the
   * stored row's hidden flag stays). False when the stored row is verified and was left alone.
   */
  writeRun(userId: string, row: RunRow): Promise<boolean>;
  /** Stores a gzipped log at `path` in the private logs bucket, over one already there; false when it fails. */
  putLog(path: string, gz: Uint8Array): Promise<boolean>;
  /** Forgets the run's log path (clear_log_paths), as after an upload that failed. */
  clearLog(userId: string, runId: string): Promise<void>;
  /** Whether the player's stored run is verified and held, or null when there is no such run. */
  runFlags(userId: string, runId: string): Promise<{ verified: boolean; held: boolean } | null>;
  /**
   * Forgets up to `limit` submissions past their keep (prune_submissions,
   * 20261204000010_final_fixes.sql): 7 days, or 30 for one with a detail. How many it forgot.
   */
  pruneSubmissions(limit: number): Promise<number>;
  /** The player's all-time rank on the board and the board's size, or null when they are not on it. */
  rankOf(userId: string, board: Board): Promise<{ rank: number; total: number } | null>;
  /**
   * Deletes the player: their custom banner, custom avatar and stored logs, then their user, whose rows (profile,
   * runs, docs, submissions, ticket mints and reuses) go with it by cascade. False when there is no
   * such user.
   */
  deleteUser(userId: string): Promise<boolean>;
  /**
   * Keeps a one-way hash of each sign-in identity of the player when their profile is banned
   * (keep_ban, 20261204000018_ban_identities.sql), so that a new account with one of them starts
   * banned; nothing for a player who is not banned. Throws when it cannot.
   */
  keepBan(userId: string): Promise<void>;
  /**
   * Stored logs whose run is no longer its player's best of its board (verified, not hidden, not
   * held) for all time or since `weekStart` (stale_logs), by user and run, `limit` at most. A held
   * run's own log is never stale: its owner may still open it.
   */
  staleLogs(weekStart: string, limit: number): Promise<{ userId: string; runId: string; path: string }[]>;
  /** Deletes objects of the logs bucket; the paths no longer stored afterwards (a path already gone counts). */
  removeLogs(paths: readonly string[]): Promise<string[]>;
  /** Forgets the log paths of these runs (clear_log_paths). */
  clearLogPaths(refs: readonly { userId: string; runId: string }[]): Promise<void>;
  /**
   * One page of the logs bucket's objects whose path starts with `prefix`, in path order, after the
   * page `cursor` names (the first page for null): each with the time of its last write (ms, NaN when
   * unknown), and the next page's cursor, null after the last page.
   */
  listLogs(prefix: string, cursor: string | null, limit: number): Promise<{ logs: { path: string; at: number }[]; next: string | null }>;
  /** Those of `paths` that some run names as its log path. */
  logsInUse(paths: readonly string[]): Promise<string[]>;
  /**
   * Claims the player's avatar slot (avatar_claim, 20261204000013_avatars.sql): an upload at most
   * once every AVATAR_GAP_MS and AVATAR_DAY_MAX times a UTC day, a removal not counted, either
   * holding the slot for AVATAR_GAP_MS.
   */
  claimAvatar(userId: string, upload: boolean): Promise<'ok' | 'too_fast' | 'no_profile'>;
  /** Stores an avatar at `path` in the public avatars bucket as `type`, over one already there, cached 300 s; false when it fails. */
  putAvatar(path: string, bytes: Uint8Array, type: string): Promise<boolean>;
  /** Deletes objects of the avatars bucket; the paths no longer stored afterwards (a path already gone counts). */
  removeAvatars(paths: readonly string[]): Promise<string[]>;
  /** The public URL of the avatar at `path` (an avatar's path, src/account/avatarUpload.ts), under the project's own origin, `?v=` `v`. */
  avatarPublicUrl(path: string, v: number): string;
  /**
   * Sets the player's avatar_url (null for none); false when the player has no profile. A provider's
   * picture is stored as none (20261204000015_avatars_own.sql's trigger), so only a storage avatar or
   * null ever lands.
   */
  setAvatarUrl(userId: string, url: string | null): Promise<boolean>;
  /** One page of the avatars bucket's objects whose path starts with `prefix`, as listLogs pages the logs bucket. */
  listAvatars(prefix: string, cursor: string | null, limit: number): Promise<{ avatars: { path: string; at: number }[]; next: string | null }>;
  /**
   * For each of `userIds` that has a profile, the bucket path its avatar_url names: storageAvatarPath
   * under the project's own origin (an exact match of the raw URL), and only for a player neither
   * banned nor hidden; null for anyone else.
   */
  avatarPathsOf(userIds: readonly string[]): Promise<{ userId: string; path: string | null }[]>;
  /**
   * Players who are banned or whose avatar is hidden and who have a file in the avatars bucket,
   * whatever avatar_url holds (hidden_avatar_owners, 20261204000016_avatar_cleanup.sql), `limit` at most.
   */
  hiddenAvatars(limit: number): Promise<string[]>;
  /** Clears the avatar_url of these players, whatever it holds. */
  clearAvatarUrls(userIds: readonly string[]): Promise<void>;
  /**
   * Claims the player's banner slot (banner_claim, 20261204000024_supporter.sql), atomically: an upload
   * only while the player is a supporter ('not_supporter' else, nothing recorded), at most once every
   * BANNER_GAP_MS and BANNER_DAY_MAX times a UTC day; a removal, supporter or not, not counted; either
   * holds the slot for BANNER_GAP_MS, so an upload and a removal of one player never overlap.
   * 'too_fast' while the slot is held or the day's uploads are spent, recording nothing; 'no_profile'
   * for a player with no profile.
   */
  claimBanner(userId: string, upload: boolean): Promise<'ok' | 'too_fast' | 'no_profile' | 'not_supporter'>;
  /** Stores a banner at `path` in the public banners bucket as `type` (the sniffed one), over one already there, cached 300 s; false when it fails. */
  putBanner(path: string, bytes: Uint8Array, type: string): Promise<boolean>;
  /** Deletes objects of the banners bucket; the paths no longer stored afterwards (a path already gone counts). */
  removeBanners(paths: readonly string[]): Promise<string[]>;
  /** Sets the player's banner stamp (profiles.banner_at, `at` in ms) and its file's format (banner_ext) together, or clears both for null; false when the player has no profile. */
  stampBanner(userId: string, stamp: { at: number; ext: BannerExt } | null): Promise<boolean>;
  /** Clears the banner stamps (and formats) of these players. */
  clearBannerStamps(userIds: readonly string[]): Promise<void>;
  /** The paths the banner stamps of `userIds` name (bannerPath of the id and banner_ext), shown or not. */
  stampedBanners(userIds: readonly string[]): Promise<string[]>;
  /** One page of the banners bucket's objects whose path starts with `prefix`, as listLogs pages the logs bucket. */
  listBanners(prefix: string, cursor: string | null, limit: number): Promise<{ banners: { path: string; at: number }[]; next: string | null }>;
  /**
   * Players whose banner goes (banner_lapsed_owners, 20261204000024_supporter.sql), who have a file in
   * the banners bucket or a stamp: banned, hidden, or whose supporter time ended before `before` (ms)
   * or who have none; in id order, `limit` at most.
   */
  lapsedBanners(before: number, limit: number): Promise<string[]>;
  /**
   * Awards the player every badge due (award_badges, 20261204000020_badges.sql), and, when `place`
   * is a counted run of theirs ranked 1 on its all-time board, first for the run.
   * Nothing for a banned player. False when a rank grant passed over its run, locked by a write in
   * flight (a hide): the caller may try once more. Throws when it cannot.
   */
  awardBadges(userId: string, place: { runId: string; rank: number } | null): Promise<boolean>;
  /** Awards each board's all-time #1 and the podiums of the seasons finished by `now` (ms) (award_ranks); the number of new badges. Throws when it cannot. */
  awardRanks(now: number): Promise<number>;
  /** awardBadges with no place for the next `limit` shown players by id after `after` (from the first when null) (award_sweep); the last id done, or null when none was left. Throws when it cannot. */
  sweepBadges(after: string | null, limit: number): Promise<string | null>;
  /**
   * Stores a daily run's verdict (daily_write, 20261204000021_daily.sql); its run must be stored first.
   * Once per run: true when the row is new, false when the run had one already (left alone).
   */
  writeDaily(userId: string, row: DailyRow): Promise<boolean>;
  /** The #1 score of daily `day`'s board (null when it is empty) and how many players it counts (daily_top). */
  dailyTop(day: number): Promise<{ top: number | null; total: number }>;
  /** The player's best score of daily `day` over their rows that are not held and whose run counts (daily_best); null for none. */
  dailyBest(userId: string, day: number): Promise<number | null>;
  /** A daily run's stored verdict: its day and held flag, or null when the run has no daily row (daily_verdict). */
  dailyVerdict(userId: string, runId: string): Promise<{ day: number; held: boolean } | null>;
  /** The player's rank on daily `day`'s board and the board's size, or null when they are not on it (daily_rank). */
  dailyRankOf(userId: string, day: number): Promise<{ rank: number; total: number } | null>;
  /**
   * Makes a room of `code` with the player as host and first member (room_create,
   * 20261204000022_rooms.sql): its id, or 'too_fast' (rooms made this hour), 'have_room' with the code of
   * the open room the player hosts or is in, 'busy' (open rooms server-wide), 'taken' (the code is open).
   */
  roomCreate(userId: string, code: string, settings: StoredRoomSettings): Promise<{ id: string } | { error: 'taken' | 'busy' | 'too_fast' } | { error: 'have_room'; code: string }>;
  /** Joins the player to the open room of `code` (room_join): its id, or why not, in room_join's order. */
  roomJoin(userId: string, code: string): Promise<{ id: string } | { error: 'not_found' | 'full' | 'kicked' | 'locked' | 'too_fast' }>;
  /** Sets the settings of `code`'s room as the player (room_settings): host only, lobby only; 'banned' for a player with no profile or banned. */
  roomSettings(userId: string, code: string, settings: StoredRoomSettings): Promise<'ok' | 'not_found' | 'not_host' | 'busy' | 'banned'>;
  /** Starts a round of `code`'s room with `seed` as the player (room_start): its number and go time (epoch ms), or why not. */
  roomStart(
    userId: string,
    code: string,
    seed: number,
    force: boolean,
  ): Promise<{ round: number; goAt: number } | { error: 'not_found' | 'not_host' | 'busy' | 'not_ready' | 'need_2' | 'over' | 'banned' | 'too_fast' }>;
  /**
   * The latest round of `code`'s open room for a current member of it (room_round; an overdue round
   * closed first), or null. `claim`: the round the caller will replay, which asks a replay claim on their
   * slot (the row's `claim`); null asks none.
   */
  roomRound(userId: string, code: string, claim: number | null): Promise<RoomRoundRow | null>;
  /**
   * Stores the player's result of round `round` of room `roomId` once (room_submit): `fresh` false gives
   * the result already stored; 'no_round' for no such round or a player not on its roster.
   */
  roomSubmit(userId: string, roomId: string, round: number, result: RoomResultRow): Promise<{ fresh: boolean; result: RoomResultStored } | { error: 'no_round' }>;
  /**
   * Every attack and result of round `round` of room `roomId` (room_arcade_of), for the judge: the rows
   * in the order they landed, the results by user id; empty for no such round.
   */
  roomArcade(roomId: string, round: number): Promise<{ attacks: RoomAttackOf[]; results: { userId: string; status: RoomStatus; standing: number | null }[] }>;
  /** The cron's room cleanup (rooms_cleanup): rooms idle 6 h closed, rooms closed 24 h deleted, old limit rows pruned. */
  roomsCleanup(): Promise<{ closed: number; deleted: number }>;
}

/**
 * A daily run's verdict, as public.daily_runs holds it: its run, the daily's number (from the run's
 * signed ticket), when it was played, its numbers and whether it is held.
 */
export interface DailyRow {
  runId: string;
  day: number;
  at: string;
  score: number;
  accuracy: number;
  cm360: number;
  held: boolean;
}

/**
 * The latest round of a room for one of its current members (room_round): times are epoch ms; `mine`
 * is that member's stored result status for the round, or null; `claim` the replay claim asked for
 * ('ok' taken, 'pending' held by another call, 'too_fast' past the replay limits, null none asked or the
 * slot cannot be replayed); `now` the database's clock.
 */
export interface RoomRoundRow {
  roomId: string;
  round: number;
  config: RoundConfig;
  seed: number;
  goAt: number;
  deadline: number;
  roster: string[];
  closed: boolean;
  mine: RoomStatus | null;
  claim: 'ok' | 'pending' | 'too_fast' | null;
  now: number;
}

/** A roster player's result of a round, as room_submit takes and stores it. */
export interface RoomResultRow {
  status: RoomStatus;
  reason: string | null;
  score: number;
  hits: number;
  shots: number;
  accuracy: number;
  /** A knockout round's standing (room_results.standing), null for none: a classic round's, a score race's, and every void or dnf. */
  standing: number | null;
}

/** A stored result as room_submit answers it: the row's numbers, not its standing (roomArcade reads that). */
export type RoomResultStored = Omit<RoomResultRow, 'standing'>;

/** An attack as room_arcade_of gives it: the target's `to` with the row. */
export type RoomAttackOf = AttackRow & { to: string };

/** What the daily needs on the server: the key of its seeds (dailyKey of the daily secret) and day 1's date. */
export interface DailyDeps {
  key: CryptoKey;
  epoch: string;
}

export interface ServerDeps {
  store: ServerStore;
  /** The ticket key (ticketKey). */
  key: CryptoKey;
  /** The daily's key and epoch; null while the daily secret is not set (no daily is served, minted or judged). */
  daily: DailyDeps | null;
  now(): number;
  /** A uint32. */
  seed(): number;
  uuid(): string;
}

/** A core's answer: the HTTP status and its JSON body. */
export interface Reply<T> {
  status: number;
  body: T | { error: string };
}
