// The fake's mirror of the room functions of supabase/migrations/20261204000022_rooms.sql, name for
// name, over FakeState (rooms.test.ts restates the SQL's tests here, case for case). The migration's
// header holds the rules; in short:
// - Every member call checks the caller (a profile, not banned), finds the open room of the
//   upper-cased code and the caller's current membership, marks the caller seen, tidies, acts, bumps
//   touchedAt on 'ok' and calls `nudge` once when anything changed (room_nudge).
// - The tidy: banned or unseen-for-MEMBER_STALE_MS members are left (with a dnf for an open round's
//   slot), an away host hands host to the first-joined present member, an empty room closes.
// - Limits answer before any lookup and record nothing past them.
// - A call asking for what is already so writes no value and nudges nothing (answered as room_seen).
// - Member writes count in the member's window (actsAt, actsN): past ROOM_ACTS_MAX per
//   ROOM_ACTS_WINDOW_MS 'busy', before the caller is marked seen. Reads and leave are not counted.
// - A host starts ROOM_STARTS_HOUR_MAX rounds an hour; room_round's replay claim holds a slot for
//   ROOM_REPLAY_CLAIM_MS, ROOM_REPLAYS_SLOT_MAX a slot and ROOM_REPLAYS_HOUR_MAX an hour.
// - A round closes when every roster player with an account has a result, or at the first read or
//   submit after its deadline; places are placeRound's; the phase is phaseOf's.
// - Ties order by user id with `<`, which is the uuid byte order the database sorts by.
// Each function mutates `s` in place; `now` is the fake's clock. The fake's writes are serialised (one
// writer at a time), so the database's row and advisory locks need no mirror. The database's
// cascades (a deleted user's memberships, results and limits go; a deleted host is null) are applied
// when the user is deleted (fakeRoomsUserDeleted, from the server store's deleteUser).

import {
  ARCADE_RECEIVED_PER_SEC,
  ARCADE_SENDS_MAX,
  ARCADE_SENDS_PER_SEC,
  ARCADE_SENT_MS_MAX,
  ARCADE_SENT_SKEW_MS,
  ARCADE_SEQ_MAX,
  HOST_AWAY_MS,
  MEMBER_STALE_MS,
  PRESENT_MS,
  ROOMS_MADE_HOUR_MAX,
  ROOMS_OPEN_MAX,
  ROOM_IDLE_MS,
  ROOM_JOINS_HOUR_MAX,
  ROOM_KEEP_MS,
  ROOM_MAX,
  ROOM_ACTS_MAX,
  ROOM_ACTS_WINDOW_MS,
  ROOM_PEEKS_HOUR_MAX,
  ROOM_REPLAYS_HOUR_MAX,
  ROOM_REPLAYS_SLOT_MAX,
  ROOM_REPLAY_CLAIM_MS,
  ROOM_STARTS_HOUR_MAX,
  ROUND_GRACE_MS,
  ROUND_LEAD_MS,
  START_ANYWAY_MS,
} from '../../rooms/constants';
import { placeRound, standingsOf } from '../../rooms/score';
import type { StoredRoomSettings } from '../../rooms/settings';
import { phaseOf, type RoomAction, type RoomActError, type RoomMember, type RoomPeek, type RoomPhase, type RoomRead, type RoomResult, type RoomState } from '../../rooms/state';
import type { RoomResultRow, RoomResultStored, RoomRoundRow } from '../../server/store';
import { ATTACK_KINDS, type AttackKind, type Level } from '../../sim';
import type { AttackRow, AttackSend, RoomAttackError } from '../backend';
import { publicAvatarShown, supporterActive, type FakeRoom, type FakeRoomMember, type FakeRound, type FakeState } from './state';

type Nudge = (roomId: string) => void;

const HOUR_MS = 3_600_000;
const TOPIC = /^room:[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$/;

const byId = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);
const byJoined = (a: FakeRoomMember, b: FakeRoomMember): number => a.joinedAt - b.joinedAt || byId(a.userId, b.userId);
const current = (m: FakeRoomMember): boolean => !m.kicked && m.leftAt === null;
const rooms = (s: FakeState): FakeRoom[] => (s.rooms ??= []);
const limitsOf = (s: FakeState) => (s.roomLimits ??= []);
const hasUser = (s: FakeState, id: string): boolean => s.users.some((u) => u.id === id);
/** A profile that is not banned (the member calls' caller check). */
const allowed = (s: FakeState, id: string): boolean => s.profiles.some((p) => p.id === id && !p.banned);
const openRoom = (s: FakeState, code: string): FakeRoom | undefined => rooms(s).find((r) => r.closedAt === null && r.code === code.toUpperCase());
/** Equal as JSON values, key order aside (jsonb's `=`). */
function sameJson(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (typeof a !== 'object' || typeof b !== 'object' || a === null || b === null || Array.isArray(a) !== Array.isArray(b)) return false;
  const ka = Object.keys(a).filter((k) => (a as Record<string, unknown>)[k] !== undefined);
  const kb = Object.keys(b).filter((k) => (b as Record<string, unknown>)[k] !== undefined);
  return ka.length === kb.length && ka.every((k) => sameJson((a as Record<string, unknown>)[k], (b as Record<string, unknown>)[k]));
}
const latest = (rounds: readonly FakeRound[]): FakeRound | undefined => rounds.reduce<FakeRound | undefined>((a, r) => (a === undefined || r.round > a.round ? r : a), undefined);
const recent = (s: FakeState, userId: string, kind: 'create' | 'join' | 'peek' | 'start' | 'replay', now: number): number =>
  limitsOf(s).filter((l) => l.userId === userId && l.kind === kind && l.at > now - HOUR_MS).length;

