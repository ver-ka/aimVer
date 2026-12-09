// The fake backend's whole state, kept as JSON in storage so a reload or a second page sees it, and
// the board rule over it.

import type { Doc, Provider, RunRow, SubmitResult } from '../backend';
import type { BadgeId } from '../badges';
import { BOARDS, isBoard, rankRuns, type Board, type RankableRun, type RankedRun } from '../boards';
import type { BannerFile } from '../bannerUpload';
import { finishedSeasons, seasonWindow } from '../periods';
import type { OwnProfile } from '../profile';
import type { DailyRow } from '../../server/store';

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
 * A profile as the database row holds it: `bannerHidden` is the owner's moderation flag for a custom
 * banner (banner_hidden), absent is false; `bannerStamp` the custom banner the server last wrote
 * (banner_ext and banner_at), absent is none; the rest the banner rate limit's columns. The file itself
 * lives in FakeState.banners. `avatarHidden` and the avatar slot's columns are the avatar's
 * (avatar_hidden, avatar_busy_until, avatar_day, avatar_day_count), absent false and free; a custom
 * avatar is `avatarUrl` pointing at its file in FakeState.avatars.
 */
export type StoredProfile = Omit<OwnProfile, 'bannerUpload' | 'bannerHidden' | 'avatarCustom' | 'avatarHidden' | 'badgeChoice'> & {
  banned: boolean;
  /** The badge pick (profiles.badge), stored whether earned or not; absent is null (auto). */
  badgeChoice?: BadgeId | null;
  bannerHidden?: boolean;
  bannerStamp?: BannerFile | null;
  /** The banner slot (banner_busy_until, ms), the UTC day of the last counted upload (banner_day) and that day's uploads (banner_day_count); absent is free and none. */
  bannerBusyUntil?: number;
  bannerDay?: string;
  bannerDayCount?: number;
  avatarHidden?: boolean;
  avatarBusyUntil?: number;
  avatarDay?: string;
  avatarDayCount?: number;
  /** When the account's allowance counts from (the database's quota_from, ISO); absent reads as createdAt. */
  quotaFrom?: string;
};

/** A daily run's verdict (public.daily_runs): the server's row for one of the player's runs. */
export interface FakeDaily extends DailyRow { userId: string }

/**
 * The fake's day 1 when the state names none (FakeState.dailyEpoch): a fixed past date, so the fake
 * has a daily whatever DAILY_EPOCH is (only the real server and GET /api/daily use that).
 */
export const FIXTURE_DAILY_EPOCH = '2026-11-01';

/** A stored custom banner (the bucket's object, which only the server writes): its content type, its bytes as base64, and when it was written (the fake's clock, ms). */
export interface FakeBanner { type: string; data: string; at: number }

/**
 * A stored award (the database's badges row, with its badge_runs): when it was earned, the runs that
 * hold a run-bound badge (RUN_BOUND; none for the rest), and whether the launch backfill granted it.
 * Written by the fake's awards alone (badges.ts).
 */
export interface FakeBadge { userId: string; badge: BadgeId; at: string; runs: { runId: string; board: Board }[]; backfill: boolean }

/** A stored custom avatar, as FakeBanner: its content type, its bytes as base64, and when it was written. */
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
  /** The banners bucket: path (`<user id>/banner.<ext>`) → the object. */
  banners: Record<string, FakeBanner>;
  /** The avatars bucket: path (`<user id>/avatar.<ext>`) → the object. */
  avatars: Record<string, FakeAvatar>;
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
  /** Public reads named here (`profile`, `bests`, `activity`, `recent`, `series`, `board`, `boardRank`, `seasons`, `daily`, `dailyBoard`, `dailyMe`) answer `failed`: for browser tests of one section failing. */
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
}

export function emptyState(): FakeState {
  return { session: null, users: [], profiles: [], runs: [], docs: [], logs: {}, logsAt: {}, banners: {}, avatars: {}, submissions: [], reuses: [], mints: [], offline: false, delayMs: 0, skewMs: 0, pageCap: 1000, failing: [] };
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

/** The board rule: verified, not held, not hidden runs of a board, of players with a profile who are not banned. */
export function counted(s: FakeState): FakeRun[] {
  const players = shown(s);
  return s.runs.filter((r) => r.verified && !r.held && !r.hidden && players.has(r.userId) && isBoard(r.summary));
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
