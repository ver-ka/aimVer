// The backend that runs in the page, for tests and local play. Its whole state lives in one storage
// entry, read at the start of every call and written back at the end, so a reload or a second page
// sees the same account. It keeps the database's rules for what it stores (Task 7) and reads (Task 8).
// A player pushes runs and docs only once they have a profile (20261204000010); the database's
// whole-size guard (20261204000011) answers `capacity` while the test state sets capacityFull.
//
// The public reads' rules, which Task 8's SQL functions copy:
// - A run is counted (boards, bests, series, run, log) when it is verified, not held, not hidden, on
//   a board, and its player has a profile and is not banned.
// - Nothing about a banned player is public: profile is null, activity and recent are empty, and
//   none of their runs or logs answer. A player with no profile has no activity or recent either.
// - activity counts every run (verified or not) per UTC day, its time held to
//   [2026-01-01, now + 1 day], since a client sets the time of the runs it pushes.
// - recent lists counted runs, plus the caller's own held runs (marked held), newest 10.
// - log answers the bytes only when the run whose logPath it is is counted.
// - An avatar is a storage avatar or none (20261204000015_avatars_own.sql): the claim stores none,
//   and the public reads show a storage avatar only (publicAvatarShown). A profile from before that
//   may still hold a provider's picture, which its owner alone reads, for the browser to copy.
// - A ban outlives the account (20261204000018_ban_identities.sql): deleting a banned player keeps
//   their sign-in identity (the server store's keepBan), and a claim by a user with a kept identity
//   starts banned.
// - A supporter's custom banner is written by the server's core (src/server/banner.ts) alone, as POST
//   and DELETE /api/banner are, after the client's own check (checkBanner). profile shows it (the
//   stored file as a data: URL, FakeState.banners) only while the player is a supporter, the stamp is
//   set and the owner has not hidden it (profile_page).
// - Badges are awarded by the server store alone (badges.ts, as the database's award functions). A
//   profile lists the player's live badges (liveBadges: as the revoke triggers leave them), and a
//   board row shows one (shownBadge: the pick while earned, else none).
// - Rooms (fake/rooms.ts mirrors 20261204000022_rooms.sql): create, join, settings, start and submit
//   go through the server's cores (src/server/rooms.ts) as the routes do; room_state, room_peek,
//   rooms_public and the member calls are the mirror's functions. A change nudges the room's bus
//   (fakeNudge) once the state is written; roomBus is the FakeRoomBus over the same BroadcastChannel.
//
// Two tabs of one browser share the state (localStorage). Every call reads, changes and writes it
// inside the Web Lock FAKE_LOCK (where navigator.locks exists), so two tabs never interleave. For the
// e2e, a tab whose sessionStorage holds FAKE_TAB_SESSION_KEY is that user, in place of the stored
// session, in every call (the tab's own player); the stored session is left as it was.

import { isBadgeId, shownBadge } from '../badges';
import { bannerResOf, checkBanner, encodeBanner, type BannerError, type EncodeBanner } from '../bannerUpload';
import { isNameColourId } from '../nameColours';
import { badgeTierOf, supporterTier } from '../supporter';
import { avatarResOf, checkAvatar, encodeAvatar, isStorageAvatar, type EncodeAvatar } from '../avatarUpload';
import { setRunStatus, type RunStatus } from '../../sync/hooks';
import { BOARDS, PAGE_SIZE, isBoard, type Board, type RankedRun } from '../boards';
import { handleChangeAllowedAt, handleError } from '../handle';
import { utcDay } from '../periods';
import { BIO_MAX, cleanBio, type OwnProfile, type ProfilePatch, type PublicProfile } from '../profile';
import { repairSocials } from '../socials';
import { HIDDEN_SETUP, parseRunSummary } from '../summary';
import { FAKE_STATE_KEY, FAKE_TAB_SESSION_KEY } from '../client';
import type {
  AccountExport,
  Backend,
  BestRow,
  BoardRow,
  DailyDay,
  DailyMe,
  Doc,
  DocKind,
  Page,
  ProfilePage,
  Provider,
  PublicRun,
  RecentRow,
  Res,
  RoomCreateRes,
  RoomJoinError,
  RoomRun,
  RoomSettingsError,
  RoomStartError,
  RoomStateRes,
  RoomSubmitError,
  RunRow,
  SeasonPodium,
  SeriesPoint,
  SessionUser,
  SubmitError,
  SubmitResult,
  Ticket,
} from '../backend';
import type { AttackRow, AttackSend, RoomAttackError } from '../backend';
import { ROOM_JOIN_ERRORS, ROOM_SETTINGS_ERRORS, ROOM_START_ERRORS, roomCreateResOf, roomResOf, roomSubmitResOf, submitResOf } from '../backend';
import type { RunSummary } from '../../store';
import type { DailyToday } from '../../daily/def';
import { streakOf } from '../../daily/streak';
import { dailyDaysFor, dailyRanked, dailyStreakFor } from './daily';
import { FAKE_STORAGE_ORIGIN, PROVIDER_USERS, avatarShown, bannerFileUrl, counted, emptyState, identityOf, onBoard, publicAvatarShown, ranked, seasonStandings, shown, supporterActive, type FakeRun, type FakeState, type StoredProfile } from './state';
import { boardsOf, liveBadges, liveIds, revoked } from './badges';
import { fakeDeps } from './server';
import type { ServerDeps } from '../../server/store';
import { handleDelete } from '../../server/account';
import { handleAvatar, handleAvatarDelete } from '../../server/avatar';
import { handleBanner, handleBannerDelete } from '../../server/banner';
import { handleDailyToday } from '../../server/daily';
import { handleSubmit } from '../../server/runs';
import { handleTickets } from '../../server/tickets';
import { handleRoomCreate, handleRoomJoin, handleRoomSettings, handleRoomStart, handleRoomSubmit } from '../../server/rooms';
import type { RoomBus } from '../../rooms/bus';
import type { RoomStatus } from '../../rooms/score';
import type { RoomSettingsInput } from '../../rooms/settings';
import type { RoomAction, RoomActError, RoomPeek } from '../../rooms/state';
import { fakeAttackPing, fakeNudge } from './nudge';
import { fakeRoomAct, fakeRoomArcade, fakeRoomAttack, fakeRoomPeek, fakeRoomState, fakeRoomsPublic, fakeTopicMember } from './rooms';
import { FakeRoomBus } from './roomBus';
import { DOC_BYTES_MAX, RUN_BYTES_MAX, RUN_MS_MAX, clientAllowance, hasNul, jsonbBytes, type ClientAllowance } from './limits';

type Store = Pick<Storage, 'getItem' | 'setItem'>;
type StoredDoc = FakeState['docs'][number];

/** Tests and e2e specs steer the fake through this; in a browser it is also `window.__aimverFake`. */
export interface FakeControl {
  get(): FakeState;
  set(patch: Partial<FakeState>): void;
  /** Moves the fake's clock on: skewMs += ms. */
  advance(ms: number): void;
  /** Tells this page's listeners a run's board status, as the sync engine does once a submission is answered. */
  runStatus(runId: string, status: RunStatus): void;
  /** This page's fake backend itself: for browser tests that call it directly (two tabs writing at once). */
  backend: Backend;
}