/**
 * The database's cascades on deleting user `userId` (the server store's deleteUser runs it as it
 * removes the user): their memberships, results and limits are gone, and a room they hosted has no host.
 */
export function fakeRoomsUserDeleted(s: FakeState, userId: string): void {
  for (const r of s.rooms ?? []) {
    r.members = r.members.filter((m) => m.userId !== userId);
    r.results = r.results.filter((x) => x.userId !== userId);
    if (r.attacks) r.attacks = r.attacks.filter((a) => a.from !== userId && a.to !== userId);
    if (r.host === userId) r.host = null;
  }
  if (s.roomLimits) s.roomLimits = s.roomLimits.filter((l) => l.userId !== userId);
}

/** room_phase: phaseOf over the current match's rounds, first to 3 counting current members' wins only. */
export function fakeRoomPhase(room: FakeRoom): RoomPhase {
  const rounds = room.rounds.filter((r) => r.match === room.match).sort((a, b) => a.round - b.round);
  const closed = new Set(rounds.filter((r) => r.closedAt !== null).map((r) => r.round));
  const placed = room.results
    .filter((x) => closed.has(x.round) && x.place !== null && x.points !== null)
    .map((x) => ({ userId: x.userId, status: x.status, score: x.score, place: x.place as number, points: x.points as number }));
  const members = room.members.filter(current).map((m) => m.userId);
  return phaseOf(room.settings.match === 'ft3' ? 'ft3' : 'one', rounds.map((r) => ({ closed: r.closedAt !== null })), standingsOf(placed, members));
}

/** room_settle: closes round `n` when open and complete or overdue (dnf for the missing, places, points, closedAt, touchedAt). True when it closed it. */
function settle(s: FakeState, room: FakeRoom, n: number, now: number): boolean {
  const rr = room.rounds.find((r) => r.round === n);
  if (rr === undefined || rr.closedAt !== null) return false;
  const has = (u: string) => room.results.some((x) => x.round === n && x.userId === u);
  const owed = rr.roster.filter((u) => hasUser(s, u));
  if (now <= rr.deadline && owed.some((u) => !has(u))) return false;
  for (const u of owed) {
    if (!has(u)) room.results.push({ round: n, userId: u, status: 'dnf', reason: 'no_result', score: 0, hits: 0, shots: 0, accuracy: 0, place: null, points: null, at: now });
  }
  const rows = room.results.filter((x) => x.round === n);
  const placed = new Map(placeRound(rows, rr.roster.length).map((p) => [p.userId, p]));
  for (const x of rows) {
    const p = placed.get(x.userId)!;
    x.place = p.place;
    x.points = p.points;
  }
  rr.closedAt = now;
  room.touchedAt = now;
  return true;
}

/** room_close_round: settles round `n` and nudges when it closed. Idempotent. (Internal in the database; the fake's tests call it.) */
export function fakeCloseRound(s: FakeState, roomId: string, n: number, now: number, nudge: Nudge): void {
  const room = rooms(s).find((r) => r.id === roomId);
  if (room && settle(s, room, n, now)) nudge(room.id);
}

/** room_forfeit: a dnf (`reason`) for the player's slot on the open round they are rostered on, then a settle. True when it wrote or closed anything. */
function forfeit(s: FakeState, room: FakeRoom, userId: string, reason: string, now: number): boolean {
  const rr = latest(room.rounds.filter((r) => r.closedAt === null && r.roster.includes(userId)));
  if (rr === undefined) return false;
  let wrote = false;
  if (!room.results.some((x) => x.round === rr.round && x.userId === userId)) {
    room.results.push({ round: rr.round, userId, status: 'dnf', reason, score: 0, hits: 0, shots: 0, accuracy: 0, place: null, points: null, at: now });
    wrote = true;
  }
  return settle(s, room, rr.round, now) || wrote;
}

/** room_sweep: the tidy without its nudge. True when it changed something. */
function sweep(s: FakeState, room: FakeRoom, now: number): boolean {
  const gone = room.members.filter((m) => current(m) && (m.seenAt < now - MEMBER_STALE_MS || !allowed(s, m.userId)));
  for (const m of gone) {
    m.leftAt = now;
    m.readyAt = null;
  }
  let changed = gone.length > 0;
  for (const m of gone) forfeit(s, room, m.userId, 'removed', now);

  const present = (m: FakeRoomMember) => current(m) && m.seenAt >= now - HOST_AWAY_MS;
  const cur = room.host;
  if (cur === null || !room.members.some((m) => m.userId === cur && present(m))) {
    const heir = room.members.filter(present).sort(byJoined)[0]?.userId;
    if (heir !== undefined && heir !== cur) {
      room.host = heir;
      changed = true;
    }
  }

  if (!room.members.some(current) && room.closedAt === null) {
    room.closedAt = now;
    changed = true;
  }
  return changed;
}

