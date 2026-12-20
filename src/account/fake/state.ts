// The fake backend's whole state, kept as JSON in storage so a reload or a second page sees it, and
// the board rule over it.

import type { Doc, Provider, RunRow, SubmitResult } from '../backend';
import type { BadgeId } from '../badges';
import type { NameColourId } from '../nameColours';
import { BOARDS, isBoard, rankRuns, type Board, type RankableRun, type RankedRun } from '../boards';
import { AVATAR_TYPES, avatarOfPath, isStorageAvatar } from '../avatarUpload';
import { bannerPath, isBannerExt, type BannerExt } from '../bannerUpload';
import { finishedSeasons, seasonWindow } from '../periods';
import type { OwnProfile } from '../profile';
import { isActive } from '../supporter';
import type { DailyRow } from '../../server/store';
import type { TwistId } from '../../daily/twists';
import type { RoomStatus } from '../../rooms/score';
import type { RoundConfig, StoredRoomSettings } from '../../rooms/settings';
import { SWITCH_RULES, isSwitchDrill, type AttackKind, type Level } from '../../sim';

/** The user each provider signs in as, so signing in again with a provider returns to the same player. */
export const PROVIDER_USERS: Readonly<Record<Provider, string>> = {
  discord: '00000000-0000-4000-8000-000000000001',
  google: '00000000-0000-4000-8000-000000000002',
  x: '00000000-0000-4000-8000-000000000003',
};

export interface FakeRun extends RunRow { userId: string; hidden: boolean; updatedAt: string }

/**
 * The origin the fake's storage avatars are written under, as a Supabase project's URL would be:
 * avatar_url holds a storage-shaped URL (isStorageAvatar of this origin) as the database does, and
 * the fake's reads give the stored file (FakeState.avatars) as a `data:` URL in its place.
 */
export const FAKE_STORAGE_ORIGIN = 'https://fakefakefakefakefake.supabase.co';

/**
 * A profile as the database row holds it: `avatarHidden` and the avatar slot's columns are the avatar's
 * (avatar_hidden, avatar_busy_until, avatar_day, avatar_day_count), absent false and free; a custom
 * avatar is `avatarUrl` pointing at its file in FakeState.avatars. The banner's likewise: `bannerAt`
 * the server's stamp (banner_at, ms; absent or null none), its file in FakeState.banners.
 */
export type StoredProfile = Omit<
  OwnProfile,
  'avatarCustom' | 'avatarHidden' | 'badgeChoice' | 'supporterUntil' | 'supporterMonths' | 'nameColourChoice' | 'bannerSet' | 'bannerUrl' | 'bannerHidden'
> & {
  banned: boolean;
  /** The badge pick (profiles.badge), stored whether earned or not; absent is null (none). */
  badgeChoice?: BadgeId | null;
  /** When the supporter time ends (profiles.supporter_until, ISO); absent is null (none). */
  supporterUntil?: string | null;
  /** The months ever supported (profiles.supporter_months); absent is 0. */
  supporterMonths?: number;
  /** The name colour pick (profiles.name_colour), stored whether supporter or not; absent is null (none). */
  nameColour?: NameColourId | null;
  avatarHidden?: boolean;
  avatarBusyUntil?: number;
  avatarDay?: string;
  avatarDayCount?: number;
  /** The custom banner's stamp (profiles.banner_at), ms, and its file's format (banner_ext), set and cleared together; absent or null is none. */
  bannerAt?: number | null;
  bannerExt?: BannerExt | null;
  bannerHidden?: boolean;
  /** The banner slot (banner_busy_until, ms), the UTC day of the last counted upload (banner_day) and that day's uploads (banner_day_count); absent is free and none. */
  bannerBusyUntil?: number;
  bannerDay?: string;
  bannerDayCount?: number;
  /** When the account's allowance counts from (the database's quota_from, ISO); absent reads as createdAt. */
  quotaFrom?: string;
};

/**
 * A stored avatar URL as a read shows it: a storage avatar (FAKE_STORAGE_ORIGIN) becomes the stored
 * file as a data: URL, null when the file is gone; a provider's picture stays as it is.
 */