declare global {
  interface Window {
    __aimverFake?: FakeControl;
  }
}

const DOC_KINDS: readonly DocKind[] = ['settings', 'finder', 'preset', 'playlist'];
/** In code points, as the database's char_length counts. */
const DOC_ID_MAX = 64;
const COUNTRY = /^[a-z]{2}$/;
const RECENT_MAX = 10;
const SERIES_MAX = 200;
const DAY_MS = 86_400_000;
/** No run is counted on a day before this one in the activity (the database's 2026-01-01). */
const ACTIVITY_FROM_MS = Date.parse('2026-01-01T00:00:00.000Z');

/** How often a held answer looks again whether it may go (ticketsHeld, stalled, roomSubmitsHeld). */
const HELD_POLL_MS = 20;
/** The Web Lock every call holds while it reads, changes and writes the state. */
const FAKE_LOCK = 'aimver-fake-state';
/** rooms_public's page. */
const ROOMS_PUBLIC_MAX = 50;

const OFFLINE = { ok: false, error: 'offline' } as const;
const FAILED = { ok: false, error: 'failed' } as const;
const ok = <T>(data: T) => ({ ok: true, data }) as const;
const fail = <E extends string>(error: E) => ({ ok: false, error }) as const;

const iso = (ms: number) => new Date(ms).toISOString();
const isIso = (v: unknown): v is string => typeof v === 'string' && Number.isFinite(Date.parse(v)) && iso(Date.parse(v)) === v;

function load(store: Store): FakeState {
  try {
    const v: unknown = JSON.parse(store.getItem(FAKE_STATE_KEY) ?? 'null');
    // The revoke triggers' deletes, for a hide or ban written straight to storage.
    if (typeof v === 'object' && v !== null && !Array.isArray(v)) return revoked({ ...emptyState(), ...(v as Partial<FakeState>) });
  } catch {
    // Unreadable state starts over.
  }
  return emptyState();
}

function save(store: Store, s: FakeState): void {
  store.setItem(FAKE_STATE_KEY, JSON.stringify(s));
}

/** Whether the call `name` is held back (stalled). */
function stalledOn(store: Store, name: string): boolean {
  const stalled = load(store).stalled;
  return Array.isArray(stalled) && stalled.includes(name);
}

/** One more of this read, when the state counts reads (FakeState.reads). */
function counted1(s: FakeState, name: string): void {
  if (s.reads) s.reads[name] = (s.reads[name] ?? 0) + 1;
}

async function wait(store: Store): Promise<void> {
  const delay = load(store).delayMs;
  if (delay > 0) await new Promise((r) => setTimeout(r, delay));
}

/**
 * `fn` holding FAKE_LOCK where the browser has Web Locks (a tab's read and write of the shared state
 * are then one step for every other tab), else at once. Not re-entrant: `fn` never calls another
 * locked helper.
 */
function locked<T>(fn: () => T | Promise<T>): Promise<T> {
  const locks = typeof navigator === 'undefined' ? undefined : navigator.locks;
  if (locks && typeof locks.request === 'function') return locks.request(FAKE_LOCK, async () => fn()) as Promise<T>;
  return (async () => fn())();
}

/** One call: wait delayMs, then (locked) read the state, change it, write it back. Nothing awaits in between. */
async function step<T>(store: Store, fn: (s: FakeState, now: number) => T): Promise<T> {
  await wait(store);
  return locked(() => {
    const s = load(store);
    const out = fn(s, Date.now() + s.skewMs);
    save(store, s);
    return out;
  });
}

/**
 * A call that returns a result, as `step`: `offline` while the fake is offline, and `failed`, with
 * nothing saved, when the change or the write throws (data that is no JSON, a full storage).
 */
async function result<T, E extends string = never>(store: Store, fn: (s: FakeState, now: number) => Res<T, E>): Promise<Res<T, E>> {
  await wait(store);
  return locked(() => {
    try {
      const s = load(store);
      if (s.offline) return OFFLINE;
      const out = fn(s, Date.now() + s.skewMs);
      save(store, s);
      return out;
    } catch {
      return FAILED;
    }
  });
}

/**
 * A call the server's core answers, as the route handler would: `offline` while the fake is offline,
 * `failed` when it throws. The core reads and writes the state through fakeDeps; the session's user
 * id is its token.
 */
async function served<T, E extends string = never>(
  store: Store,
  fn: (deps: ServerDeps, session: string | null) => Promise<Res<T, E>>,
): Promise<Res<T, E>> {
  await wait(store);
  return locked(async () => {
    try {
      const s = load(store);
      if (s.offline) return OFFLINE;
      return await fn(await fakeDeps(() => load(store), (next) => save(store, next)), s.session);
    } catch {
      return FAILED;
    }
  });
}

/**
 * As `served`, but the core runs outside the lock and each of its store calls holds it alone: for a
 * core that judges a run (unzip and replay) between its reads and its write, so the replay never
 * holds every other call and tab back (live, the database is busy only for its own calls). Each
 * store call is one read and write of the state, so each is whole; between them other calls go, as
 * they would live.
 */
async function servedEach<T, E extends string = never>(
  store: Store,
  fn: (deps: ServerDeps, session: string | null) => Promise<Res<T, E>>,
): Promise<Res<T, E>> {
  await wait(store);
  try {
    const s = load(store);
    if (s.offline) return OFFLINE;
    const deps = await fakeDeps(() => load(store), (next) => save(store, next));
    const inner = deps.store;
    const each = new Proxy(inner, {
      get(target, key, receiver) {
        const v: unknown = Reflect.get(target, key, receiver);
        return typeof v === 'function' ? (...args: unknown[]) => locked(() => (v as (...a: unknown[]) => unknown).apply(target, args)) : v;
      },
    });
    return await fn({ ...deps, store: each }, s.session);
  } catch {
    return FAILED;
  }
}

/**
 * The store as tab `tab` sees it: with FAKE_TAB_SESSION_KEY in the tab, the state read has that user
 * as its session, and a write that leaves it so keeps the stored session (one a call changed, as
 * signOut does, is written). Without it, the store itself.
 */
function tabbed(storage: Store, tab: Pick<Storage, 'getItem'> | undefined): Store {
  if (tab === undefined) return storage;
  const tabUser = (): string | null => {
    try {
      return tab.getItem(FAKE_TAB_SESSION_KEY);
    } catch {
      return null;
    }
  };
  const asObject = (v: string | null): Record<string, unknown> | null => {
    try {
      const o: unknown = JSON.parse(v ?? 'null');
      return typeof o === 'object' && o !== null && !Array.isArray(o) ? (o as Record<string, unknown>) : null;
    } catch {
      return null;
    }
  };
  return {
    getItem(key) {
      const v = storage.getItem(key);
      const uid = key === FAKE_STATE_KEY ? tabUser() : null;
      if (uid === null) return v;
      if (v === null) return JSON.stringify({ session: uid });
      const o = asObject(v);
      return o === null ? v : JSON.stringify({ ...o, session: uid });
    },
    setItem(key, value) {
      const uid = key === FAKE_STATE_KEY ? tabUser() : null;
      const o = uid === null ? null : asObject(value);
      if (o !== null && o.session === uid) {
        storage.setItem(key, JSON.stringify({ ...o, session: asObject(storage.getItem(key))?.session ?? null }));
      } else storage.setItem(key, value);
    },
  };
}