type Entered = { room: FakeRoom; host: string | null; tidied: boolean } | { error: 'banned' | 'not_found' | 'not_member' | 'busy' };

/**
 * room_enter_as: checks the caller, finds the open room, requires current membership ('not_found' for a
 * stranger, 'not_member' for a former member), counts a member write (`act`: 'busy' past ROOM_ACTS_MAX
 * in ROOM_ACTS_WINDOW_MS, nothing written), marks the caller seen and sweeps.
 */
function enterAs(s: FakeState, userId: string, code: string, now: number, act = false): Entered {
  if (!allowed(s, userId)) return { error: 'banned' };
  const room = openRoom(s, code);
  if (room === undefined) return { error: 'not_found' };
  const me = room.members.find((m) => m.userId === userId && current(m));
  // A former member (left or kicked) knows the code; a stranger gets not_found, as for no room.
  if (me === undefined) return { error: room.members.some((m) => m.userId === userId) ? 'not_member' : 'not_found' };
  if (act) {
    const fresh = me.actsAt == null || me.actsAt <= now - ROOM_ACTS_WINDOW_MS;
    if (!fresh && (me.actsN ?? 0) >= ROOM_ACTS_MAX) return { error: 'busy' };
    me.actsN = fresh ? 1 : (me.actsN ?? 0) + 1;
    if (fresh) me.actsAt = now;
  }
  me.seenAt = now;
  const tidied = sweep(s, room, now);
  return { room, host: room.host, tidied };
}

/** room_after: an 'ok' bumps touchedAt; a change nudges once. */
function after<T extends string>(room: FakeRoom, changed: boolean, result: T, now: number, nudge: Nudge): T {
  if (result === 'ok') room.touchedAt = now;
  if (changed) nudge(room.id);
  return result;
}

/** room_peek_of: an open room's public facts. */
function peekOf(room: FakeRoom): RoomPeek {
  return {
    code: room.code,
    settings: room.settings,
    players: room.members.filter(current).length,
    phase: fakeRoomPhase(room),
    public: room.public,
    locked: room.locked,
  };
}

/**
 * room_create: closes abandoned open rooms first (no current member seen within MEMBER_STALE_MS and no
 * round before its deadline), then answers 'too_fast', 'have_room' (with that room's code), 'busy' or
 * 'taken' in that order, else makes the room with the player as host and first member. No nudge.
 */
export function fakeRoomCreate(
  s: FakeState,
  userId: string,
  code: string,
  settings: StoredRoomSettings,
  now: number,
  // room_create sends no nudge (no one else is in the new room); kept for one signature across the calls
  // eslint-disable-next-line @typescript-eslint/no-unused-vars
  _nudge: Nudge,
): { id: string } | { error: 'taken' | 'busy' | 'too_fast' } | { error: 'have_room'; code: string } {
  const c = code.toUpperCase();
  for (const r of rooms(s)) {
    if (r.closedAt !== null) continue;
    const seen = r.members.some((m) => current(m) && m.seenAt >= now - MEMBER_STALE_MS);
    const running = r.rounds.some((x) => x.closedAt === null && x.deadline >= now);
    if (!seen && !running) r.closedAt = now;
  }
  if (recent(s, userId, 'create', now) >= ROOMS_MADE_HOUR_MAX) return { error: 'too_fast' };
  const mine = rooms(s)
    .filter((r) => r.closedAt === null && r.members.some((m) => m.userId === userId && current(m)))
    .sort((a, b) => b.createdAt - a.createdAt)[0];
  if (mine !== undefined) return { error: 'have_room', code: mine.code };
  if (rooms(s).filter((r) => r.closedAt === null).length >= ROOMS_OPEN_MAX) return { error: 'busy' };
  if (openRoom(s, c) !== undefined) return { error: 'taken' };
  const id = crypto.randomUUID();
  rooms(s).push({
    id,
    code: c,
    host: userId,
    public: false,
    locked: false,
    settings,
    match: 1,
    createdAt: now,
    touchedAt: now,
    closedAt: null,
    members: [{ userId, joinedAt: now, seenAt: now, readyAt: null, watching: false, kicked: false, leftAt: null }],
    rounds: [],
    results: [],
  });
  limitsOf(s).push({ userId, kind: 'create', at: now });
  return { id };
}

/**
 * room_join: 'too_fast' first (nothing recorded past it), then the attempt is recorded; 'not_found',
 * 'kicked', a current member's rejoin (seen refreshed), the tidy, 'locked' (a non-kicked member who
 * left under MEMBER_STALE_MS ago comes back), 'full'; else the player is current again and it nudges.
 */