export function avatarShown(s: FakeState, url: string | null): string | null {
  if (url === null || !isStorageAvatar(url, FAKE_STORAGE_ORIGIN)) return url;
  const path = url.slice(url.indexOf('/avatars/') + '/avatars/'.length).split('?')[0];
  const ext = avatarOfPath(path)?.ext;
  const file = ext === undefined ? undefined : (s.avatars ?? {})[path];
  return file && ext !== undefined ? `data:${AVATAR_TYPES[ext]};base64,${file.data}` : null;
}

/** avatarShown for a public read: a storage avatar only, as avatar_shown and publicAvatarOf; a provider's picture is none. */
export function publicAvatarShown(s: FakeState, url: string | null): string | null {
  return url !== null && isStorageAvatar(url, FAKE_STORAGE_ORIGIN) ? avatarShown(s, url) : null;
}

/**
 * The banner a player's stamp names (its format, bannerExt) as a data: URL of its bytes, of the type it
 * was stored as (the fake has no server to serve them); null with no stamp or no file there.
 */
export function bannerFileUrl(s: FakeState, p: StoredProfile): string | null {
  if (typeof p.bannerAt !== 'number' || !isBannerExt(p.bannerExt)) return null;
  const file = (s.banners ?? {})[bannerPath(p.id, p.bannerExt)];
  return file ? `data:${file.type};base64,${file.data}` : null;
}

/** supporter_active: the player's supporter time runs past `now` (the fake's clock, ms). */
export function supporterActive(p: StoredProfile, now: number): boolean {
  return isActive(p.supporterUntil ?? null, new Date(now));
}

/** A row of room_members (20261204000022_rooms.sql); times are the fake's clock, ms. Current: not kicked and `leftAt` null. */
export interface FakeRoomMember {
  userId: string;
  joinedAt: number;
  seenAt: number;
  readyAt: number | null;
  watching: boolean;
  kicked: boolean;
  leftAt: number | null;
  /** The member-write window (acts_at, acts_n): `actsN` writes since `actsAt`; absent is none. */
  actsAt?: number | null;
  actsN?: number;
}

/** A row of room_rounds: `closedAt` null while open. */
export interface FakeRound { round: number; match: number; config: RoundConfig; seed: number; twist: TwistId | null; goAt: number; deadline: number; roster: string[]; closedAt: number | null }

/** A row of room_results: `place` and `points` null until the round closes. */
export interface FakeRoomResult {
  round: number;
  userId: string;
  status: RoomStatus;
  reason: string | null;
  score: number;
  hits: number;
  shots: number;
  accuracy: number;
  place: number | null;
  points: number | null;
  at: number;
  /** A knockout round's standing (room_results.standing); absent or null for none. */
  standing?: number | null;
}

/** A row of room_attacks: an attack of round `round`, `at` (ms) its created_at. */
export interface FakeAttack { round: number; from: string; to: string; seq: number; kind: AttackKind; level: Level; sentMs: number; at: number }

/** A row of rooms with its members, rounds and results (the fake's mirror is src/account/fake/rooms.ts). */
export interface FakeRoom {
  id: string;
  code: string;
  host: string | null;
  public: boolean;
  locked: boolean;
  settings: StoredRoomSettings;
  match: number;
  createdAt: number;
  touchedAt: number;
  closedAt: number | null;
  members: FakeRoomMember[];
  rounds: FakeRound[];
  results: FakeRoomResult[];
  /** room_attacks of the room's rounds; absent is none. */
  attacks?: FakeAttack[];
}

/** A daily run's verdict (public.daily_runs): the server's row for one of the player's runs. */
export interface FakeDaily extends DailyRow { userId: string }

/**
 * The fake's day 1 when the state names none (FakeState.dailyEpoch): a fixed past date, so the fake
 * has a daily whatever DAILY_EPOCH is (only the real server and GET /api/daily use that).
 */
export const FIXTURE_DAILY_EPOCH = '2026-11-01';

/**
 * A stored award (the database's badges row, with its badge_runs): when it was earned, the runs that
 * hold a run-bound badge (RUN_BOUND; none for the rest), and whether the launch backfill granted it.
 * Written by the fake's awards alone (badges.ts).
 */