/** The answer of a direct room call, then its nudges sent (fakeNudge) once the state is written; none for `offline` or `failed`. */
async function nudged<T, E extends string>(call: (nudge: (roomId: string) => void) => Promise<Res<T, E>>): Promise<Res<T, E>> {
  const ids: string[] = [];
  const res = await call((id) => void ids.push(id));
  if (res.ok || (res.error !== 'offline' && res.error !== 'failed')) for (const id of ids) fakeNudge(id);
  return res;
}

/** A call on the player's own data: `failed` while signed out. */
function own<T, E extends string = never>(store: Store, fn: (s: FakeState, uid: string, now: number) => Res<T, E>): Promise<Res<T, E>> {
  return result(store, (s, now) => {
    const uid = signedIn(s);
    return uid === null ? FAILED : fn(s, uid, now);
  });
}

function signedIn(s: FakeState): string | null {
  return s.users.some((u) => u.id === s.session) ? s.session : null;
}

/** The provider a fake user signs in with (PROVIDER_USERS), null for any other id. */
function providerOf(id: string): Provider | null {
  return (Object.keys(PROVIDER_USERS) as Provider[]).find((p) => PROVIDER_USERS[p] === id) ?? null;
}

function sessionUser(s: FakeState): SessionUser | null {
  const u = s.users.find((x) => x.id === s.session);
  return u ? { id: u.id, avatarUrl: u.avatarUrl, provider: providerOf(u.id) } : null;
}

/** The profile as its owner sees it: without the `banned` flag. */
function ownOf(s: FakeState, p: StoredProfile): OwnProfile {
  return {
    id: p.id,
    handle: p.handle,
    avatarUrl: avatarShown(s, p.avatarUrl),
    avatarCustom: p.avatarUrl !== null && isStorageAvatar(p.avatarUrl, FAKE_STORAGE_ORIGIN),
    avatarHidden: p.avatarHidden === true,
    bio: cleanBio(p.bio) ?? '',
    country: p.country,
    socials: repairSocials(p.socials),
    setup: p.setup,
    finder: p.finder,
    badgeChoice: p.badgeChoice ?? null,
    supporterUntil: p.supporterUntil ?? null,
    supporterMonths: p.supporterMonths ?? 0,
    nameColourChoice: p.nameColour ?? null,
    bannerSet: typeof p.bannerAt === 'number',
    bannerUrl: bannerFileUrl(s, p),
    bannerHidden: p.bannerHidden === true,
    createdAt: p.createdAt,
    showSetup: p.showSetup,
    showFinder: p.showFinder,
    handleChangedAt: p.handleChangedAt,
  };
}

function handleTaken(s: FakeState, handle: string, uid: string): boolean {
  return s.profiles.some((p) => p.handle === handle && p.id !== uid);
}

const isObjectOrNull = (v: unknown) => v === null || (typeof v === 'object' && !Array.isArray(v));

/**
 * The profile after `patch`, or why not, in the database's order: the handle trigger (reserved,
 * cooldown), then the column checks (the handle's format among them), then the unique handle.
 */
function patched(s: FakeState, p: StoredProfile, patch: ProfilePatch, now: number): StoredProfile | 'taken' | 'invalid' | 'cooldown' {
  const next = { ...p };
  const { handle, bio, country, socials, setup, finder, showSetup, showFinder, badgeChoice, nameColour } = patch;
  if (handle !== undefined && handle !== p.handle) {
    const e = typeof handle === 'string' ? handleError(handle) : 'invalid';
    if (e === 'taken') return 'taken';
    if (now < handleChangeAllowedAt(p.handleChangedAt)) return 'cooldown';
    if (e === 'invalid') return 'invalid';
    next.handle = handle;
    next.handleChangedAt = iso(now);
  }
  if (bio !== undefined) {
    if (typeof bio !== 'string' || Array.from(bio).length > BIO_MAX) return 'invalid';
    next.bio = bio;
  }
  if (country !== undefined) {
    if (country !== null && !(typeof country === 'string' && COUNTRY.test(country))) return 'invalid';
    next.country = country;
  }
  if (socials !== undefined) next.socials = repairSocials(socials);
  if (setup !== undefined) {
    if (!isObjectOrNull(setup)) return 'invalid';
    next.setup = setup;
  }
  if (finder !== undefined) {
    if (!isObjectOrNull(finder)) return 'invalid';
    next.finder = finder;
  }
  if (showSetup !== undefined) {
    if (typeof showSetup !== 'boolean') return 'invalid';
    next.showSetup = showSetup;
  }
  if (showFinder !== undefined) {
    if (typeof showFinder !== 'boolean') return 'invalid';
    next.showFinder = showFinder;
  }
  // Any of the list, earned or not (profiles_badge_check); the reads show it only while earned.
  if (badgeChoice !== undefined) {
    if (badgeChoice !== null && !isBadgeId(badgeChoice)) return 'invalid';
    next.badgeChoice = badgeChoice;
  }
  // Any of the 12, supporter or not (profiles_name_colour_check); the reads show it only while one.
  if (nameColour !== undefined) {
    if (nameColour !== null && !isNameColourId(nameColour)) return 'invalid';
    next.nameColour = nameColour;
  }
  if (next.handle !== p.handle && handleTaken(s, next.handle, p.id)) return 'taken';
  return next;
}

/** Compares keys of strings in order; ISO times as toISOString writes them sort as instants. */
function cmp(a: readonly string[], b: readonly string[]): number {
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return a[i] < b[i] ? -1 : 1;
  return 0;
}

/** `<updatedAt ISO>|<rest>` split on the first `|` (a run cursor's key), or null. */
function splitCursor(c: string): [string, string] | null {
  const bar = c.indexOf('|');
  if (bar < 0) return null;
  const at = c.slice(0, bar);
  const rest = c.slice(bar + 1);
  return isIso(at) && rest !== '' ? [at, rest] : null;
}

const runKey = (r: FakeRun) => [r.updatedAt, r.summary.id];
const docKey = (d: StoredDoc) => [d.updatedAt, d.kind, d.id];

/** A doc cursor's key: `<updatedAt>|<kind>:<id>`. */
function docCursorKey(c: string): string[] | null {
  const parts = splitCursor(c);
  if (parts === null) return null;
  const colon = parts[1].indexOf(':');
  const kind = parts[1].slice(0, colon);
  const id = parts[1].slice(colon + 1);
  return colon > 0 && DOC_KINDS.includes(kind as DocKind) && id !== '' ? [parts[0], kind, id] : null;
}