export function fakeRoomJoin(s: FakeState, userId: string, code: string, now: number, nudge: Nudge): { id: string } | { error: 'not_found' | 'full' | 'kicked' | 'locked' | 'too_fast' } {
  if (recent(s, userId, 'join', now) >= ROOM_JOINS_HOUR_MAX) return { error: 'too_fast' };
  limitsOf(s).push({ userId, kind: 'join', at: now });
  const room = openRoom(s, code);
  if (room === undefined) return { error: 'not_found' };
  const mem = room.members.find((m) => m.userId === userId);
  if (mem?.kicked) return { error: 'kicked' };
  if (mem !== undefined && mem.leftAt === null) {
    mem.seenAt = now;
    if (sweep(s, room, now)) nudge(room.id);
    return { id: room.id };
  }
  const tidied = sweep(s, room, now);
  const refuse = (error: 'not_found' | 'locked' | 'full') => {
    if (tidied) nudge(room.id);
    return { error };
  };
  if (room.closedAt !== null) return refuse('not_found');
  if (room.locked && !(mem !== undefined && mem.leftAt !== null && mem.leftAt > now - MEMBER_STALE_MS)) return refuse('locked');
  if (room.members.filter(current).length >= ROOM_MAX) return refuse('full');
  if (mem !== undefined) Object.assign(mem, { joinedAt: now, seenAt: now, readyAt: null, watching: false, leftAt: null });
  else room.members.push({ userId, joinedAt: now, seenAt: now, readyAt: null, watching: false, kicked: false, leftAt: null });
  room.touchedAt = now;
  nudge(room.id);
  return { id: room.id };
}

/** room_settings: a non-member gets 'not_found' (as for no room), a member who is not the host 'not_host'; lobby only ('busy'); clears every ready. */
export function fakeRoomSettings(
  s: FakeState,
  userId: string,
  code: string,
  settings: StoredRoomSettings,
  now: number,
  nudge: Nudge,
): 'ok' | 'not_found' | 'not_host' | 'busy' | 'banned' {
  // a member write: counted in the write window, as room_settings
  const e = enterAs(s, userId, code, now, true);
  if ('error' in e) return e.error === 'not_member' ? 'not_found' : (e.error as 'not_found' | 'banned' | 'busy');
  if (e.host !== userId) return after(e.room, e.tidied, 'not_host', now, nudge);
  if (fakeRoomPhase(e.room) !== 'lobby') return after(e.room, e.tidied, 'busy', now, nudge);
  if (sameJson(e.room.settings, settings)) return after(e.room, e.tidied, 'ok', now, nudge);
  e.room.settings = settings;
  for (const m of e.room.members) m.readyAt = null;
  return after(e.room, true, 'ok', now, nudge);
}

/**
 * room_start: 'banned', 'not_found' (also for a non-member), 'not_host' (a member), 'too_fast' (ROOM_STARTS_HOUR_MAX an hour), 'busy' (an overdue open round
 * is closed first), 'over', then the roster rule: present non-watching current members in joined
 * order; in the lobby every one ready ('need_2', 'not_ready'), or with `force` the ready ones, 2 or
 * more with the second-earliest ready START_ANYWAY_MS old; between rounds 'need_2' only.
 */
export function fakeRoomStart(
  s: FakeState,
  userId: string,
  code: string,
  seed: number,
  force: boolean,
  now: number,
  nudge: Nudge,
): { round: number; goAt: number } | { error: 'not_found' | 'not_host' | 'busy' | 'not_ready' | 'need_2' | 'over' | 'banned' | 'too_fast' } {
  const e = enterAs(s, userId, code, now);
  if ('error' in e) return { error: e.error === 'not_member' ? 'not_found' : (e.error as 'not_found' | 'banned') };
  const room = e.room;
  let changed = e.tidied;
  const refuse = (error: 'not_host' | 'busy' | 'not_ready' | 'need_2' | 'over' | 'too_fast') => {
    after(room, changed, error, now, nudge);
    return { error };
  };
  if (e.host !== userId) return refuse('not_host');
  if (recent(s, userId, 'start', now) >= ROOM_STARTS_HOUR_MAX) return refuse('too_fast');
  let open = room.rounds.find((r) => r.closedAt === null);
  if (open !== undefined && settle(s, room, open.round, now)) {
    changed = true;
    open = undefined;
  }
  if (open !== undefined) return refuse('busy');
  const ph = fakeRoomPhase(room);
  if (ph === 'over') return refuse('over');

  const present = room.members.filter((m) => current(m) && !m.watching && m.seenAt >= now - PRESENT_MS).sort(byJoined);
  let roster: FakeRoomMember[];
  if (ph === 'lobby' && force) {
    roster = present.filter((m) => m.readyAt !== null);
    const second = roster.map((m) => m.readyAt as number).sort((a, b) => a - b)[1];
    if (roster.length < 2 || second > now - START_ANYWAY_MS) return refuse('not_ready');
  } else {
    roster = present;
    if (roster.length < 2) return refuse('need_2');
    if (ph === 'lobby' && roster.some((m) => m.readyAt === null)) return refuse('not_ready');
  }

  const n = room.rounds.reduce((x, r) => Math.max(x, r.round), 0) + 1;
  const goAt = now + ROUND_LEAD_MS;
  room.rounds.push({
    round: n,
    match: room.match,
    config: room.settings.config,
    seed,
    twist: room.settings.twist ?? null,
    goAt,
    deadline: goAt + room.settings.config.durationMs + ROUND_GRACE_MS,
    roster: roster.map((m) => m.userId),
    closedAt: null,
  });
  for (const m of room.members) m.readyAt = null;
  limitsOf(s).push({ userId, kind: 'start', at: now });
  after(room, true, 'ok', now, nudge);
  return { round: n, goAt };
}