export interface FakeBadge { userId: string; badge: BadgeId; at: string; runs: { runId: string; board: Board }[]; backfill: boolean }

/** A stored custom avatar (the bucket's object, which only the server writes): its content type, its bytes as base64, and when it was written (the fake's clock, ms). */
export interface FakeAvatar { type: string; data: string; at: number }

export interface FakeState {
  /** The signed-in user's id. */
  session: string | null;
  /**
   * Auth users: `avatarUrl` is the provider's picture in their metadata (which a player can write);
   * `identity` their sign-in identity, `provider:providerId` as auth.identities holds it (identityOf).
   */
  users: { id: string; avatarUrl: string | null; identity?: string }[];
  profiles: StoredProfile[];
  runs: FakeRun[];
  docs: (Doc & { userId: string; updatedAt: string })[];
  /** The awards (badges.ts); absent is none. */
  badges?: FakeBadge[];
  /** path → base64 of the gzip bytes */
  logs: Record<string, string>;
  /** path → when the log was last written (the fake's clock, ms); a log missing here has no known time, and is never an orphan. */
  logsAt: Record<string, number>;
  /** The avatars bucket: path (`<user id>/avatar.<ext>`) → the object. */
  avatars: Record<string, FakeAvatar>;
  /** The banners bucket: path (`<user id>/banner.<webp|jpg>`) → the object, as an avatar's. */
  banners: Record<string, FakeAvatar>;
  /** The database's submissions, `at` and `claimedAt` (the pending claim's lease start) in ms. */
  submissions: { ticketId: string; userId: string; runId: string; at: number; claimedAt: number; outcome: SubmitResult | null; detail: unknown }[];
  /** Refused ticket reuses (the database's ticket_reuses), `at` in ms: they count toward the submission limits. */
  reuses: { userId: string; at: number }[];
  /** Tickets granted (the database's ticket_mints), `at` in ms. */
  mints: { userId: string; drill: string; durationMs: number; count: number; at: number }[];
  /** Every method that returns a result answers `offline`. */
  offline: boolean;
  /** Every answer waits this long. */
  delayMs: number;
  /** The fake's clock is Date.now() + skewMs. */
  skewMs: number;
  /** Rows per pull page. */
  pageCap: number;
  /** Reads named here (`profile`, `bests`, `activity`, `recent`, `series`, `board`, `boardRank`, `seasons`, `daily`, `dailyBoard`, `dailyMe`, `roomState`, `roomPeek`, `roomsPublic`) answer `failed`, and `roomAttack` and `roomArcade` answer `network`: for browser tests of one section failing. */
  failing: string[];
  /**
   * Calls named here (`ownProfile`, `board`, `daily`, `dailyBoard`, `dailyMe`) do not answer while named: for browser tests of a read that hangs
   * rather than fails, and (the name taken out) of one that answers late.
   */
  stalled?: string[];
  /** Test only: when set, the board reads (`board`, `boardRank`, `dailyBoard`, `dailyMe`) count themselves here as they answer. */
  reads?: Record<string, number>;
  /**
   * Test only: while set, a tickets answer is held back once the server has minted it (the mint is
   * recorded at once), and goes out when it is cleared: for browser tests of a start that waits for
   * its board's ticket. A dailyTickets call instead waits before the mint, which happens when this is
   * cleared, by the clock then (so a held call across midnight gets the new day's tickets).
   */
  ticketsHeld?: boolean;
  /** Test only: the whole database is full (20261204000011_capacity.sql): a push that would write rows answers `capacity`. */
  capacityFull?: boolean;
  /**
   * The sign-in identities of banned players kept at their deletion (the database's banned_identities),
   * as the keys (identityOf), unhashed; absent is none.
   */
  bannedIdentities?: string[];
  /** The daily verdicts (the database's daily_runs); absent is none. */
  daily?: FakeDaily[];
  /** Test knob: the fake's daily epoch (day 1); absent is FIXTURE_DAILY_EPOCH. */
  dailyEpoch?: string;
  /** The rooms (rooms, room_members, room_rounds, room_results); absent is none. */
  rooms?: FakeRoom[];
  /** Each create, join attempt and peek of a player (room_limits), `at` in ms; absent is none. */
  /** room_limits: a replay claim names its slot (`roomId`, `round`). */
  roomLimits?: { userId: string; kind: 'create' | 'join' | 'peek' | 'start' | 'replay'; at: number; roomId?: string; round?: number }[];
  /** Test only: while set, a room submission (roomSubmit) waits before it is sent; once cleared it is judged by the clock then. */
  roomSubmitsHeld?: boolean;
  /** Test only: while set, every fake room bus (FakeRoomBus) reports `status(false)`, sends nothing and delivers nothing; cleared, it is up again at its next message or ping. */
  roomBusDown?: boolean;
  /** Test only: user ids whose next room submission's summary score is raised by 100 before it is sent (each id taken out once a forged submission is answered ok; a forfeit is not one). */
  roomForge?: string[];
}