/** The page after `cursor` of rows ordered by key; `failed` for a cursor that does not parse. */
function pageOf<R, T>(
  rows: readonly R[],
  key: (r: R) => string[],
  cursor: string | null,
  cursorKey: (c: string) => string[] | null,
  cap: number,
  out: (r: R) => T,
): Res<Page<T>> {
  const after = cursor === null ? null : cursorKey(cursor);
  if (cursor !== null && after === null) return FAILED;
  const page = rows
    .filter((r) => after === null || cmp(key(r), after) > 0)
    .sort((a, b) => cmp(key(a), key(b)))
    .slice(0, cap);
  if (page.length === 0) return ok({ rows: [], cursor });
  const [updatedAt, ...rest] = key(page[page.length - 1]);
  return ok({ rows: page.map(out), cursor: `${updatedAt}|${rest.join(':')}` });
}

const runRowOf = (r: FakeRun): RunRow => ({ summary: r.summary, verified: r.verified, held: r.held, logPath: r.logPath });
const docOf = (d: Doc): Doc => ({ kind: d.kind, id: d.id, data: d.data, changedAt: d.changedAt, deleted: d.deleted });

/**
 * A doc the database takes. Its id holds no `|`, which separates a pull cursor's parts (pre-flight
 * N8); a live doc has data within DOC_BYTES_MAX, and a tombstone's is not kept, so not sized (the
 * Supabase adapter cannot store a JSON null in the not-null column, so neither backend keeps one).
 */
function docOk(d: Doc): boolean {
  if (typeof d !== 'object' || d === null) return false;
  if (!DOC_KINDS.includes(d.kind) || typeof d.id !== 'string' || d.id === '' || d.id.includes('|') || Array.from(d.id).length > DOC_ID_MAX) return false;
  if (typeof d.changedAt !== 'string' || !Number.isFinite(Date.parse(d.changedAt)) || typeof d.deleted !== 'boolean') return false;
  if (d.deleted) return !d.id.includes('\0');
  return d.data !== null && d.data !== undefined && !hasNul(d) && jsonbBytes(d.data) <= DOC_BYTES_MAX;
}

/** The database's checks on a run row: its length, its played time, the summary's size. */
function runFits(r: RunSummary): boolean {
  const played = r.endedAtMs ?? r.durationMs;
  return r.durationMs >= 1 && r.durationMs <= RUN_MS_MAX && played >= 0 && played <= r.durationMs && !hasNul(r) && jsonbBytes(r) <= RUN_BYTES_MAX;
}

/** What the player may hold now: the allowance of their account's age (quota_from, else created_at). */
function allowanceOf(p: StoredProfile, now: number): ClientAllowance {
  return clientAllowance(now - Date.parse(p.quotaFrom ?? p.createdAt));
}

/** The database's quotas on one player's rows: a count and their summed bytes. */
function withinQuota<T>(rows: readonly T[], bytes: (row: T) => number, max: number, bytesMax: number): boolean {
  return rows.length <= max && rows.reduce((t, r) => t + bytes(r), 0) <= bytesMax;
}

/**
 * What anyone sees of a profile at `now`: setup and finder only when the player shows them; the name
 * colour and the custom banner only while a supporter (profile_page), the tier from the months whether
 * or not.
 */
function publicOf(s: FakeState, p: StoredProfile, now: number): PublicProfile {
  const supporter = supporterActive(p, now);
  return {
    id: p.id,
    handle: p.handle,
    avatarUrl: publicAvatarShown(s, p.avatarUrl),
    bio: cleanBio(p.bio) ?? '',
    country: p.country,
    socials: repairSocials(p.socials),
    setup: p.showSetup ? p.setup : null,
    finder: p.showFinder ? p.finder : null,
    createdAt: p.createdAt,
    supporter,
    supporterTier: supporterTier(p.supporterMonths ?? 0),
    nameColour: supporter ? (p.nameColour ?? null) : null,
    banner: supporter && p.bannerHidden !== true ? bannerFileUrl(s, p) : null,
  };
}

const boardOf = (r: FakeRun): Board => ({ drill: r.summary.drill, durationMs: r.summary.durationMs });

/**
 * A board's row at `now`: the badge shown (shownBadge), with its tier when it is the supporter badge
 * (badge_tier), and the name colour while its player is a supporter (board_page).
 */
function boardRowOf(s: FakeState, players: Map<string, StoredProfile>, r: RankedRun, now: number): BoardRow {
  const p = players.get(r.userId)!;
  const badge = shownBadge(p.badgeChoice ?? null, liveIds(s, r.userId));
  return {
    ...r,
    handle: p.handle,
    avatarUrl: publicAvatarShown(s, p.avatarUrl),
    country: p.country,
    badge,
    nameColour: supporterActive(p, now) ? (p.nameColour ?? null) : null,
    badgeTier: badge === 'supporter' ? badgeTierOf(p.supporterMonths ?? 0) : null,
  };
}

/** A daily board's row at `now`: no badge (daily_page has none), the name colour while its player is a supporter (000024). */
function dailyRowOf(s: FakeState, players: Map<string, StoredProfile>, r: RankedRun, now: number): BoardRow {
  return { ...boardRowOf(s, players, r, now), badge: null, badgeTier: null };
}

/** Oldest first by `at` as an instant, then by id. */
function byTime(a: FakeRun, b: FakeRun): number {
  const d = Date.parse(a.summary.at) - Date.parse(b.summary.at);
  return d !== 0 ? d : cmp([a.summary.id], [b.summary.id]);
}

/** A read the test state names in `failing` answers `failed`. */
const failing = (s: FakeState, read: string) => Array.isArray(s.failing) && s.failing.includes(read);
const sinceOk = (since: string | null) => since === null || (typeof since === 'string' && Number.isFinite(Date.parse(since)));
/** A daily's number as the reads take it: a whole number of at least 1 (as the Supabase adapter checks before it asks). */
const dailyDayOk = (day: number) => Number.isSafeInteger(day) && day >= 1;
const dayOk = (day: string) => typeof day === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(day) && Number.isFinite(Date.parse(day)) && utcDay(day) === day;

function bytesOf(base64: string): Uint8Array {
  return Uint8Array.from(atob(base64), (c) => c.charCodeAt(0));
}

export interface FakeOptions {
  /** How the client crops and re-encodes an avatar before it goes up: encodeAvatar by default. */
  encodeAvatar?: EncodeAvatar;
  /** How the client re-encodes a banner before it goes up: encodeBanner by default. */
  encodeBanner?: EncodeBanner;
  /**
   * This tab's sessionStorage (e2e): a user id under FAKE_TAB_SESSION_KEY is this tab's session (see
   * tabbed). Such a tab never signs in or out: signOut would clear the stored session of every other tab
   * while this one stays its player.
   */
  tab?: Pick<Storage, 'getItem'>;
}

export class FakeBackend implements Backend {
  readonly kind = 'fake';
  readonly control: FakeControl;
  private readonly store: Store;
  private readonly listeners = new Set<(u: SessionUser | null) => void>();
  private readonly encodeAvatarFile: EncodeAvatar;
  private readonly encodeBannerFile: EncodeBanner;