/**
 * room_round: the room's latest round for a current member (marked seen), an overdue one closed first,
 * with their stored status as `mine` and the clock as `now`; else null. `claim` (the round the caller
 * will replay; null for none) asks a replay claim on the caller's slot: 'ok', 'pending' (one younger than
 * ROOM_REPLAY_CLAIM_MS holds it), 'too_fast' (ROOM_REPLAYS_SLOT_MAX for the slot or ROOM_REPLAYS_HOUR_MAX
 * an hour), or null when none was asked or the slot cannot be replayed.
 */
export function fakeRoomRound(s: FakeState, userId: string, code: string, now: number, nudge: Nudge, claim: number | null = null): RoomRoundRow | null {
  const room = openRoom(s, code);
  if (room === undefined) return null;
  const me = room.members.find((m) => m.userId === userId && current(m));
  if (me === undefined) return null;
  me.seenAt = now;
  const rr = latest(room.rounds);
  if (rr === undefined) return null;
  if (rr.closedAt === null && now > rr.deadline && settle(s, room, rr.round, now)) nudge(room.id);
  const mine = room.results.find((x) => x.round === rr.round && x.userId === userId)?.status ?? null;
  let got: RoomRoundRow['claim'] = null;
  if (claim !== null && claim === rr.round && rr.closedAt === null && mine === null && rr.roster.includes(userId)) {
    const replays = limitsOf(s).filter((l) => l.userId === userId && l.kind === 'replay');
    const slot = replays.filter((l) => l.roomId === room.id && l.round === rr.round);
    if (slot.some((l) => l.at > now - ROOM_REPLAY_CLAIM_MS)) got = 'pending';
    else if (slot.length >= ROOM_REPLAYS_SLOT_MAX || recent(s, userId, 'replay', now) >= ROOM_REPLAYS_HOUR_MAX) got = 'too_fast';
    else {
      limitsOf(s).push({ userId, kind: 'replay', at: now, roomId: room.id, round: rr.round });
      got = 'ok';
    }
  }
  return { roomId: room.id, round: rr.round, config: rr.config, seed: rr.seed, goAt: rr.goAt, deadline: rr.deadline, roster: [...rr.roster], closed: rr.closedAt !== null, mine, claim: got, now };
}

/**
 * room_submit: the player's result of the round, once ({ fresh: false } gives the stored one), into an
 * open round only; 'no_round' for no such round or a player not on its roster. Marks the player seen,
 * bumps touchedAt on a fresh write, then the lazy close (one nudge when it closes).
 */
export function fakeRoomSubmit(
  s: FakeState,
  userId: string,
  roomId: string,
  round: number,
  result: RoomResultRow,
  now: number,
  nudge: Nudge,
): { fresh: boolean; result: RoomResultStored } | { error: 'no_round' } {
  const room = rooms(s).find((r) => r.id === roomId);
  if (room === undefined) return { error: 'no_round' };
  const rr = room.rounds.find((r) => r.round === round);
  if (rr === undefined || !rr.roster.includes(userId)) return { error: 'no_round' };
  let wrote = false;
  if (rr.closedAt === null && !room.results.some((x) => x.round === round && x.userId === userId)) {
    const { status, reason, score, hits, shots, accuracy, standing } = result;
    // room_submit's: a number a double holds, else null
    const stand = typeof standing === 'number' && Number.isFinite(standing) ? standing : null;
    room.results.push({ round, userId, status, reason: reason ?? null, score: score ?? 0, hits: hits ?? 0, shots: shots ?? 0, accuracy: accuracy ?? 0, place: null, points: null, at: now, standing: stand });
    wrote = true;
  }
  const y = room.results.find((x) => x.round === round && x.userId === userId);
  if (y === undefined) return { error: 'no_round' };
  const me = room.members.find((m) => m.userId === userId && current(m));
  if (me) me.seenAt = now;
  if (wrote) room.touchedAt = now;
  if (settle(s, room, round, now)) nudge(room.id);
  return { fresh: wrote, result: { status: y.status, reason: y.reason, score: y.score, hits: y.hits, shots: y.shots, accuracy: y.accuracy } };
}

/** room_peek's work for a caller (null: the server, not limited): past ROOM_PEEKS_HOUR_MAX an hour 'too_fast' before any lookup, nothing recorded. */
function peekAs(s: FakeState, userId: string | null, code: string, now: number): RoomPeek | null | { error: 'too_fast' } {
  if (userId !== null) {
    if (recent(s, userId, 'peek', now) >= ROOM_PEEKS_HOUR_MAX) return { error: 'too_fast' };
    limitsOf(s).push({ userId, kind: 'peek', at: now });
  }
  const room = openRoom(s, code);
  return room === undefined ? null : peekOf(room);
}

/**
 * room_state as the caller: { error: 'banned' } for no profile or banned; a stranger (no membership row,
 * or no open room) gets room_peek's answer under its limit ('too_fast', none, or outside); a kicked or
 * left member is outside; a current member is marked seen, the room tidied and an overdue round closed
 * (one nudge if anything changed), and gets the room.
 */