export function emptyState(): FakeState {
  return { session: null, users: [], profiles: [], runs: [], docs: [], logs: {}, logsAt: {}, avatars: {}, banners: {}, submissions: [], reuses: [], mints: [], offline: false, delayMs: 0, skewMs: 0, pageCap: 1000, failing: [] };
}

/**
 * The sign-in identity of user `id`, `provider:providerId` (the key banned_identities hashes): their
 * `identity`, else `${provider}:${id}` for a provider's own user (PROVIDER_USERS); null for no such
 * user, or one of no provider.
 */
export function identityOf(s: FakeState, id: string): string | null {
  const u = s.users.find((x) => x.id === id);
  if (u === undefined) return null;
  if (u.identity !== undefined) return u.identity;
  const provider = (Object.keys(PROVIDER_USERS) as Provider[]).find((p) => PROVIDER_USERS[p] === id);
  return provider === undefined ? null : `${provider}:${id}`;
}

// The board rule over the state, which the fake's reads and its server store (server.ts) share.

/** The players whose runs may show: those with a profile who are not banned, by id. */
export function shown(s: FakeState): Map<string, FakeState['profiles'][number]> {
  return new Map(s.profiles.filter((p) => !p.banned).map((p) => [p.id, p]));
}

/** The switching rule of the boards (migration 20261204000028): a switching run counts only under the current switching rules; every other drill does. */
export const switchCounts = (r: FakeRun): boolean => !isSwitchDrill(r.summary.drill) || r.summary.switchRules === SWITCH_RULES;

/** The board rule: verified, not held, not hidden runs of a board, of players with a profile who are not banned, and switching runs only of the current rules. */
export function counted(s: FakeState): FakeRun[] {
  const players = shown(s);
  return s.runs.filter((r) => r.verified && !r.held && !r.hidden && players.has(r.userId) && isBoard(r.summary) && switchCounts(r));
}

export const onBoard = (r: FakeRun, b: Board) => r.summary.drill === b.drill && r.summary.durationMs === b.durationMs;

function rankable(r: FakeRun): RankableRun {
  const { id, score, accuracy, cm360, at } = r.summary;
  return { userId: r.userId, runId: id, score, accuracy, cm360, at, hasLog: r.logPath !== null };
}

/** One row per counted player of `board`, ranked; runs before `since` and at or after `until` left out. */
export function ranked(runs: readonly FakeRun[], board: Board, since: string | null, until: string | null = null): RankedRun[] {
  return rankRuns(runs.filter((r) => onBoard(r, board)).map(rankable), since, until);
}

/** A podium place of a finished season (`yyyy-mm`) on a board. */
export interface SeasonStanding { month: string; board: Board; rank: 1 | 2 | 3; userId: string; score: number }

/** Each season finished by `now` (ms), newest first, then each board in BOARDS order: its top 3 by the board rule inside the month (season_podiums_at). */
export function seasonStandings(s: FakeState, now: number): SeasonStanding[] {
  const runs = counted(s);
  return finishedSeasons(new Date(now)).flatMap((month) => {
    const { since, until } = seasonWindow(month);
    return BOARDS.flatMap((board) =>
      ranked(runs, board, since, until)
        .slice(0, 3)
        .map((r) => ({ month, board, rank: r.rank as SeasonStanding['rank'], userId: r.userId, score: r.score })),
    );
  });
}