  constructor(shared: Store, options: FakeOptions = {}) {
    const storage = tabbed(shared, options.tab);
    this.store = storage;
    this.encodeAvatarFile = options.encodeAvatar ?? encodeAvatar;
    this.encodeBannerFile = options.encodeBanner ?? encodeBanner;
    this.control = {
      get: () => load(storage),
      // A hide or a ban set here revokes at once, as the database's triggers do.
      set: (patch) => save(storage, revoked({ ...load(storage), ...patch })),
      advance: (ms) => {
        const s = load(storage);
        save(storage, { ...s, skewMs: s.skewMs + ms });
      },
      runStatus: (runId, status) => setRunStatus(runId, status),
      backend: this,
    };
    if (typeof window !== 'undefined') window.__aimverFake = this.control;
  }

  session(): Promise<SessionUser | null> {
    return step(this.store, sessionUser);
  }

  onSession(cb: (u: SessionUser | null) => void): () => void {
    this.listeners.add(cb);
    return () => void this.listeners.delete(cb);
  }

  async signIn(provider: Provider): Promise<void> {
    const user = await step(this.store, (s) => {
      const id = PROVIDER_USERS[provider];
      if (!s.users.some((u) => u.id === id)) s.users.push({ id, avatarUrl: null });
      s.session = id;
      return sessionUser(s);
    });
    for (const cb of [...this.listeners]) cb(user);
  }

  async signOut(): Promise<void> {
    await step(this.store, (s) => {
      s.session = null;
    });
    for (const cb of [...this.listeners]) cb(null);
  }

  async ownProfile(): Promise<Res<OwnProfile | null>> {
    while (stalledOn(this.store, 'ownProfile')) await new Promise((r) => setTimeout(r, HELD_POLL_MS));
    return own(this.store, (s, uid) => {
      const p = s.profiles.find((x) => x.id === uid);
      return ok(p ? ownOf(s, p) : null);
    });
  }

  claimHandle(handle: string): Promise<Res<OwnProfile, 'taken' | 'invalid'>> {
    return own(this.store, (s, uid, now) => {
      const e = typeof handle === 'string' ? handleError(handle) : 'invalid';
      if (e !== null) return fail(e);
      // A second claim hits the primary key, which the database reports as a unique violation.
      if (s.profiles.some((p) => p.id === uid) || handleTaken(s, handle, uid)) return fail('taken');
      // No avatar: the browser copies the provider's picture into storage afterwards (adoptAvatar). A
      // sign-in identity kept of a banned player starts the profile banned (profiles_ban_returning).
      const identity = identityOf(s, uid);
      const p: StoredProfile = {
        id: uid,
        handle,
        avatarUrl: null,
        bio: '',
        country: null,
        socials: {},
        setup: null,
        finder: null,
        createdAt: iso(now),
        showSetup: true,
        showFinder: true,
        handleChangedAt: null,
        banned: identity !== null && (s.bannedIdentities ?? []).includes(identity),
      };
      s.profiles.push(p);
      return ok(ownOf(s, p));
    });
  }

  updateProfile(patch: ProfilePatch): Promise<Res<OwnProfile, 'taken' | 'invalid' | 'cooldown'>> {
    return own(this.store, (s, uid, now) => {
      const i = s.profiles.findIndex((x) => x.id === uid);
      if (i < 0) return FAILED;
      const next = patched(s, s.profiles[i], patch, now);
      if (typeof next === 'string') return fail(next);
      s.profiles[i] = next;
      return ok(ownOf(s, next));
    });
  }

  profile(handle: string): Promise<Res<ProfilePage | null>> {
    return result(this.store, (s, now) => {
      if (failing(s, 'profile')) return FAILED;
      const h = handle.toLowerCase();
      const p = s.profiles.find((x) => x.handle === h);
      if (!p || p.banned) return ok(null);
      // The counts take every run of the player, verified or not.
      const mine = s.runs.filter((r) => r.userId === p.id);
      return ok({
        profile: publicOf(s, p, now),
        runs: mine.length,
        // played_ms is an integer column: each run's played time rounded, as the database stores it.
        playedMs: mine.reduce((t, r) => t + Math.round(r.summary.endedAtMs ?? r.summary.durationMs), 0),
        drills: new Set(mine.map((r) => r.summary.drill)).size,
        // the supporter badge with its tier from the months (badges_of)
        badges: liveBadges(s, p.id).map((b) => {
          const e = { id: b.badge, at: b.at, backfill: b.backfill, boards: boardsOf(b) };
          return b.badge === 'supporter' ? { ...e, tier: badgeTierOf(p.supporterMonths ?? 0) } : e;
        }),
      });
    });
  }

  bests(userId: string): Promise<Res<BestRow[]>> {
    return result(this.store, (s) => {
      if (failing(s, 'bests')) return FAILED;
      const runs = counted(s);
      const rows: BestRow[] = [];
      for (const board of BOARDS) {
        const all = ranked(runs, board, null);
        const own = all.find((r) => r.userId === userId);
        if (own) {
          const { rank, runId, score, accuracy, cm360, at, hasLog } = own;
          rows.push({ board: { ...board }, rank, total: all.length, runId, score, accuracy, cm360, at, hasLog });
        }
      }
      return ok(rows);
    });
  }

  activity(userId: string, sinceDay: string): Promise<Res<{ day: string; runs: number }[]>> {
    return result(this.store, (s, now) => {
      if (failing(s, 'activity')) return FAILED;
      if (!dayOk(sinceDay)) return FAILED;
      if (!shown(s).has(userId)) return ok([]);
      const days = new Map<string, number>();
      for (const r of s.runs) {
        if (r.userId !== userId) continue;
        // A client sets the time of the runs it pushes, so it is held to [ACTIVITY_FROM, now + 1 day].
        const day = utcDay(Math.min(Math.max(Date.parse(r.summary.at), ACTIVITY_FROM_MS), now + DAY_MS));
        if (day >= sinceDay) days.set(day, (days.get(day) ?? 0) + 1);
      }
      return ok([...days.keys()].sort().map((day) => ({ day, runs: days.get(day)! })));
    });
  }

  recent(userId: string): Promise<Res<RecentRow[]>> {
    return result(this.store, (s) => {
      if (failing(s, 'recent')) return FAILED;
      // Every listed run must open (pre-flight N7): nothing of a banned player, and only runs on a board.
      if (!shown(s).has(userId)) return ok([]);
      const mine = signedIn(s) === userId;
      return ok(
        s.runs
          .filter((r) => r.userId === userId && r.verified && !r.hidden && (!r.held || mine) && isBoard(r.summary))
          .sort((a, b) => byTime(b, a))
          .slice(0, RECENT_MAX)
          .map((r) => {
            const { id, score, accuracy, cm360, at } = r.summary;
            return { runId: id, board: boardOf(r), score, accuracy, cm360, at, hasLog: r.logPath !== null, held: r.held };
          }),
      );
    });
  }

  series(userId: string, board: Board): Promise<Res<SeriesPoint[]>> {
    return result(this.store, (s) =>
      failing(s, 'series')
        ? FAILED
        : ok(
            counted(s)
              .filter((r) => r.userId === userId && onBoard(r, board))
              .sort(byTime)
              .slice(-SERIES_MAX)
              .map((r) => ({ score: r.summary.score, at: r.summary.at })),
          ),
    );
  }