export function fakeRoomState(s: FakeState, userId: string, code: string, now: number, nudge: Nudge): RoomRead | { error: 'too_fast' | 'banned' } {
  if (!allowed(s, userId)) return { error: 'banned' };
  const room = openRoom(s, code);
  const mem = room?.members.find((m) => m.userId === userId);
  if (room === undefined || mem === undefined) {
    const pk = peekAs(s, userId, code, now);
    if (pk === null) return { kind: 'none' };
    if ('error' in pk) return pk;
    return { kind: 'outside', kicked: false, peek: pk };
  }
  if (!current(mem)) return { kind: 'outside', kicked: mem.kicked, peek: peekOf(room) };

  const e = enterAs(s, userId, code, now);
  if ('error' in e) return { kind: 'none' }; // cannot happen: the fake's calls are serialised
  let changed = e.tidied;
  const overdue = room.rounds.find((r) => r.closedAt === null && r.deadline < now);
  if (overdue !== undefined && settle(s, room, overdue.round, now)) changed = true;
  if (changed) nudge(room.id);
  return { kind: 'in', state: stateOf(s, room, userId, now) };
}

function stateOf(s: FakeState, room: FakeRoom, me: string, now: number): RoomState {
  const profile = (id: string) => s.profiles.find((p) => p.id === id);
  const handle = (id: string) => profile(id)?.handle ?? '';
  const avatar = (id: string) => publicAvatarShown(s, profile(id)?.avatarUrl ?? null);
  // the pick while the member is a supporter (room_state's supporter_active), else none
  const nameColour = (id: string) => {
    const p = profile(id);
    return p !== undefined && supporterActive(p, now) ? (p.nameColour ?? null) : null;
  };
  const members: RoomMember[] = room.members
    .filter(current)
    .sort(byJoined)
    .map((m) => ({
      userId: m.userId,
      handle: handle(m.userId),
      avatarUrl: avatar(m.userId),
      nameColour: nameColour(m.userId),
      readyAt: m.readyAt,
      watching: m.watching,
      joinedAt: m.joinedAt,
      seenAt: m.seenAt,
    }));
  const ofMatch = room.rounds.filter((r) => r.match === room.match);
  const rr = latest(ofMatch);
  const closed = new Set(ofMatch.filter((r) => r.closedAt !== null).map((r) => r.round));
  const results: RoomResult[] = room.results
    .filter((x) => closed.has(x.round))
    .sort((a, b) => a.round - b.round || (a.place ?? 0) - (b.place ?? 0) || byId(a.userId, b.userId))
    .map((x) => ({
      round: x.round,
      userId: x.userId,
      handle: handle(x.userId),
      avatarUrl: avatar(x.userId),
      status: x.status,
      score: x.score,
      hits: x.hits,
      shots: x.shots,
      accuracy: x.accuracy,
      place: x.place ?? 0,
      points: x.points ?? 0,
    }));
  return {
    id: room.id,
    code: room.code,
    host: room.host,
    public: room.public,
    locked: room.locked,
    settings: room.settings,
    match: room.match,
    phase: fakeRoomPhase(room),
    members,
    round:
      rr === undefined
        ? null
        : {
            round: rr.round,
            match: rr.match,
            config: rr.config,
            seed: rr.roster.includes(me) ? rr.seed : null,
            twist: rr.twist,
            goAt: rr.goAt,
            deadline: rr.deadline,
            roster: [...rr.roster],
            closed: rr.closedAt !== null,
          },
    results,
    now,
  };
}

/** The member calls (room_seen, room_ready, room_watch, room_kick, room_make_host, room_public, room_lock, room_leave, room_new_match). */
export function fakeRoomAct(s: FakeState, userId: string, code: string, action: RoomAction, now: number, nudge: Nudge): 'ok' | RoomActError {
  const e = enterAs(s, userId, code, now, action.kind !== 'seen' && action.kind !== 'leave');
  if ('error' in e) return e.error;
  const { room, tidied } = e;
  const me = room.members.find((m) => m.userId === userId)!;
  const isHost = e.host === userId;
  switch (action.kind) {
    case 'seen':
      return after(room, tidied, 'ok', now, nudge);
    case 'ready':
      if ((me.readyAt !== null) === (action.on === true)) return after(room, tidied, 'ok', now, nudge);
      me.readyAt = action.on ? now : null;
      return after(room, true, 'ok', now, nudge);
    case 'watch':
      if (me.watching === (action.on === true) && !(action.on && me.readyAt !== null)) return after(room, tidied, 'ok', now, nudge);
      me.watching = action.on === true;
      if (action.on) me.readyAt = null;
      return after(room, true, 'ok', now, nudge);
    case 'kick': {
      if (!isHost) return after(room, tidied, 'not_host', now, nudge);
      if (action.userId === e.host) return after(room, tidied, 'busy', now, nudge);
      const target = room.members.find((m) => m.userId === action.userId);
      if (target === undefined) return after(room, tidied, 'not_member', now, nudge);
      if (target.kicked) return after(room, tidied, 'ok', now, nudge);
      target.kicked = true;
      target.readyAt = null;
      forfeit(s, room, action.userId, 'kicked', now);
      return after(room, true, 'ok', now, nudge);
    }
    case 'host':
      if (!isHost) return after(room, tidied, 'not_host', now, nudge);
      if (!room.members.some((m) => m.userId === action.userId && current(m))) return after(room, tidied, 'not_member', now, nudge);
      if (action.userId === room.host) return after(room, tidied, 'ok', now, nudge);
      room.host = action.userId;
      return after(room, true, 'ok', now, nudge);
    case 'public':
      if (!isHost) return after(room, tidied, 'not_host', now, nudge);
      if (room.public === (action.on === true)) return after(room, tidied, 'ok', now, nudge);
      room.public = action.on === true;
      return after(room, true, 'ok', now, nudge);
    case 'lock':
      if (!isHost) return after(room, tidied, 'not_host', now, nudge);
      if (room.locked === (action.on === true)) return after(room, tidied, 'ok', now, nudge);
      room.locked = action.on === true;
      return after(room, true, 'ok', now, nudge);
    case 'leave':
      me.leftAt = now;
      me.readyAt = null;
      forfeit(s, room, userId, 'left', now);
      sweep(s, room, now);
      return after(room, true, 'ok', now, nudge);
    case 'new_match': {
      if (!isHost) return after(room, tidied, 'not_host', now, nudge);
      // rematch in over, end match between rounds whoever is present (owner, 2026-12-09)
      const ph = fakeRoomPhase(room);
      if (ph === 'over' || ph === 'between') {
        room.match += 1;
        for (const m of room.members) m.readyAt = null;
        return after(room, true, 'ok', now, nudge);
      }
      return after(room, tidied, 'busy', now, nudge);
    }
  }
}

/** room_peek for a signed-in caller (`userId`), or for the server (null, not limited). */
export function fakeRoomPeek(s: FakeState, userId: string | null, code: string, now: number): RoomPeek | null | { error: 'too_fast' } {
  return peekAs(s, userId, code, now);
}

/**
 * rooms_public: the peeks of open, public, unlocked rooms with fewer than ROOM_MAX current members and
 * a current member seen within HOST_AWAY_MS, newest first; `limit` held to 1..50.
 */
export function fakeRoomsPublic(s: FakeState, now: number, limit: number): RoomPeek[] {
  const n = Math.max(1, Math.min(Number.isFinite(limit) ? Math.trunc(limit) : 50, 50));
  return rooms(s)
    .filter(
      (r) =>
        r.closedAt === null &&
        r.public &&
        !r.locked &&
        r.members.filter(current).length < ROOM_MAX &&
        r.members.some((m) => current(m) && m.seenAt >= now - HOST_AWAY_MS),
    )
    .sort((a, b) => b.createdAt - a.createdAt || byId(a.id, b.id))
    .slice(0, n)
    .map(peekOf);
}

/** rooms_cleanup: closes open rooms untouched for ROOM_IDLE_MS, deletes rooms closed for ROOM_KEEP_MS, prunes limits older than an hour. No nudge. */
export function fakeRoomsCleanup(s: FakeState, now: number): { closed: number; deleted: number } {
  let closed = 0;
  for (const r of rooms(s)) {
    if (r.closedAt === null && r.touchedAt < now - ROOM_IDLE_MS) {
      r.closedAt = now;
      closed++;
    }
  }
  const before = rooms(s).length;
  s.rooms = rooms(s).filter((r) => !(r.closedAt !== null && r.closedAt < now - ROOM_KEEP_MS));
  const deleted = before - s.rooms.length;
  s.roomLimits = limitsOf(s).filter((l) => l.at >= now - HOUR_MS);
  return { closed, deleted };
}

/** room_topic_member: `topic` is room:<uuid> of an open room where the player is a current member. */
export function fakeTopicMember(s: FakeState, userId: string, topic: string): boolean {
  if (!TOPIC.test(topic)) return false;
  const id = topic.slice('room:'.length).toLowerCase();
  return rooms(s).some((r) => r.id.toLowerCase() === id && r.closedAt === null && r.members.some((m) => m.userId === userId && current(m)));
}

// Arcade (20261204000025_arcade.sql) ------------------------------------------------------------------

/** The round `n` of room `roomId` when it is an arcade round (its config has an arcade object), with its room. */
function arcadeRound(s: FakeState, roomId: string, n: number): { room: FakeRoom; rr: FakeRound } | undefined {
  const room = rooms(s).find((r) => r.id === roomId);
  const rr = room?.rounds.find((r) => r.round === n);
  return room === undefined || rr === undefined || typeof rr.config.arcade !== 'object' || rr.config.arcade === null ? undefined : { room, rr };
}

const KIND = ATTACK_KINDS as readonly unknown[];
const has = (room: FakeRoom, n: number, u: string): boolean => room.results.some((x) => x.round === n && x.userId === u);

/**
 * room_attack: an attack from `userId` to `a.to` in round `round` of room `roomId`: 'ok' (a row
 * written; the caller broadcasts the ping) or the first refusal, in the SQL's order, on the fake's
 * clock `now` (for created_at, go_at and every window):
 *  0. banned: the caller's profile is banned (as every member call answers first);
 *  1. not_found: no such round, not an arcade round, the caller off the roster or with no account;
 *  2. closed: closed, or `now` before go_at or past go_at + the config's durationMs;
 *  3. done: the caller has a result;
 *  4. judging: the caller holds a replay claim younger than ROOM_REPLAY_CLAIM_MS;
 *  5. bad_target: the target off the roster, the caller, with a result, or with no account;
 *  6. bad_seq: a seq not above the caller's highest this round, or over ARCADE_SEQ_MAX (or not a whole 1+);
 *  7. bad_time: sent_ms outside 0..ARCADE_SENT_MS_MAX or more than ARCADE_SENT_SKEW_MS from the run time
 *     (now - go_at), or a kind or level not the table's;
 *  8. too_fast: ARCADE_SENDS_PER_SEC from the caller in the last second or ARCADE_SENDS_MAX this round,
 *     or ARCADE_RECEIVED_PER_SEC to the target in the last second.
 * No member write: nothing is counted, marked seen or nudged.
 */