  async board(board: Board, since: string | null, page: number): Promise<Res<{ rows: BoardRow[]; total: number }>> {
    while (stalledOn(this.store, 'board')) await new Promise((r) => setTimeout(r, HELD_POLL_MS));
    return result(this.store, (s, now) => {
      counted1(s, 'board');
      if (failing(s, 'board') || !sinceOk(since) || !Number.isInteger(page) || page < 1) return FAILED;
      const all = ranked(counted(s), board, since);
      const players = shown(s);
      const rows = all.slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE).map((r) => boardRowOf(s, players, r, now));
      return ok({ rows, total: all.length });
    });
  }

  boardRank(board: Board, since: string | null, userId: string): Promise<Res<{ row: BoardRow; total: number } | null>> {
    return result(this.store, (s, now) => {
      counted1(s, 'boardRank');
      if (failing(s, 'boardRank') || !sinceOk(since)) return FAILED;
      const all = ranked(counted(s), board, since);
      const own = all.find((r) => r.userId === userId);
      return ok(own ? { row: boardRowOf(s, shown(s), own, now), total: all.length } : null);
    });
  }

  seasons(): Promise<Res<SeasonPodium[]>> {
    return result(this.store, (s, now) => {
      if (failing(s, 'seasons')) return FAILED;
      const players = shown(s);
      // A banned player is in no season (counted), and every standing's player is shown.
      return ok(
        seasonStandings(s, now).flatMap((r) => {
          const p = players.get(r.userId);
          return p ? [{ month: r.month, board: r.board, rank: r.rank, userId: r.userId, handle: p.handle, avatarUrl: publicAvatarShown(s, p.avatarUrl), score: r.score }] : [];
        }),
      );
    });
  }

  /** The server's handleDailyToday, as GET /api/daily: 404 (before day 1) is null. No session needed. */
  async daily(): Promise<Res<DailyToday | null>> {
    while (stalledOn(this.store, 'daily')) await new Promise((r) => setTimeout(r, HELD_POLL_MS));
    return served(this.store, async (deps) => {
      if (failing(load(this.store), 'daily')) return FAILED;
      const reply = await handleDailyToday(deps);
      if (reply.status === 404) return ok(null);
      return reply.status === 200 && !('error' in reply.body) ? ok(reply.body) : FAILED;
    });
  }

  /**
   * The server's handleTickets for today's daily. While ticketsHeld is set nothing is minted: the mint
   * happens when it is cleared, by the clock then (unlike tickets, which mints at once and holds the
   * answer), so a test can move the clock past midnight before the day is read.
   */
  async dailyTickets(count: number): Promise<Res<Ticket[]>> {
    while (load(this.store).ticketsHeld === true) await new Promise((r) => setTimeout(r, HELD_POLL_MS));
    return served(this.store, async (deps, session) => {
      const reply = await handleTickets(deps, session, { daily: true, count });
      return reply.status === 200 && 'tickets' in reply.body ? ok(reply.body.tickets) : FAILED;
    });
  }

  async dailyBoard(day: number, page: number): Promise<Res<{ rows: BoardRow[]; total: number }>> {
    while (stalledOn(this.store, 'dailyBoard')) await new Promise((r) => setTimeout(r, HELD_POLL_MS));
    return result(this.store, (s, now) => {
      counted1(s, 'dailyBoard');
      if (failing(s, 'dailyBoard') || !dailyDayOk(day) || !Number.isInteger(page) || page < 1) return FAILED;
      const all = dailyRanked(s, day);
      const players = shown(s);
      return ok({ rows: all.slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE).map((r) => dailyRowOf(s, players, r, now)), total: all.length });
    });
  }

  async dailyMe(day: number, userId: string): Promise<Res<DailyMe>> {
    while (stalledOn(this.store, 'dailyMe')) await new Promise((r) => setTimeout(r, HELD_POLL_MS));
    return result(this.store, (s, now) => {
      counted1(s, 'dailyMe');
      if (failing(s, 'dailyMe') || !dailyDayOk(day)) return FAILED;
      const all = dailyRanked(s, day);
      const own = all.find((r) => r.userId === userId);
      // The streak is the caller's alone (daily_me): another player's, or anyone's signed out, reads as none.
      const streak = s.session === userId ? dailyStreakFor(s, userId) : streakOf([]);
      return ok({ own: own ? { row: dailyRowOf(s, shown(s), own, now), total: all.length } : null, streak });
    });
  }

  async dailyDays(from: number, to: number, userId: string): Promise<Res<DailyDay[]>> {
    while (stalledOn(this.store, 'dailyDays')) await new Promise((r) => setTimeout(r, HELD_POLL_MS));
    return result(this.store, (s) => {
      counted1(s, 'dailyDays');
      if (failing(s, 'dailyDays') || !dailyDayOk(from) || !dailyDayOk(to)) return FAILED;
      return ok(dailyDaysFor(s, userId, from, to));
    });
  }

  run(userId: string, runId: string): Promise<Res<PublicRun | null>> {
    return result(this.store, (s) => {
      const r = counted(s).find((x) => x.userId === userId && x.summary.id === runId);
      if (!r) return ok(null);
      const p = shown(s).get(userId)!;
      // The setup only when the player shows it, as public_run.
      const summary = p.showSetup ? r.summary : { ...r.summary, ...HIDDEN_SETUP };
      return ok({ userId, handle: p.handle, avatarUrl: publicAvatarShown(s, p.avatarUrl), country: p.country, summary, logPath: r.logPath });
    });
  }

  log(path: string): Promise<Res<Uint8Array | null>> {
    return result(this.store, (s) => {
      const open = counted(s).some((r) => r.logPath === path);
      return ok(open && Object.hasOwn(s.logs, path) ? bytesOf(s.logs[path]) : null);
    });
  }

  pushRuns(runs: readonly RunSummary[]): Promise<Res<null, 'quota' | 'capacity' | 'invalid'>> {
    return own(this.store, (s, uid, now) => {
      // The insert policy wants a profile (a row-level security refusal: failed).
      const profile = s.profiles.find((p) => p.id === uid);
      if (!profile) return FAILED;
      const summaries = runs.map(parseRunSummary);
      // The database's checks refuse the whole insert.
      if (summaries.some((x) => x === null || !runFits(x))) return fail('invalid');
      const mine = s.runs.filter((r) => r.userId === uid);
      const have = new Set(mine.map((r) => r.summary.id));
      const updatedAt = iso(now);
      const added: FakeRun[] = [];
      for (const summary of summaries as RunSummary[]) {
        if (have.has(summary.id)) continue;
        have.add(summary.id);
        added.push({ userId: uid, summary, verified: false, held: false, hidden: false, logPath: null, updatedAt });
      }
      // One insert in the database, checked once it has written rows: a full database, or over the quota, and none of it lands.
      if (added.length && s.capacityFull === true) return fail('capacity');
      if (added.length && !withinQuota([...mine, ...added], (r) => jsonbBytes(r.summary), allowanceOf(profile, now).runs, allowanceOf(profile, now).runBytes)) return fail('quota');
      s.runs.push(...added);
      return ok(null);
    });
  }

  pullRuns(cursor: string | null): Promise<Res<Page<RunRow>>> {
    return own(this.store, (s, uid) =>
      pageOf(s.runs.filter((r) => r.userId === uid), runKey, cursor, splitCursor, s.pageCap, runRowOf),
    );
  }

  pushDocs(docs: readonly Doc[]): Promise<Res<null, 'quota' | 'capacity' | 'invalid'>> {
    return own(this.store, (s, uid, now) => {
      const profile = s.profiles.find((p) => p.id === uid);
      if (!profile) return FAILED;
      // One upsert in the database: any bad row, or a key twice, refuses the whole call.
      if (!docs.every(docOk)) return fail('invalid');
      if (new Set(docs.map((d) => `${d.kind}:${d.id}`)).size !== docs.length) return fail('invalid');
      const updatedAt = iso(now);
      const next = [...s.docs];
      let wrote = false;
      for (const d of docs) {
        const row: StoredDoc = { ...docOf(d), data: d.deleted ? null : d.data, changedAt: iso(Date.parse(d.changedAt)), userId: uid, updatedAt };
        const i = next.findIndex((x) => x.userId === uid && x.kind === d.kind && x.id === d.id);
        if (i < 0) next.push(row);
        else if (Date.parse(row.changedAt) > Date.parse(next[i].changedAt)) next[i] = row;
        else continue;
        wrote = true;
      }
      const mine = next.filter((d) => d.userId === uid);
      if (wrote && s.capacityFull === true) return fail('capacity');
      if (wrote && !withinQuota(mine, (d) => jsonbBytes(d.data), allowanceOf(profile, now).docs, allowanceOf(profile, now).docBytes)) return fail('quota');
      s.docs = next;
      return ok(null);
    });
  }

  deleteDocs(keys: readonly Pick<Doc, 'kind' | 'id'>[]): Promise<Res<null>> {
    return own(this.store, (s, uid) => {
      const gone = new Set(keys.map((k) => `${k.kind}:${k.id}`));
      s.docs = s.docs.filter((d) => d.userId !== uid || !gone.has(`${d.kind}:${d.id}`));
      return ok(null);
    });
  }

  pullDocs(cursor: string | null): Promise<Res<Page<Doc>>> {
    return own(this.store, (s, uid) =>
      pageOf(s.docs.filter((d) => d.userId === uid), docKey, cursor, docCursorKey, s.pageCap, docOf),
    );
  }

  async tickets(board: Board, count: number): Promise<Res<Ticket[]>> {
    // Minted at once; the answer is held outside the lock, so other calls (and tabs) go meanwhile.
    const minted = await served(this.store, async (deps, session) => {
      const reply = await handleTickets(deps, session, { drill: board.drill, durationMs: board.durationMs, count });
      return reply.status === 200 && 'tickets' in reply.body ? ok(reply.body.tickets) : FAILED;
    });
    while (load(this.store).ticketsHeld === true) await new Promise((r) => setTimeout(r, HELD_POLL_MS));
    return minted;
  }

  /** The server's handleSubmit, its meta through JSON as the route reads it. */
  submit(summary: RunSummary, ticket: Ticket, logGz: Uint8Array): Promise<Res<SubmitResult, SubmitError>> {
    return served(this.store, async (deps, session) => {
      const meta: unknown = JSON.parse(JSON.stringify({ summary, ticket }));
      const reply = await handleSubmit(deps, session, meta, logGz, globalThis.navigator?.userAgent);
      return submitResOf(reply.status, reply.body);
    });
  }

  exportAll(): Promise<Res<AccountExport>> {
    return own(this.store, (s, uid) => {
      const p = s.profiles.find((x) => x.id === uid);
      return ok({
        profile: p ? ownOf(s, p) : null,
        runs: s.runs.filter((r) => r.userId === uid).sort((a, b) => cmp(runKey(a), runKey(b))).map(runRowOf),
        docs: s.docs.filter((d) => d.userId === uid).sort((a, b) => cmp(docKey(a), docKey(b))).map(docOf),
        submissions: s.submissions
          .filter((x) => x.userId === uid)
          .map((x) => ({ ticketId: x.ticketId, runId: x.runId, at: iso(x.at), outcome: x.outcome, detail: x.detail })),
      });
    });
  }

  /** The client's check, then the server's handleAvatar, as POST /api/avatar; the answer is the stored file as a data: URL. */
  async uploadAvatar(file: Blob): Promise<Res<{ url: string }, 'invalid' | 'too_large' | 'too_fast'>> {
    let checked: Awaited<ReturnType<typeof checkAvatar>>;
    try {
      checked = await checkAvatar(file, this.encodeAvatarFile);
    } catch {
      return FAILED;
    }
    if (typeof checked === 'string') return fail(checked);
    const { bytes } = checked;
    return served(this.store, async (deps, session) => {
      const reply = await handleAvatar(deps, session, bytes);
      const res = avatarResOf(reply.status, reply.body, (b) => (typeof b === 'object' && b !== null && typeof (b as { url?: unknown }).url === 'string' ? (b as { url: string }).url : null));
      if (!res.ok) return res;
      const url = avatarShown(load(this.store), res.data);
      return url === null ? FAILED : ok({ url });
    });
  }

  /** The server's handleAvatarDelete, as DELETE /api/avatar. */
  removeAvatar(): Promise<Res<null, 'too_fast'>> {
    return served(this.store, async (deps, session) => {
      const reply = await handleAvatarDelete(deps, session);
      if (reply.status === 429) return fail('too_fast');
      return reply.status === 200 ? ok(null) : FAILED;
    });
  }

  /** The client's check, then the server's handleBanner, as POST /api/banner; the answer is the stored file as a data: URL. */
  async uploadBanner(file: Blob): Promise<Res<{ url: string }, BannerError>> {
    let checked: Awaited<ReturnType<typeof checkBanner>>;
    try {
      checked = await checkBanner(file, this.encodeBannerFile);
    } catch {
      return FAILED;
    }
    if (typeof checked === 'string') return fail(checked);
    const { bytes } = checked;
    return served(this.store, async (deps, session) => {
      const reply = await handleBanner(deps, session, bytes);
      const res = bannerResOf(reply.status, reply.body);
      if (!res.ok) return res;
      const after = load(this.store);
      const own = after.profiles.find((p) => p.id === session);
      const url = own === undefined ? null : bannerFileUrl(after, own);
      return url === null ? FAILED : ok({ url });
    });
  }

  /** The server's handleBannerDelete, as DELETE /api/banner. */
  removeBanner(): Promise<Res<null, 'too_fast'>> {
    return served(this.store, async (deps, session) => {
      const reply = await handleBannerDelete(deps, session);
      if (reply.status === 429) return fail('too_fast');
      return reply.status === 200 ? ok(null) : FAILED;
    });
  }

  /** The server's handleRoomCreate, as POST /api/rooms. */
  roomCreate(settings: RoomSettingsInput): Promise<RoomCreateRes> {
    return served(this.store, async (deps, session) => {
      const reply = await handleRoomCreate(deps, session, JSON.parse(JSON.stringify({ settings })));
      return roomCreateResOf(reply.status, reply.body) as Res<{ code: string }, 'busy' | 'too_fast' | 'one_drill' | 'banned' | 'have_room'>;
    }) as Promise<RoomCreateRes>;
  }

  /** The server's handleRoomJoin, as POST /api/rooms/<code>/join. */
  roomJoin(code: string): Promise<Res<{ id: string }, RoomJoinError>> {
    return served(this.store, async (deps, session) => {
      const reply = await handleRoomJoin(deps, session, code);
      return roomResOf(reply.status, reply.body, ROOM_JOIN_ERRORS, (b) => {
        const id = (b as { id?: unknown }).id;
        return typeof id === 'string' ? { id } : undefined;
      });
    });
  }

  /** The server's handleRoomSettings, as POST /api/rooms/<code>/settings. */
  roomSettings(code: string, settings: RoomSettingsInput): Promise<Res<null, RoomSettingsError>> {
    return served(this.store, async (deps, session) => {
      const reply = await handleRoomSettings(deps, session, code, JSON.parse(JSON.stringify({ settings })));
      return roomResOf(reply.status, reply.body, ROOM_SETTINGS_ERRORS, () => null);
    });
  }

  /** The server's handleRoomStart, as POST /api/rooms/<code>/start `{ force }`. */
  roomStart(code: string, force: boolean): Promise<Res<{ round: number; goAt: number }, RoomStartError>> {
    return served(this.store, async (deps, session) => {
      const reply = await handleRoomStart(deps, session, code, { force });
      return roomResOf(reply.status, reply.body, ROOM_START_ERRORS, (b) => {
        const { round, goAt } = b as { round?: unknown; goAt?: unknown };
        return typeof round === 'number' && typeof goAt === 'number' ? { round, goAt } : undefined;
      });
    });
  }

  /**
   * The server's handleRoomSubmit, as POST /api/rooms/<code>/submit (meta through JSON, an empty log
   * for a forfeit). While roomSubmitsHeld is set the submission waits, and is judged by the clock once
   * it is cleared. A player named in roomForge has this run's score raised by 100 (once) before it goes.
   * `keepalive` changes nothing here.
   */
  async roomSubmit(code: string, round: number, run: RoomRun, opts?: { keepalive?: boolean }): Promise<Res<{ status: RoomStatus }, RoomSubmitError>> {
    void opts; // the fake's call cannot be cut off by the page going: a keepalive forfeit is a forfeit
    while (load(this.store).roomSubmitsHeld === true) await new Promise((r) => setTimeout(r, HELD_POLL_MS));
    // The core replays outside the lock (servedEach): its reads and its write lock alone.
    return servedEach(this.store, async (deps, session) => {
      let summary = run === 'forfeit' ? undefined : run.summary;
      const forged = summary !== undefined && session !== null && (load(this.store).roomForge ?? []).includes(session);
      if (forged) summary = { ...summary!, score: summary!.score + 100 };
      const meta: unknown = JSON.parse(JSON.stringify(run === 'forfeit' ? { round, forfeit: true } : { round, summary }));
      const reply = await handleRoomSubmit(deps, session, code, meta, run === 'forfeit' ? new Uint8Array(0) : run.logGz);
      const res = roomSubmitResOf(reply.status, reply.body);
      // The forge is used up only by a submission that was judged (or answered its stored result).
      if (forged && res.ok) {
        await locked(() => {
          const s = load(this.store);
          save(this.store, { ...s, roomForge: (s.roomForge ?? []).filter((u) => u !== session) });
        });
      }
      return res;
    });
  }

  /** room_state (fakeRoomState) as the signed-in player. */
  roomState(code: string): Promise<RoomStateRes> {
    return nudged((nudge) =>
      own(this.store, (s, uid, now): RoomStateRes => {
        if (failing(s, 'roomState')) return FAILED;
        const r = fakeRoomState(s, uid, code, now, nudge);
        return 'error' in r ? fail(r.error) : ok(r);
      }),
    );
  }

  /** room_peek (fakeRoomPeek): signed in only, under its limit. */
  roomPeek(code: string): Promise<Res<RoomPeek | null, 'too_fast'>> {
    return own(this.store, (s, uid, now): Res<RoomPeek | null, 'too_fast'> => {
      if (failing(s, 'roomPeek')) return FAILED;
      const r = fakeRoomPeek(s, uid, code, now);
      return r !== null && 'error' in r ? fail(r.error) : ok(r);
    });
  }

  /** rooms_public (fakeRoomsPublic). Public. */
  roomsPublic(): Promise<Res<RoomPeek[]>> {
    return result(this.store, (s, now) => (failing(s, 'roomsPublic') ? FAILED : ok(fakeRoomsPublic(s, now, ROOMS_PUBLIC_MAX))));
  }

  /** A member call (fakeRoomAct). */
  roomAct(code: string, action: RoomAction): Promise<Res<null, RoomActError>> {
    return nudged((nudge) =>
      own(this.store, (s, uid, now): Res<null, RoomActError> => {
        const r = fakeRoomAct(s, uid, code, action, now, nudge);
        return r === 'ok' ? ok(null) : fail(r);
      }),
    );
  }

  /** room_attack (fakeRoomAttack) as the signed-in player; a write answers its 'attack' ping on the room's topic (fakeAttackPing). */
  async roomAttack(roomId: string, round: number, a: AttackSend): Promise<Res<null, RoomAttackError>> {
    let from: string | null = null;
    const res = await own(this.store, (s, uid, now): Res<null, RoomAttackError> => {
      if (failing(s, 'roomAttack')) return fail('network');
      const r = fakeRoomAttack(s, uid, roomId, round, a, now);
      if (r === 'ok') from = uid;
      return r === 'ok' ? ok(null) : fail(r);
    });
    if (res.ok && from !== null) fakeAttackPing(roomId, { to: a.to, from, seq: a.seq });
    return res;
  }

  /** room_arcade (fakeRoomArcade) as the signed-in player. */
  roomArcade(roomId: string, round: number): Promise<Res<{ attacks: AttackRow[]; out: string[] }, 'not_found' | 'network'>> {
    return own(this.store, (s, uid): Res<{ attacks: AttackRow[]; out: string[] }, 'not_found' | 'network'> => {
      if (failing(s, 'roomArcade')) return fail('network');
      const r = fakeRoomArcade(s, uid, roomId, round);
      return 'error' in r ? fail(r.error) : ok(r);
    });
  }

  /** A FakeRoomBus: down while roomBusDown is set; only a current member of the room may subscribe (fakeTopicMember, asked at subscribe). */
  roomBus(): RoomBus {
    return new FakeRoomBus(
      () => load(this.store).roomBusDown === true,
      undefined,
      (uid, topic) => fakeTopicMember(load(this.store), uid, topic),
    );
  }

  /** The server's handleDelete, as POST /api/account/delete; then signs out, as the client does. */
  async deleteAccount(): Promise<Res<null>> {
    const res = await served(this.store, async (deps, session) => {
      const reply = await handleDelete(deps, session);
      return reply.status === 200 ? ok(null) : FAILED;
    });
    if (res.ok) await this.signOut();
    return res;
  }
}