export function fakeRoomAttack(s: FakeState, userId: string, roomId: string, round: number, a: AttackSend, now: number): Exclude<RoomAttackError, 'network'> | 'ok' {
  if (s.profiles.some((p) => p.id === userId && p.banned)) return 'banned';
  const found = arcadeRound(s, roomId, round);
  if (found === undefined || !found.rr.roster.includes(userId) || !hasUser(s, userId)) return 'not_found';
  const { room, rr } = found;
  const dur = rr.config.durationMs;
  if (rr.closedAt !== null || !Number.isInteger(dur) || now < rr.goAt || now > rr.goAt + dur) return 'closed';
  if (has(room, round, userId)) return 'done';
  if ((s.roomLimits ?? []).some((l) => l.userId === userId && l.kind === 'replay' && l.roomId === roomId && l.round === round && l.at > now - ROOM_REPLAY_CLAIM_MS)) return 'judging';
  if (typeof a.to !== 'string' || a.to === userId || !rr.roster.includes(a.to) || !hasUser(s, a.to) || has(room, round, a.to)) return 'bad_target';
  const rows = (room.attacks ?? []).filter((k) => k.round === round);
  const mine = rows.filter((k) => k.from === userId);
  if (!Number.isInteger(a.seq) || a.seq > ARCADE_SEQ_MAX || a.seq <= mine.reduce((m, k) => Math.max(m, k.seq), 0)) return 'bad_seq';
  if (
    !Number.isInteger(a.sentMs) ||
    a.sentMs < 0 ||
    a.sentMs > ARCADE_SENT_MS_MAX ||
    Math.abs(a.sentMs - (now - rr.goAt)) > ARCADE_SENT_SKEW_MS ||
    !KIND.includes(a.kind) ||
    !Number.isInteger(a.level) ||
    a.level < 1 ||
    a.level > 4
  ) {
    return 'bad_time';
  }
  const last = (k: { at: number }) => k.at > now - 1000;
  if (mine.filter(last).length >= ARCADE_SENDS_PER_SEC || mine.length >= ARCADE_SENDS_MAX || rows.filter((k) => k.to === a.to).filter(last).length >= ARCADE_RECEIVED_PER_SEC) return 'too_fast';
  (room.attacks ??= []).push({ round, from: userId, to: a.to, seq: a.seq, kind: a.kind as AttackKind, level: a.level as Level, sentMs: a.sentMs, at: now });
  return 'ok';
}

const landed = (a: { at: number; from: string; seq: number }, b: { at: number; from: string; seq: number }): number => a.at - b.at || byId(a.from, b.from) || a.seq - b.seq;

/**
 * room_arcade: the attacks aimed at `userId` in round `round` (created order, `atMs` from go_at) and
 * the roster players with a result for it (any status), in roster order; `not_found` for a round that
 * is no arcade round, or a caller off its roster.
 */
export function fakeRoomArcade(s: FakeState, userId: string, roomId: string, round: number): { attacks: AttackRow[]; out: string[] } | { error: 'not_found' } {
  const found = arcadeRound(s, roomId, round);
  if (found === undefined || !found.rr.roster.includes(userId)) return { error: 'not_found' };
  const { room, rr } = found;
  return {
    attacks: (room.attacks ?? [])
      .filter((k) => k.round === round && k.to === userId)
      .sort(landed)
      .map((k) => ({ from: k.from, seq: k.seq, kind: k.kind, level: k.level, sentMs: k.sentMs, atMs: k.at - rr.goAt })),
    out: rr.roster.filter((u) => has(room, round, u)),
  };
}

/** room_arcade_of (service role): every attack and result of the round, the results by user id; empty for no such round. */
export function fakeRoomArcadeOf(
  s: FakeState,
  roomId: string,
  round: number,
): { attacks: (AttackRow & { to: string })[]; results: { userId: string; status: RoomResultRow['status']; standing: number | null }[] } {
  const room = rooms(s).find((r) => r.id === roomId);
  const rr = room?.rounds.find((r) => r.round === round);
  if (room === undefined || rr === undefined) return { attacks: [], results: [] };
  return {
    attacks: (room.attacks ?? [])
      .filter((k) => k.round === round)
      .sort(landed)
      .map((k) => ({ from: k.from, to: k.to, seq: k.seq, kind: k.kind, level: k.level, sentMs: k.sentMs, atMs: k.at - rr.goAt })),
    results: room.results
      .filter((x) => x.round === round)
      .sort((a, b) => byId(a.userId, b.userId))
      .map((x) => ({ userId: x.userId, status: x.status, standing: x.standing ?? null })),
  };
}
