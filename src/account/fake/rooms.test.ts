// The fake's mirror of the room functions (rooms.ts), held to 20261204000022_rooms.sql by restating
// supabase/tests/rooms.test.ts's cases here, case for case, on the fake's state and clock.

import { beforeEach, describe, expect, it } from 'vitest';
import { ROOM_CODE_ALPHABET } from '../../rooms/code';
import {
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
import { ATTACK_CASES, ATTACK_ROUND_MS, ATTACK_RUN_MS, STRANGER } from '../../rooms/attackCases';
import { MATCH_CASES, PLACE_CASES, PLACE_STANDING_CASES, standingsOf, type Placed } from '../../rooms/score';
import { resolveRoomSettings, type RoomSettingsInput, type StoredRoomSettings } from '../../rooms/settings';
import { phaseOf, type RoomAction, type RoomState } from '../../rooms/state';
import { CLUSTERS_CAP_MS, type AttackKind, type Level } from '../../sim';
import type { RoomResultRow } from '../../server/store';
import { FAKE_ROOMS_CHANNEL, fakeNudge } from './nudge';
import {
  fakeCloseRound,
  fakeRoomAct,
  fakeRoomArcade,
  fakeRoomArcadeOf,
  fakeRoomAttack,
  fakeRoomCreate,
  fakeRoomJoin,
  fakeRoomPeek,
  fakeRoomPhase,
  fakeRoomRound,
  fakeRoomSettings,
  fakeRoomStart,
  fakeRoomState,
  fakeRoomSubmit,
  fakeRoomsCleanup,
  fakeRoomsPublic,
  fakeRoomsUserDeleted,
  fakeTopicMember,
} from './rooms';
import { emptyState, type FakeRoom, type FakeState } from './state';

const T0 = Date.parse('2026-12-09T12:00:00.000Z');
const HOUR = 3_600_000;

const stored = (input: RoomSettingsInput): StoredRoomSettings => {
  const s = resolveRoomSettings(input, '2026-12-09T00:00:00.000Z');
  if (s === null || s === 'one_drill') throw new Error('bad settings');
  return s;
};
const GRID = stored({ drill: 'gridshot', durationMs: 30000, twist: null, match: 'one' });
const FT3 = stored({ drill: 'gridshot', durationMs: 30000, twist: null, match: 'ft3' });

const OK = (score: number): RoomResultRow => ({ status: 'ok', reason: null, score, hits: 10, shots: 12, accuracy: 10 / 12, standing: null });
const VOID: RoomResultRow = { status: 'void', reason: 'replay', score: 0, hits: 0, shots: 0, accuracy: 0, standing: null };

const MEMBER_ACTIONS: readonly RoomAction[] = [
  { kind: 'seen' },
  { kind: 'ready', on: true },
  { kind: 'watch', on: true },
  { kind: 'kick', userId: '00000000-0000-0000-0000-000000000000' },
  { kind: 'host', userId: '00000000-0000-0000-0000-000000000000' },
  { kind: 'public', on: true },
  { kind: 'lock', on: true },
  { kind: 'leave' },
  { kind: 'new_match' },
];

let s: FakeState;
let t: number;
let nudged: string[];
let ids = 0;
let codes = 0;
const nudge = (id: string) => {
  nudged.push(id);
};

beforeEach(() => {
  s = emptyState();
  t = T0;
  nudged = [];
  codes = 0;
});

/** A fresh user id, sorting after every earlier one. */
const uid = () => `00000000-0000-4000-8000-${String(++ids).padStart(12, '0')}`;
const addUser = (id = uid()) => {
  s.users.push({ id, avatarUrl: null });
  return id;
};
/** A player with a profile. */
const player = (id = uid()): string => {
  addUser(id);
  s.profiles.push({
    id,
    handle: `p_${id.slice(-8)}`,
    avatarUrl: null,
    bio: '',
    country: null,
    socials: {},
    setup: null,
    finder: null,
    createdAt: '2026-11-01T00:00:00.000Z',
    showSetup: true,
    showFinder: true,
    handleChangedAt: null,
    banned: false,
  });
  return id;
};
const players = (n: number) => Array.from({ length: n }, () => player());
const ban = (id: string) => {
  s.profiles.find((p) => p.id === id)!.banned = true;
};
const nextCode = () => {
  const a = ROOM_CODE_ALPHABET;
  const n = codes++;
  return `${a[n % a.length]}${a[Math.floor(n / a.length) % a.length]}${a[Math.floor(n / a.length ** 2) % a.length]}A`;
};

const create = (u: string, code: string, settings: StoredRoomSettings = GRID) => fakeRoomCreate(s, u, code, settings, t, nudge);
const join = (u: string, code: string) => fakeRoomJoin(s, u, code, t, nudge);
const act = (u: string, code: string, a: RoomAction) => fakeRoomAct(s, u, code, a, t, nudge);
const peek = (code: string, u: string = player()) => fakeRoomPeek(s, u, code, t);
const listed = () => fakeRoomsPublic(s, t, 50).map((r) => r.code);
const start = (u: string, code: string, force = false, seed = 7) => fakeRoomStart(s, u, code, seed, force, t, nudge);
const settingsOf = (u: string, code: string, x: StoredRoomSettings) => fakeRoomSettings(s, u, code, x, t, nudge);
const roundOf = (u: string, code: string) => fakeRoomRound(s, u, code, t, nudge);
const submit = (u: string, roomId: string, round: number, r: RoomResultRow) => fakeRoomSubmit(s, u, roomId, round, r, t, nudge);
const state = (u: string, code: string) => fakeRoomState(s, u, code, t, nudge);
/** room_state as a current member: the state. */
const inState = (u: string, code: string): RoomState => {
  const r = state(u, code);
  if (!('kind' in r) || r.kind !== 'in') throw new Error(`not in: ${JSON.stringify(r)}`);
  return r.state;
};
const ready = (u: string, code: string, on = true) => expect(act(u, code, { kind: 'ready', on })).toBe('ok');

const roomRow = (id: string) => (s.rooms ?? []).find((r) => r.id === id);
const member = (id: string, u: string) => roomRow(id)!.members.find((m) => m.userId === u)!;
const roundRow = (id: string, n: number) => roomRow(id)!.rounds.find((r) => r.round === n)!;
const resultsOf = (id: string, n: number) =>
  roomRow(id)!
    .results.filter((r) => r.round === n)
    .sort((a, b) => (a.userId < b.userId ? -1 : 1));
const nudges = (id: string) => nudged.filter((x) => x === id).length;
const unseen = (id: string, u: string, ms: number) => {
  member(id, u).seenAt = t - ms;
};
const limits = (u: string, kind: string) => (s.roomLimits ?? []).filter((l) => l.userId === u && l.kind === kind).length;
const addLimits = (u: string, kind: 'create' | 'join' | 'peek' | 'start' | 'replay', n: number, at = t) => {
  s.roomLimits = [...(s.roomLimits ?? []), ...Array.from({ length: n }, () => ({ userId: u, kind, at }))];
};
const idOf = (r: ReturnType<typeof create>): string => {
  if (!('id' in r)) throw new Error(`no id: ${JSON.stringify(r)}`);
  return r.id;
};

/** A room made by a fresh host with `n - 1` more members joined. */
const room = (n = 1, settings: StoredRoomSettings = GRID) => {
  const code = nextCode();
  const members = players(n);
  const id = idOf(create(members[0], code, settings));
  for (const m of members.slice(1)) expect(join(m, code)).toEqual({ id });
  return { id, code, members };
};
/** A room of `n` with everyone ready and its first round started. */
const playing = (n: number, settings: StoredRoomSettings = GRID) => {
  const r = room(n, settings);
  for (const m of r.members) ready(m, r.code);
  expect(start(r.members[0], r.code)).toMatchObject({ round: 1 });
  return r;
};
/** Moves round `n` past its deadline. */
const overdue = (id: string, n: number) => {
  const r = roundRow(id, n);
  r.goAt = t - 60_000;
  r.deadline = t - 1000;
};
/** A bare open room (as the SQL tests' superuser inserts), with members given. */
const seedRoom = (code: string, settings: StoredRoomSettings, members: { userId: string; leftAt?: number | null; seenAt?: number }[] = []): FakeRoom => {
  const r: FakeRoom = {
    id: crypto.randomUUID(),
    code,
    host: null,
    public: false,
    locked: false,
    settings,
    match: 1,
    createdAt: t,
    touchedAt: t,
    closedAt: null,
    members: members.map((m) => ({ userId: m.userId, joinedAt: t, seenAt: m.seenAt ?? t, readyAt: null, watching: false, kicked: false, leftAt: m.leftAt ?? null })),
    rounds: [],
    results: [],
  };
  s.rooms = [...(s.rooms ?? []), r];
  return r;
};
const seedOpen = (n: number, u: string) => {
  for (let i = 0; i < n; i++) seedRoom(nextCode(), GRID, [{ userId: u }]);
};

describe('create', () => {
  it('writes the room with its maker as host and first member', () => {
    const u = player();
    const id = idOf(create(u, 'abcd'));
    expect(roomRow(id)).toMatchObject({ code: 'ABCD', host: u, public: false, locked: false, settings: GRID, match: 1, closedAt: null });
    expect(member(id, u)).toMatchObject({ readyAt: null, watching: false, kicked: false, leftAt: null });
    expect(s.roomLimits).toEqual([{ userId: u, kind: 'create', at: t }]);
    expect(nudged).toEqual([]);
  });

  it('a taken code gives taken', () => {
    const [a, b] = players(2);
    create(a, 'ABCD');
    expect(create(b, 'ABCD')).toEqual({ error: 'taken' });
  });

  it(`the ${ROOMS_MADE_HOUR_MAX + 1}th create in an hour gives too_fast`, () => {
    const u = player();
    for (let i = 0; i < ROOMS_MADE_HOUR_MAX; i++) {
      expect(create(u, nextCode())).toHaveProperty('id');
      for (const r of s.rooms!) if (r.host === u) r.closedAt = t;
    }
    expect(create(u, nextCode())).toEqual({ error: 'too_fast' });
    for (const l of s.roomLimits!) l.at -= 61 * 60_000;
    expect(create(u, nextCode())).toHaveProperty('id');
  });

  it(`the ${ROOMS_OPEN_MAX + 1}st open room gives busy`, () => {
    const someone = player();
    seedOpen(ROOMS_OPEN_MAX - 1, someone);
    seedRoom(nextCode(), GRID).closedAt = t;
    const [a, b] = players(2);
    expect(create(a, nextCode())).toHaveProperty('id');
    expect(create(b, nextCode())).toEqual({ error: 'busy' });
  });

  it('a create first closes open rooms with no current member seen within 10 min, so they free the cap', () => {
    const someone = player();
    seedOpen(ROOMS_OPEN_MAX, someone);
    const [stale, recent] = s.rooms!;
    stale.members[0].seenAt = t - MEMBER_STALE_MS - 1000;
    recent.members[0].seenAt = t - 9 * 60_000;
    expect(create(player(), nextCode())).toHaveProperty('id');
    expect(stale.closedAt).not.toBeNull();
    expect(recent.closedAt).toBeNull();
    expect(create(player(), nextCode())).toEqual({ error: 'busy' });
  });

  it('a player who hosts an open room, or is a current member of one, gets have_room with its code', () => {
    const u = player();
    expect(create(u, 'ABCD')).toHaveProperty('id');
    expect(create(u, 'WXYZ')).toEqual({ error: 'have_room', code: 'ABCD' });
    expect(limits(u, 'create')).toBe(1);
    const other = player();
    join(other, 'ABCD');
    expect(act(u, 'ABCD', { kind: 'host', userId: other })).toBe('ok');
    expect(create(u, 'WXYZ')).toEqual({ error: 'have_room', code: 'ABCD' });
    expect(create(other, 'WXYZ')).toEqual({ error: 'have_room', code: 'ABCD' });
    expect(act(u, 'ABCD', { kind: 'leave' })).toBe('ok');
    expect(create(u, 'WXYZ')).toHaveProperty('id');
  });
});

describe('join', () => {
  it('a rejoin is idempotent and refreshes seen', () => {
    const { id, code, members } = room(2);
    unseen(id, members[1], 5000);
    expect(join(members[1], code.toLowerCase())).toEqual({ id });
    expect(roomRow(id)!.members).toHaveLength(2);
    expect(member(id, members[1]).seenAt).toBe(t);
  });

  it('an unknown code is not_found', () => {
    expect(join(player(), 'ZZZZ')).toEqual({ error: 'not_found' });
  });

  it('kicked is refused for good', () => {
    const { id, code, members } = room(2);
    expect(act(members[0], code, { kind: 'kick', userId: members[1] })).toBe('ok');
    expect(join(members[1], code)).toEqual({ error: 'kicked' });
    member(id, members[1]).leftAt = t - HOUR;
    expect(join(members[1], code)).toEqual({ error: 'kicked' });
  });

  it('a left member rejoining an unlocked room is current again, ready and watching reset', () => {
    const { id, code, members } = room(2);
    act(members[1], code, { kind: 'watch', on: true });
    expect(act(members[1], code, { kind: 'leave' })).toBe('ok');
    expect(join(members[1], code)).toEqual({ id });
    expect(member(id, members[1])).toMatchObject({ leftAt: null, readyAt: null, watching: false, kicked: false });
  });

  it('locked refuses a newcomer and a member who left over 10 min ago, not a recent leaver or a current member', () => {
    const { id, code, members } = room(4);
    const [host, current, recent, old] = members;
    act(recent, code, { kind: 'leave' });
    act(old, code, { kind: 'leave' });
    member(id, old).leftAt = t - MEMBER_STALE_MS - 1000;
    expect(act(host, code, { kind: 'lock', on: true })).toBe('ok');
    expect(join(player(), code)).toEqual({ error: 'locked' });
    expect(join(old, code)).toEqual({ error: 'locked' });
    expect(join(recent, code)).toEqual({ id });
    expect(join(current, code)).toEqual({ id });
  });

  it(`the ${ROOM_MAX + 1}th member gives full`, () => {
    const { code } = room(ROOM_MAX);
    expect(join(player(), code)).toEqual({ error: 'full' });
  });

  it('a join tidies first: a stale member does not count toward full, and a room the tidy closes is not_found', () => {
    const { id, code, members } = room(ROOM_MAX);
    unseen(id, members[7], MEMBER_STALE_MS + 1000);
    const late = player();
    expect(join(late, code)).toEqual({ id });
    expect(member(id, members[7]).leftAt).toBe(t);
    const solo = room(1);
    unseen(solo.id, solo.members[0], MEMBER_STALE_MS + 1000);
    expect(join(player(), solo.code)).toEqual({ error: 'not_found' });
    expect(roomRow(solo.id)!.closedAt).toBe(t);
  });

  it(`the ${ROOM_JOINS_HOUR_MAX + 1}st join attempt in an hour gives too_fast`, () => {
    const { id, code } = room(1);
    const u = player();
    for (let i = 0; i < ROOM_JOINS_HOUR_MAX; i++) expect(join(u, 'ZZZZ')).toEqual({ error: 'not_found' });
    expect(join(u, code)).toEqual({ error: 'too_fast' });
    expect(join(u, 'ZZZZ')).toEqual({ error: 'too_fast' });
    expect(limits(u, 'join')).toBe(ROOM_JOINS_HOUR_MAX);
    for (const l of s.roomLimits!) if (l.userId === u) l.at -= 61 * 60_000;
    expect(join(u, code)).toEqual({ id });
  });
});

describe('only the host', () => {
  it('a non-host is refused; the host is not', () => {
    const { id, code, members } = room(3);
    const [host, other, third] = members;
    expect(act(other, code, { kind: 'kick', userId: third })).toBe('not_host');
    expect(act(other, code, { kind: 'host', userId: other })).toBe('not_host');
    expect(act(other, code, { kind: 'public', on: true })).toBe('not_host');
    expect(act(other, code, { kind: 'lock', on: true })).toBe('not_host');
    expect(roomRow(id)).toMatchObject({ host, public: false, locked: false });

    expect(act(host, code, { kind: 'public', on: true })).toBe('ok');
    expect(act(host, code, { kind: 'lock', on: true })).toBe('ok');
    expect(roomRow(id)).toMatchObject({ public: true, locked: true });
    expect(act(host, code, { kind: 'kick', userId: host })).toBe('busy');
    expect(act(host, code, { kind: 'kick', userId: third })).toBe('ok');
    expect(member(id, third)).toMatchObject({ kicked: true });
    expect(act(host, code, { kind: 'host', userId: third })).toBe('not_member');
    expect(act(host, code, { kind: 'host', userId: other })).toBe('ok');
    expect(roomRow(id)).toMatchObject({ host: other });
    expect(act(host, code, { kind: 'lock', on: false })).toBe('not_host');
  });
});

it('a stranger acts on nothing and learns nothing: not_found from every member call, for a real code and a made-up one alike', () => {
  const { id, code, members } = room(2);
  const stranger = player();
  for (const a of MEMBER_ACTIONS) {
    expect(act(stranger, code, a)).toBe('not_found');
    expect(act(stranger, 'ZZZZ', a)).toBe('not_found');
  }
  expect(roomRow(id)).toMatchObject({ host: members[0], public: false, locked: false, closedAt: null });
  expect(nudges(id)).toBe(1); // the second member's join
});

it('a left member and a kicked member, who know the code, still get not_member', () => {
  const { id, code, members } = room(3);
  const [host, left, kicked] = members;
  expect(act(left, code, { kind: 'leave' })).toBe('ok');
  expect(act(host, code, { kind: 'kick', userId: kicked })).toBe('ok');
  const before = nudges(id);
  for (const a of MEMBER_ACTIONS) {
    expect(act(left, code, a)).toBe('not_member');
    expect(act(kicked, code, a)).toBe('not_member');
  }
  expect(nudges(id)).toBe(before);
});

it('a banned caller gets banned', () => {
  const { code, members } = room(2);
  ban(members[1]);
  for (const a of MEMBER_ACTIONS) expect(act(members[1], code, a)).toBe('banned');
  expect(act(addUser(), code, { kind: 'seen' })).toBe('banned');
});

it('every member call marks its caller seen', () => {
  const { id, code, members } = room(2);
  unseen(id, members[1], 30_000);
  expect(act(members[1], code, { kind: 'ready', on: true })).toBe('ok');
  expect(member(id, members[1]).seenAt).toBe(t);
  expect(member(id, members[1]).readyAt).not.toBeNull();
  expect(act(members[1], code, { kind: 'watch', on: true })).toBe('ok');
  expect(member(id, members[1])).toMatchObject({ watching: true, readyAt: null });
});

describe('tidy', () => {
  it(`a host unseen for ${HOST_AWAY_MS / 1000 + 1} s hands host to the earliest-joined present member`, () => {
    const { id, code, members } = room(4);
    const [host, away, present, caller] = members;
    unseen(id, host, HOST_AWAY_MS + 1000);
    unseen(id, away, HOST_AWAY_MS + 1000);
    expect(act(caller, code, { kind: 'seen' })).toBe('ok');
    expect(roomRow(id)).toMatchObject({ host: present });
    unseen(id, present, HOST_AWAY_MS - 5000);
    act(caller, code, { kind: 'seen' });
    expect(roomRow(id)).toMatchObject({ host: present });
  });

  it(`a member unseen for ${MEMBER_STALE_MS / 60000} min 1 s is left`, () => {
    const { id, code, members } = room(3);
    unseen(id, members[1], MEMBER_STALE_MS + 1000);
    unseen(id, members[2], MEMBER_STALE_MS - 5000);
    act(members[0], code, { kind: 'seen' });
    expect(member(id, members[1]).leftAt).not.toBeNull();
    expect(member(id, members[2]).leftAt).toBeNull();
  });

  it('a banned member is left', () => {
    const { id, code, members } = room(2);
    ban(members[1]);
    act(members[0], code, { kind: 'seen' });
    expect(member(id, members[1]).leftAt).not.toBeNull();
  });

  it('a host who leaves hands host on at once; the last leave closes the room, and its code can be made again', () => {
    const { id, code, members } = room(2);
    expect(act(members[0], code, { kind: 'leave' })).toBe('ok');
    expect(roomRow(id)).toMatchObject({ host: members[1], closedAt: null });
    expect(act(members[1], code, { kind: 'leave' })).toBe('ok');
    expect(roomRow(id)!.closedAt).not.toBeNull();
    expect(join(members[1], code)).toEqual({ error: 'not_found' });
    const again = idOf(create(members[1], code));
    expect(again).not.toBe(id);
  });

  it('a deleted host hands host on', () => {
    const { id, code, members } = room(2);
    s.users = s.users.filter((u) => u.id !== members[0]);
    s.profiles = s.profiles.filter((p) => p.id !== members[0]);
    fakeRoomsUserDeleted(s, members[0]);
    act(members[1], code, { kind: 'seen' });
    expect(roomRow(id)).toMatchObject({ host: members[1] });
    expect(roomRow(id)!.members.map((m) => m.userId)).toEqual([members[1]]);
  });
});

describe('nudges', () => {
  it('nudge is called exactly once per change and never on a read', () => {
    const { id, code, members } = room(3);
    const [host, a, b] = members;
    nudged = [];
    const steps: [string, RoomAction][] = [
      [a, { kind: 'ready', on: true }],
      [a, { kind: 'watch', on: true }],
      [host, { kind: 'public', on: true }],
      [host, { kind: 'lock', on: true }],
      [host, { kind: 'host', userId: a }],
      [a, { kind: 'kick', userId: b }],
      [host, { kind: 'leave' }],
    ];
    let want = 0;
    for (const [who, x] of steps) {
      expect(act(who, code, x)).toBe('ok');
      expect([x.kind, nudges(id)]).toEqual([x.kind, ++want]);
    }
    expect(join(host, code)).toEqual({ id });
    expect(nudges(id)).toBe(++want);
    // room_seen alone, the reads and a refusal write none
    expect(act(a, code, { kind: 'seen' })).toBe('ok');
    peek(code);
    listed();
    inState(a, code);
    roundOf(a, code);
    expect(act(host, code, { kind: 'lock', on: true })).toBe('not_host');
    expect(nudges(id)).toBe(want);
    expect(nudged.every((x) => x === id)).toBe(true);
  });

  it('room_seen nudges when its tidy changed something', () => {
    const { id, code, members } = room(2);
    nudged = [];
    unseen(id, members[1], MEMBER_STALE_MS + 1000);
    act(members[0], code, { kind: 'seen' });
    expect(nudges(id)).toBe(1);
  });

  it('fakeNudge posts the envelope on the shared channel', async () => {
    const got = new Promise<unknown>((resolve) => {
      const ch = new BroadcastChannel(FAKE_ROOMS_CHANNEL);
      ch.onmessage = (e: MessageEvent) => {
        resolve(e.data);
        ch.close();
      };
    });
    fakeNudge('abc');
    expect(await got).toEqual({ topic: 'room:abc', event: 'nudge', payload: {} });
  });
});

describe('channel membership (fakeTopicMember)', () => {
  it('a current member of an open room; no one else', () => {
    const { id, code, members } = room(4);
    const [host, a, kicked, left] = members;
    act(host, code, { kind: 'kick', userId: kicked });
    act(left, code, { kind: 'leave' });
    const topic = `room:${id}`;
    expect(fakeTopicMember(s, a, topic)).toBe(true);
    for (const u of [player(), kicked, left]) expect(fakeTopicMember(s, u, topic)).toBe(false);
    for (const x of ['room:nope', `room:${id}x`, id, '']) expect(fakeTopicMember(s, a, x)).toBe(false);
    roomRow(id)!.closedAt = t;
    expect(fakeTopicMember(s, a, topic)).toBe(false);
  });
});

describe('peek and the public list', () => {
  it('lists open, public, unlocked rooms that are not full, newest first', () => {
    room(1);
    const locked = room(1);
    const full = room(ROOM_MAX);
    const open = room(2);
    const newer = room(1);
    for (const r of [locked, full, open, newer]) act(r.members[0], r.code, { kind: 'public', on: true });
    act(locked.members[0], locked.code, { kind: 'lock', on: true });
    roomRow(newer.id)!.createdAt = t + 1000;
    expect(listed()).toEqual([newer.code, open.code]);
    expect(fakeRoomsPublic(s, t, 0)).toHaveLength(1);
    expect(fakeRoomsPublic(s, t, 500)).toHaveLength(2);
  });

  it('lists a public room only while a current member has been seen within HOST_AWAY_MS; the peek still counts everyone', () => {
    const gone = room(1);
    const here = room(1);
    const mixed = room(2);
    for (const r of [gone, here, mixed]) act(r.members[0], r.code, { kind: 'public', on: true });
    unseen(gone.id, gone.members[0], 61_000);
    unseen(here.id, here.members[0], 59_000);
    unseen(mixed.id, mixed.members[0], 61_000);
    expect(listed().sort()).toEqual([here.code, mixed.code].sort());
    unseen(mixed.id, mixed.members[1], 61_000);
    expect(listed()).toEqual([here.code]);
    expect(peek(mixed.code)).toMatchObject({ players: 2 });
  });

  it(`past ${ROOM_PEEKS_HOUR_MAX} peeks an hour, a real code and a made-up one both answer too_fast`, () => {
    const { code } = room(1);
    const u = player();
    addLimits(u, 'peek', ROOM_PEEKS_HOUR_MAX - 1);
    expect(peek(code, u)).toMatchObject({ code });
    expect(peek(code, u)).toEqual({ error: 'too_fast' });
    expect(peek('ZZZZ', u)).toEqual({ error: 'too_fast' });
    expect(limits(u, 'peek')).toBe(ROOM_PEEKS_HOUR_MAX);
    for (const l of s.roomLimits!) if (l.userId === u) l.at -= 61 * 60_000;
    expect(peek('ZZZZ', u)).toBeNull();
  });

  it('the server (no caller) peeks unlimited', () => {
    const { code } = room(1);
    for (let i = 0; i < ROOM_PEEKS_HOUR_MAX + 1; i++) expect(fakeRoomPeek(s, null, code, t)).toMatchObject({ code });
    expect(s.roomLimits!.filter((l) => l.kind === 'peek')).toHaveLength(0);
  });

  it('peek shows the public facts without members; a closed room is null', () => {
    const { id, code } = room(3);
    expect(peek(code.toLowerCase())).toEqual({ code, settings: GRID, players: 3, phase: 'lobby', public: false, locked: false });
    expect(peek('ZZZZ')).toBeNull();
    roomRow(id)!.closedAt = t;
    expect(peek(code)).toBeNull();
    expect(listed()).toEqual([]);
  });
});

describe('rounds', () => {
  describe('placement and phase on the fake', () => {
    /** Users whose ids sort as their names do (so tie order is checked too). */
    const usersFor = (names: readonly string[]) => {
      const sorted = [...new Set(names)].sort();
      const m = new Map(sorted.map((n, i) => [n, `00000000-0000-4000-9000-${String(i + 1).padStart(12, '0')}`]));
      for (const id of m.values()) addUser(id);
      return m;
    };
    const rosterOf = (xs: string[], size: number) => [
      ...xs,
      ...Array.from({ length: size - xs.length }, (_, i) => `ffffffff-0000-4000-8000-${String(i).padStart(12, '0')}`),
    ];
    const seedRound = (r: FakeRoom, round: number, roster: string[]) =>
      r.rounds.push({ round, match: 1, config: GRID.config, seed: 1, twist: null, goAt: t - 30_000, deadline: t + 60_000, roster, closedAt: null });
    const seedResult = (r: FakeRoom, round: number, userId: string, status: Placed['status'], score: number) =>
      r.results.push({ round, userId, status, reason: null, score, hits: 0, shots: 0, accuracy: 0, place: null, points: null, at: t });

    for (const c of PLACE_CASES) {
      it(`PLACE_CASES on the fake: ${c.name}`, () => {
        const m = usersFor(c.rows.map((r) => r.userId));
        const names = new Map([...m].map(([n, id]) => [id, n]));
        const r = seedRoom('ABCD', GRID);
        seedRound(r, 1, rosterOf([...m.values()], c.rosterSize));
        for (const x of c.rows) seedResult(r, 1, m.get(x.userId)!, x.status, x.score);
        fakeCloseRound(s, r.id, 1, t, nudge);
        const got = [...r.results].sort((a, b) => a.place! - b.place! || (a.userId < b.userId ? -1 : 1));
        expect(got.map((g): Placed => ({ userId: names.get(g.userId)!, status: g.status, score: g.score, place: g.place!, points: g.points! }))).toEqual(c.want);
        expect(r.rounds[0].closedAt).toBe(t);
        expect(nudges(r.id)).toBe(1);
      });
    }

    for (const c of MATCH_CASES) {
      it(`MATCH_CASES and phaseOf on the fake: ${c.name}`, () => {
        const m = usersFor([...c.members, ...c.rounds.flatMap((r) => r.rows.map((x) => x.userId))]);
        const r = seedRoom('ABCD', c.match === 'ft3' ? FT3 : GRID, [...m].map(([n, id]) => ({ userId: id, leftAt: c.members.includes(n) ? null : t })));
        expect(fakeRoomPhase(r)).toBe('lobby');
        const names = new Map([...m].map(([n, id]) => [id, n]));
        for (const [i, x] of c.rounds.entries()) {
          seedRound(r, i + 1, rosterOf(x.rows.map((y) => m.get(y.userId)!), x.rosterSize));
          for (const y of x.rows) seedResult(r, i + 1, m.get(y.userId)!, y.status, y.score);
          expect(fakeRoomPhase(r)).toBe('round');
          fakeCloseRound(s, r.id, i + 1, t, nudge);
        }
        const placed = r.results.map((g) => ({ userId: names.get(g.userId)!, status: g.status, score: g.score, place: g.place!, points: g.points! }));
        const standings = standingsOf(placed, c.members);
        expect(standings).toEqual(c.want.standings);
        const want = phaseOf(c.match, c.rounds.map(() => ({ closed: true })), standings);
        expect(want).toBe(c.want.over ? 'over' : 'between');
        expect(fakeRoomPhase(r)).toBe(want);
        r.match = 2;
        expect(fakeRoomPhase(r)).toBe('lobby');
      });
    }
  });

  describe('start', () => {
    it('only the host; need 2; every present non-watching member ready', () => {
      const solo = room(1, GRID);
      ready(solo.members[0], solo.code);
      expect(start(solo.members[0], solo.code)).toEqual({ error: 'need_2' });

      const { id, code, members } = room(3, GRID);
      const [host, a, b] = members;
      ready(host, code);
      ready(a, code);
      expect(start(a, code)).toEqual({ error: 'not_host' });
      expect(start(player(), code)).toEqual({ error: 'not_found' });
      expect(start(host, 'ZZZZ')).toEqual({ error: 'not_found' });
      expect(start(host, code)).toEqual({ error: 'not_ready' });
      expect(act(b, code, { kind: 'watch', on: true })).toBe('ok');
      expect(start(host, code)).toMatchObject({ round: 1 });
      expect(roundRow(id, 1).roster).toEqual([host, a]);
    });

    it(`a member unseen for ${PRESENT_MS / 1000 + 1} s is neither on the roster nor blocking`, () => {
      const { id, code, members } = room(3, GRID);
      const [host, a, b] = members;
      ready(host, code);
      ready(a, code);
      unseen(id, b, PRESENT_MS + 1000);
      expect(start(host, code)).toMatchObject({ round: 1 });
      expect(roundRow(id, 1).roster).toEqual([host, a]);
    });

    it(`start anyway needs 2 ready, the second for ${START_ANYWAY_MS / 1000} s; the roster is the ready ones`, () => {
      const { id, code, members } = room(3, GRID);
      const [host, a] = members;
      ready(host, code);
      expect(start(host, code, true)).toEqual({ error: 'not_ready' });
      ready(a, code);
      expect(start(host, code, true)).toEqual({ error: 'not_ready' });
      member(id, host).readyAt = t - START_ANYWAY_MS - 1000;
      member(id, a).readyAt = t - START_ANYWAY_MS + 2000;
      expect(start(host, code, true)).toEqual({ error: 'not_ready' });
      member(id, host).readyAt = t - START_ANYWAY_MS - 1000;
      member(id, a).readyAt = t - START_ANYWAY_MS - 1000;
      expect(start(host, code)).toEqual({ error: 'not_ready' });
      expect(start(host, code, true)).toMatchObject({ round: 1 });
      expect(roundRow(id, 1).roster).toEqual([host, a]);
    });

    it('writes the round from the settings, clears ready and nudges once; a second start is busy', () => {
      const settings = stored({ drill: 'gridshot', durationMs: 30000, twist: 'tiny', match: 'one' });
      const { id, code, members } = room(2, settings);
      for (const m of members) ready(m, code);
      nudged = [];
      expect(start(members[0], code, false, 4294967295)).toEqual({ round: 1, goAt: t + ROUND_LEAD_MS });
      expect(roundRow(id, 1)).toEqual({
        round: 1,
        match: 1,
        config: settings.config,
        seed: 4294967295,
        twist: 'tiny',
        goAt: t + ROUND_LEAD_MS,
        deadline: t + ROUND_LEAD_MS + 30000 + ROUND_GRACE_MS,
        roster: members,
        closedAt: null,
      });
      expect(roomRow(id)!.members.map((m) => m.readyAt)).toEqual([null, null]);
      expect(nudges(id)).toBe(1);
      expect(start(members[0], code)).toEqual({ error: 'busy' });
      expect(fakeRoomPhase(roomRow(id)!)).toBe('round');
    });

    it('a clusters round has its time cap for a length', () => {
      const { id, code, members } = room(2, stored({ drill: 'clusters', durationMs: 30000, twist: null, match: 'one' }));
      for (const m of members) ready(m, code);
      expect(start(members[0], code)).toMatchObject({ round: 1 });
      const r = roundRow(id, 1);
      expect(r.deadline - r.goAt).toBe(CLUSTERS_CAP_MS + ROUND_GRACE_MS);
      expect(r.twist).toBeNull();
    });
  });

  describe('between rounds', () => {
    it('next round needs no ready, and a member who stopped watching plays it', () => {
      const { id, code, members } = room(3, FT3);
      const [host, a, c] = members;
      expect(act(c, code, { kind: 'watch', on: true })).toBe('ok');
      ready(host, code);
      ready(a, code);
      expect(start(host, code)).toMatchObject({ round: 1 });
      submit(host, id, 1, OK(500));
      submit(a, id, 1, OK(300));
      expect(fakeRoomPhase(roomRow(id)!)).toBe('between');
      expect(act(c, code, { kind: 'watch', on: false })).toBe('ok');
      expect(start(host, code)).toMatchObject({ round: 2 });
      expect(roundRow(id, 2).roster).toEqual([host, a, c]);
    });

    it('one present player is need_2; end match is allowed (no winner) and the room is in the lobby', () => {
      const { id, code, members } = playing(2, FT3);
      const [host, a] = members;
      submit(host, id, 1, OK(500));
      submit(a, id, 1, OK(300));
      expect(fakeRoomPhase(roomRow(id)!)).toBe('between');
      expect(act(a, code, { kind: 'new_match' })).toBe('not_host');
      unseen(id, a, PRESENT_MS + 1000);
      expect(start(host, code)).toEqual({ error: 'need_2' });
      expect(act(host, code, { kind: 'new_match' })).toBe('ok');
      expect(roomRow(id)).toMatchObject({ match: 2 });
      expect(fakeRoomPhase(roomRow(id)!)).toBe('lobby');
    });

    it('the host ends a match between rounds whoever is present (owner), never during a round', () => {
      const { id, code, members } = playing(2, FT3);
      const [host, a] = members;
      expect(act(host, code, { kind: 'new_match' })).toBe('busy');
      submit(host, id, 1, OK(300));
      submit(a, id, 1, OK(300));
      expect(fakeRoomPhase(roomRow(id)!)).toBe('between');
      nudged = [];
      expect(act(host, code, { kind: 'new_match' })).toBe('ok');
      expect(nudges(id)).toBe(1);
      expect(roomRow(id)).toMatchObject({ match: 2 });
      expect(fakeRoomPhase(roomRow(id)!)).toBe('lobby');
    });

    it('after over, start is over; rematch returns the room to the lobby with ready cleared', () => {
      const { id, code, members } = playing(2);
      const [host, a] = members;
      expect(act(host, code, { kind: 'new_match' })).toBe('busy');
      submit(host, id, 1, OK(500));
      submit(a, id, 1, OK(300));
      expect(fakeRoomPhase(roomRow(id)!)).toBe('over');
      ready(a, code);
      expect(start(host, code)).toEqual({ error: 'over' });
      nudged = [];
      expect(act(host, code, { kind: 'new_match' })).toBe('ok');
      expect(nudges(id)).toBe(1);
      expect(roomRow(id)).toMatchObject({ match: 2 });
      expect(member(id, a).readyAt).toBeNull();
      expect(inState(host, code)).toMatchObject({ phase: 'lobby', match: 2, round: null, results: [] });
      expect(start(host, code)).toEqual({ error: 'not_ready' });
      for (const m of members) ready(m, code);
      expect(start(host, code)).toMatchObject({ round: 2 });
      expect(roundRow(id, 2)).toMatchObject({ match: 2 });
    });
  });

  it('the seed goes only to the roster, and only once the round exists', () => {
    const { code, members } = room(3, GRID);
    const [host, a, w] = members;
    expect(act(w, code, { kind: 'watch', on: true })).toBe('ok');
    ready(host, code);
    ready(a, code);
    expect(inState(host, code).round).toBeNull();
    start(host, code, false, 123456);
    expect(inState(w, code).round!.seed).toBeNull();
    expect(inState(a, code).round!.seed).toBe(123456);
    expect(inState(host, code).round!.seed).toBe(123456);
    expect(roundOf(w, code)).toMatchObject({ seed: 123456, mine: null });
  });

  describe('submit and close', () => {
    it('one result each: a second submit gives the first; the last result closes the round with one nudge', () => {
      const { id, code, members } = playing(3);
      const [host, a, b] = members;
      nudged = [];
      // the answer is the stored numbers, as room_submit's (the standing is read through roomArcade)
      const bare = ({ standing: _s, ...r }: RoomResultRow) => r;
      expect(submit(a, id, 1, OK(400))).toEqual({ fresh: true, result: bare(OK(400)) });
      expect(submit(a, id, 1, OK(999))).toEqual({ fresh: false, result: bare(OK(400)) });
      expect(submit(host, id, 1, VOID)).toEqual({ fresh: true, result: bare(VOID) });
      expect(nudges(id)).toBe(0);
      expect(roundRow(id, 1).closedAt).toBeNull();
      expect(submit(b, id, 1, OK(400))).toMatchObject({ fresh: true });
      expect(roundRow(id, 1).closedAt).not.toBeNull();
      expect(nudges(id)).toBe(1);
      expect(resultsOf(id, 1).map((r) => [r.userId, r.status, r.place, r.points])).toEqual(
        [
          [host, 'void', 3, 0],
          [a, 'ok', 1, 2],
          [b, 'ok', 1, 2],
        ].sort((x, y) => ((x[0] as string) < (y[0] as string) ? -1 : 1)),
      );
      expect(roundOf(b, code)).toMatchObject({ round: 1, closed: true, mine: 'ok' });
      expect(submit(b, id, 1, OK(1))).toEqual({ fresh: false, result: bare(OK(400)) });
      expect(nudges(id)).toBe(1);
    });

    it('no result for a round that is not there, or from a player not on its roster', () => {
      const { id, code, members } = room(3, GRID);
      const [host, a, w] = members;
      act(w, code, { kind: 'watch', on: true });
      ready(host, code);
      ready(a, code);
      start(host, code);
      expect(submit(w, id, 1, OK(1))).toEqual({ error: 'no_round' });
      expect(submit(host, id, 2, OK(1))).toEqual({ error: 'no_round' });
      expect(submit(host, crypto.randomUUID(), 1, OK(1))).toEqual({ error: 'no_round' });
      expect(roomRow(id)!.results).toEqual([]);
      expect(roundOf(player(), code)).toBeNull();
      expect(roundOf(host, 'ZZZZ')).toBeNull();
    });

    it('an overdue round closes on the next room_state, the missing players dnf', () => {
      const { id, code, members } = playing(3);
      const [host, a, b] = members;
      submit(a, id, 1, OK(250));
      overdue(id, 1);
      nudged = [];
      const st = inState(host, code);
      expect(st.phase).toBe('over');
      expect(st.round!.closed).toBe(true);
      expect(nudges(id)).toBe(1);
      expect(Object.fromEntries(resultsOf(id, 1).map((r) => [r.userId, [r.status, r.place, r.points]]))).toEqual({
        [host]: ['dnf', 2, 0],
        [a]: ['ok', 1, 2],
        [b]: ['dnf', 2, 0],
      });
      expect(resultsOf(id, 1).find((r) => r.userId === b)).toMatchObject({ reason: 'no_result', score: 0, hits: 0, shots: 0, accuracy: 0 });
      expect(submit(b, id, 1, OK(999))).toMatchObject({ fresh: false, result: { status: 'dnf' } });
      expect(roundOf(b, code)).toMatchObject({ closed: true, mine: 'dnf' });
    });

    it('an overdue round closes on room_round and on a submit too', () => {
      const one = playing(2);
      overdue(one.id, 1);
      expect(roundOf(one.members[0], one.code)).toMatchObject({ closed: true, mine: 'dnf' });
      const two = playing(2);
      overdue(two.id, 1);
      expect(submit(two.members[0], two.id, 1, OK(5))).toMatchObject({ fresh: true });
      expect(roundRow(two.id, 1).closedAt).not.toBeNull();
      expect(resultsOf(two.id, 1).find((r) => r.userId === two.members[1])).toMatchObject({ status: 'dnf' });
    });

    it('close is idempotent: two calls, one nudge, places unchanged', () => {
      const { id } = playing(2);
      overdue(id, 1);
      nudged = [];
      fakeCloseRound(s, id, 1, t, nudge);
      const first = structuredClone(resultsOf(id, 1));
      fakeCloseRound(s, id, 1, t, nudge);
      expect(nudges(id)).toBe(1);
      expect(resultsOf(id, 1)).toEqual(first);
      const other = playing(2);
      fakeCloseRound(s, other.id, 1, t, nudge);
      expect(roundRow(other.id, 1).closedAt).toBeNull();
    });

    it('a round row and touched_at: a fresh submit and a close bump touched, a retry does not', () => {
      const { id, members } = playing(2);
      const room0 = roomRow(id)!;
      t += 1000;
      submit(members[0], id, 1, OK(5));
      expect(room0.touchedAt).toBe(t);
      t += 1000;
      submit(members[0], id, 1, OK(5));
      expect(room0.touchedAt).toBe(t - 1000);
      t += 1000;
      submit(members[1], id, 1, OK(6));
      expect(room0.touchedAt).toBe(t);
    });
  });

  it('kick, leave or staleness of a roster player mid-round writes their dnf at once, and the round closes when the rest are in', () => {
    const { id, code, members } = playing(5);
    const [host, a, kicked, left, stale] = members;
    submit(a, id, 1, OK(300));
    expect(act(host, code, { kind: 'kick', userId: kicked })).toBe('ok');
    expect(act(left, code, { kind: 'leave' })).toBe('ok');
    unseen(id, stale, MEMBER_STALE_MS + 1000);
    expect(act(a, code, { kind: 'seen' })).toBe('ok');
    const rows = Object.fromEntries(resultsOf(id, 1).map((r) => [r.userId, r]));
    expect(rows[kicked]).toMatchObject({ status: 'dnf', place: null, reason: 'kicked' });
    expect(rows[left]).toMatchObject({ status: 'dnf', place: null, reason: 'left' });
    expect(rows[stale]).toMatchObject({ status: 'dnf', place: null, reason: 'removed' });
    expect(roundRow(id, 1).closedAt).toBeNull();
    nudged = [];
    expect(submit(host, id, 1, OK(100))).toMatchObject({ fresh: true });
    expect(roundRow(id, 1).closedAt).not.toBeNull();
    expect(nudges(id)).toBe(1);
    const st = inState(host, code);
    expect(st.results.map((r) => [r.userId, r.status, r.place, r.points])).toEqual([
      [a, 'ok', 1, 4],
      [host, 'ok', 2, 3],
      ...[kicked, left, stale].sort().map((u) => [u, 'dnf', 3, 0]),
    ]);
    expect(st.results.every((r) => typeof r.handle === 'string' && r.handle !== '')).toBe(true);
    const two = playing(3);
    submit(two.members[1], two.id, 1, OK(50));
    act(two.members[1], two.code, { kind: 'leave' });
    expect(resultsOf(two.id, 1).find((r) => r.userId === two.members[1])).toMatchObject({ status: 'ok' });
    act(two.members[2], two.code, { kind: 'leave' });
    expect(roundRow(two.id, 1).closedAt).toBeNull();
    act(two.members[0], two.code, { kind: 'leave' });
    expect(roundRow(two.id, 1).closedAt).not.toBeNull();
    expect(roomRow(two.id)!.closedAt).not.toBeNull();
  });

  it('each of kick, leave and a removing tidy nudges once, even when the round closes', () => {
    const { id, code, members } = playing(3);
    const [host, a, b] = members;
    submit(host, id, 1, OK(1));
    submit(a, id, 1, OK(2));
    nudged = [];
    expect(act(host, code, { kind: 'kick', userId: b })).toBe('ok');
    expect(roundRow(id, 1).closedAt).not.toBeNull();
    expect(nudges(id)).toBe(1);
  });

  it("the host's tab closes mid-round: the round closes at the deadline on a member's read, host passes, and the new host starts", () => {
    const { id, code, members } = playing(3, FT3);
    const [host, a, b] = members;
    submit(a, id, 1, OK(300));
    submit(b, id, 1, OK(200));
    expect(roundRow(id, 1).closedAt).toBeNull();
    unseen(id, host, HOST_AWAY_MS + 1000);
    overdue(id, 1);
    nudged = [];
    expect(inState(a, code)).toMatchObject({ host: a, phase: 'between' });
    expect(nudges(id)).toBe(1);
    expect(resultsOf(id, 1).find((r) => r.userId === host)).toMatchObject({ status: 'dnf', points: 0 });
    expect(start(a, code)).toMatchObject({ round: 2 });
    expect(roundRow(id, 2).roster).toEqual([a, b]);
  });

  it('settings: host only, lobby only; a change clears ready and nudges once', () => {
    const { id, code, members } = room(2, GRID);
    const [host, a] = members;
    ready(a, code);
    expect(settingsOf(a, code, FT3)).toBe('not_host');
    expect(settingsOf(player(), code, FT3)).toBe('not_found');
    expect(settingsOf(host, 'ZZZZ', FT3)).toBe('not_found');
    nudged = [];
    expect(settingsOf(host, code, FT3)).toBe('ok');
    expect(nudges(id)).toBe(1);
    expect(roomRow(id)).toMatchObject({ settings: FT3 });
    expect(member(id, a).readyAt).toBeNull();
    for (const m of members) ready(m, code);
    start(host, code);
    expect(settingsOf(host, code, GRID)).toBe('busy');
    submit(host, id, 1, OK(5));
    submit(a, id, 1, OK(6));
    expect(fakeRoomPhase(roomRow(id)!)).toBe('between');
    expect(settingsOf(host, code, GRID)).toBe('busy');
    expect(roomRow(id)).toMatchObject({ settings: FT3 });
  });

  describe('seen stays fresh through a round', () => {
    it('room_state, a submit, a start and room_round mark their caller seen', () => {
      const { id, code, members } = room(2, GRID);
      const [host, a] = members;
      unseen(id, a, 30_000);
      state(a, code);
      expect(member(id, a).seenAt).toBe(t);
      for (const m of members) ready(m, code);
      unseen(id, host, 30_000);
      start(host, code);
      expect(member(id, host).seenAt).toBe(t);
      unseen(id, a, 30_000);
      submit(a, id, 1, OK(1));
      expect(member(id, a).seenAt).toBe(t);
      unseen(id, host, 30_000);
      roundOf(host, code);
      expect(member(id, host).seenAt).toBe(t);
    });

    it("a create's abandoned-room sweep never closes a room whose round is running", () => {
      const { id } = playing(2);
      for (const m of roomRow(id)!.members) m.seenAt = t - 11 * 60_000;
      expect(create(player(), nextCode())).toHaveProperty('id');
      expect(roomRow(id)!.closedAt).toBeNull();
      overdue(id, 1);
      expect(create(player(), nextCode())).toHaveProperty('id');
      expect(roomRow(id)!.closedAt).not.toBeNull();
    });
  });

  describe('room_state', () => {
    it('the member answer: members, a round and result rows', () => {
      const { id, code, members } = playing(2);
      submit(members[0], id, 1, OK(10));
      submit(members[1], id, 1, OK(20));
      const st = inState(members[0], code);
      expect(Object.keys(st).sort()).toEqual(['code', 'host', 'id', 'locked', 'match', 'members', 'now', 'phase', 'public', 'results', 'round', 'settings'].sort());
      expect(Object.keys(st.members[0]).sort()).toEqual(['avatarUrl', 'handle', 'joinedAt', 'nameColour', 'readyAt', 'seenAt', 'userId', 'watching']);
      expect(Object.keys(st.round!).sort()).toEqual(['closed', 'config', 'deadline', 'goAt', 'match', 'roster', 'round', 'seed', 'twist']);
      expect(Object.keys(st.results[0]).sort()).toEqual(['accuracy', 'avatarUrl', 'handle', 'hits', 'place', 'points', 'round', 'score', 'shots', 'status', 'userId']);
      expect(st.now).toBe(t);
      expect(st.members[0]).toMatchObject({ readyAt: null, handle: `p_${members[0].slice(-8)}`, avatarUrl: null });
      expect(st).toMatchObject({ id, code, host: members[0], public: false, locked: false, settings: GRID, match: 1, phase: 'over' });
      expect(st.members.map((x) => x.userId)).toEqual(members);
      expect(st.round).toMatchObject({ round: 1, match: 1, config: GRID.config, seed: 7, twist: null, roster: members, closed: true });
      expect(st.results.map((x) => [x.userId, x.place, x.points, x.score])).toEqual([
        [members[1], 1, 1, 20],
        [members[0], 2, 0, 10],
      ]);
    });

    it("a member's name colour shows only while they are a supporter (supporter_active), the pick kept", () => {
      const { code, members } = room(3);
      const [fan, lapsed, plain] = members.map((m) => s.profiles.find((p) => p.id === m)!);
      Object.assign(fan, { supporterUntil: new Date(t + 1000).toISOString(), nameColour: 'teal' });
      Object.assign(lapsed, { supporterUntil: new Date(t).toISOString(), nameColour: 'rose' });
      Object.assign(plain, { nameColour: 'gold' });
      expect(inState(members[0], code).members.map((m) => m.nameColour)).toEqual(['teal', null, null]);
      expect(lapsed.nameColour).toBe('rose');
    });

    it("a member's avatar shows only as a storage avatar (avatar_shown)", () => {
      const { code, members } = room(2);
      s.profiles.find((p) => p.id === members[1])!.avatarUrl = 'https://cdn.discordapp.com/x.png';
      expect(inState(members[0], code).members[1].avatarUrl).toBeNull();
    });

    it('a non-member gets the peek; a kicked one is told so; an unknown code is none', () => {
      const { code, members } = room(3, GRID);
      const [host, kicked, left] = members;
      act(host, code, { kind: 'kick', userId: kicked });
      act(left, code, { kind: 'leave' });
      const peekNow = { code, settings: GRID, players: 1, phase: 'lobby', public: false, locked: false };
      expect(state(player(), code)).toEqual({ kind: 'outside', kicked: false, peek: peekNow });
      expect(state(kicked, code)).toEqual({ kind: 'outside', kicked: true, peek: peekNow });
      expect(state(left, code)).toEqual({ kind: 'outside', kicked: false, peek: peekNow });
      expect(state(host, 'ZZZZ')).toEqual({ kind: 'none' });
      const banned = player();
      ban(banned);
      expect(state(banned, code)).toEqual({ error: 'banned' });
      expect(state(addUser(), code)).toEqual({ error: 'banned' });
    });

    it("a stranger's read is a peek: it counts toward the peek limit, so it cannot walk the codes", () => {
      const { code, members } = room(1, GRID);
      const u = player();
      addLimits(u, 'peek', ROOM_PEEKS_HOUR_MAX - 1);
      expect(state(u, 'ZZZZ')).toEqual({ kind: 'none' });
      expect(state(u, code)).toEqual({ error: 'too_fast' });
      expect(state(u, 'ZZZZ')).toEqual({ error: 'too_fast' });
      expect(limits(u, 'peek')).toBe(ROOM_PEEKS_HOUR_MAX);
      // a member's own read is not a peek
      inState(members[0], code);
      expect(limits(members[0], 'peek')).toBe(0);
    });

    it('marks its caller seen and writes no nudge when nothing changed', () => {
      const { id, code, members } = room(2, GRID);
      unseen(id, members[1], 30_000);
      nudged = [];
      state(members[1], code);
      expect(member(id, members[1]).seenAt).toBe(t);
      expect(nudges(id)).toBe(0);
    });
  });

  describe('peek and the public list show the phase', () => {
    it('round, between and over', () => {
      const one = playing(2, FT3);
      act(one.members[0], one.code, { kind: 'public', on: true });
      const listedPhase = () => fakeRoomsPublic(s, t, 50).find((r) => r.code === one.code)!.phase;
      expect(peek(one.code)).toMatchObject({ phase: 'round' });
      expect(listedPhase()).toBe('round');
      submit(one.members[0], one.id, 1, OK(5));
      submit(one.members[1], one.id, 1, OK(6));
      expect(peek(one.code)).toMatchObject({ phase: 'between' });
      expect(listedPhase()).toBe('between');
      const two = playing(2);
      overdue(two.id, 1);
      state(two.members[0], two.code);
      expect(peek(two.code)).toMatchObject({ phase: 'over' });
    });
  });

  describe('rooms_cleanup', () => {
    it('closes rooms idle past ROOM_IDLE_MS, deletes rooms closed past ROOM_KEEP_MS with their rounds and results, prunes old limits', () => {
      const idle = room(1, GRID);
      const recent = room(1, GRID);
      const old = playing(2);
      const young = playing(2);
      for (const r of [old, young]) {
        overdue(r.id, 1);
        state(r.members[0], r.code);
      }
      roomRow(idle.id)!.touchedAt = t - ROOM_IDLE_MS - 60_000;
      roomRow(recent.id)!.touchedAt = t - ROOM_IDLE_MS + 60_000;
      roomRow(old.id)!.closedAt = t - ROOM_KEEP_MS - 60_000;
      roomRow(young.id)!.closedAt = t - ROOM_KEEP_MS + 60_000;
      const someone = player();
      s.roomLimits!.push({ userId: someone, kind: 'join', at: t - 61 * 60_000 }, { userId: someone, kind: 'join', at: t - 59 * 60_000 });
      expect(fakeRoomsCleanup(s, t)).toEqual({ closed: 1, deleted: 1 });
      expect(roomRow(idle.id)!.closedAt).not.toBeNull();
      expect(roomRow(recent.id)!.closedAt).toBeNull();
      expect(roomRow(old.id)).toBeUndefined();
      expect(roomRow(young.id)!.results.length).toBeGreaterThan(0);
      expect(limits(someone, 'join')).toBe(1);
      expect(fakeRoomsCleanup(s, t)).toEqual({ closed: 0, deleted: 0 });
      expect(nudged.filter((x) => x === idle.id)).toEqual([]);
    });
  });

  describe('bounds (the final fix wave)', () => {
    const claimOf = (u: string, code: string, round: number | null) => fakeRoomRound(s, u, code, t, nudge, round);
    const replays = (u: string) => limits(u, 'replay');

    it(`a host's ${ROOM_STARTS_HOUR_MAX + 1}st start in an hour is too_fast, counted only once they are proven host`, () => {
      const { id, code, members } = room(2, GRID);
      const [host, other] = members;
      ready(host, code);
      ready(other, code);
      addLimits(other, 'start', ROOM_STARTS_HOUR_MAX);
      expect(start(other, code)).toEqual({ error: 'not_host' });
      addLimits(host, 'start', ROOM_STARTS_HOUR_MAX - 1);
      expect(start(host, code)).toMatchObject({ round: 1 });
      expect(limits(host, 'start')).toBe(ROOM_STARTS_HOUR_MAX);
      overdue(id, 1);
      expect(start(host, code)).toEqual({ error: 'too_fast' });
      expect(roomRow(id)!.rounds).toHaveLength(1);
      expect(limits(host, 'start')).toBe(ROOM_STARTS_HOUR_MAX);
      for (const l of s.roomLimits!) if (l.userId === host && l.kind === 'start') l.at = t - 61 * 60_000;
      expect(start(host, code)).toEqual({ error: 'over' });
    });

    it('room_round gives the clock and takes one replay claim per slot at a time', () => {
      const { code, members } = playing(2);
      const [host] = members;
      expect(claimOf(host, code, 1)).toMatchObject({ round: 1, claim: 'ok', mine: null, now: t });
      expect([claimOf(host, code, 1), claimOf(host, code, 1)].map((r) => r!.claim)).toEqual(['pending', 'pending']);
      expect(replays(host)).toBe(1);
      expect(roundOf(host, code)).toMatchObject({ round: 1, claim: null });
      expect(claimOf(host, code, 2)).toMatchObject({ claim: null });
      expect(claimOf(members[1], code, 1)).toMatchObject({ claim: 'ok' });
    });

    it(`a claim lapses after ${ROOM_REPLAY_CLAIM_MS / 1000} s; one slot takes ${ROOM_REPLAYS_SLOT_MAX} replays, then too_fast`, () => {
      const { code, members } = playing(2);
      const [host] = members;
      for (let i = 0; i < ROOM_REPLAYS_SLOT_MAX; i++) {
        expect(claimOf(host, code, 1)).toMatchObject({ claim: 'ok' });
        expect(claimOf(host, code, 1)).toMatchObject({ claim: 'pending' });
        for (const l of s.roomLimits!) if (l.userId === host && l.kind === 'replay') l.at -= ROOM_REPLAY_CLAIM_MS + 1;
      }
      expect(claimOf(host, code, 1)).toMatchObject({ claim: 'too_fast' });
      expect(replays(host)).toBe(ROOM_REPLAYS_SLOT_MAX);
    });

    it(`past ${ROOM_REPLAYS_HOUR_MAX} replays an hour every slot is too_fast; a stored result asks no claim`, () => {
      const { id, code, members } = playing(2);
      const [host, other] = members;
      addLimits(host, 'replay', ROOM_REPLAYS_HOUR_MAX, t - 30 * 60_000);
      expect(claimOf(host, code, 1)).toMatchObject({ claim: 'too_fast' });
      expect(replays(host)).toBe(ROOM_REPLAYS_HOUR_MAX);
      submit(other, id, 1, OK(5));
      expect(claimOf(other, code, 1)).toMatchObject({ mine: 'ok', claim: null });
    });

    it('a call asking for what is already so writes nothing and nudges nothing', () => {
      const { id, code, members } = room(3, GRID);
      const [host, a, b] = members;
      ready(a, code);
      act(host, code, { kind: 'kick', userId: b });
      const readyAt = member(id, a).readyAt;
      t += 1000;
      nudged = [];
      const noOps: [string, RoomAction][] = [
        [a, { kind: 'ready', on: true }],
        [a, { kind: 'watch', on: false }],
        [host, { kind: 'public', on: false }],
        [host, { kind: 'lock', on: false }],
        [host, { kind: 'host', userId: host }],
        [host, { kind: 'kick', userId: b }],
      ];
      for (const [who, x] of noOps) expect([x.kind, act(who, code, x)]).toEqual([x.kind, 'ok']);
      expect(settingsOf(host, code, structuredClone(GRID))).toBe('ok');
      expect(nudges(id)).toBe(0);
      expect(member(id, a).readyAt).toBe(readyAt);
      expect(act(a, code, { kind: 'ready', on: false })).toBe('ok');
      expect(nudges(id)).toBe(1);
    });

    it(`a member's ${ROOM_ACTS_MAX + 1}st write in a minute is busy and writes nothing; reads and leave are not counted`, () => {
      const { id, code, members } = room(2, GRID);
      const [host, a] = members;
      expect(act(a, code, { kind: 'ready', on: true })).toBe('ok');
      expect(member(id, a)).toMatchObject({ actsN: 1, actsAt: t });
      expect(act(a, code, { kind: 'seen' })).toBe('ok');
      inState(a, code);
      expect(member(id, a)).toMatchObject({ actsN: 1 });
      member(id, a).actsN = ROOM_ACTS_MAX;
      member(id, a).seenAt = t - 30_000;
      nudged = [];
      expect(act(a, code, { kind: 'ready', on: false })).toBe('busy');
      expect(act(a, code, { kind: 'watch', on: true })).toBe('busy');
      expect(member(id, a)).toMatchObject({ actsN: ROOM_ACTS_MAX, watching: false, seenAt: t - 30_000 });
      expect(member(id, a).readyAt).not.toBeNull();
      expect(nudges(id)).toBe(0);
      expect(act(host, code, { kind: 'public', on: true })).toBe('ok');
      // settings count in the host's window
      expect(member(id, host)).toMatchObject({ actsN: 1 });
      expect(settingsOf(host, code, FT3)).toBe('ok');
      expect(member(id, host)).toMatchObject({ actsN: 2 });
      member(id, host).actsN = ROOM_ACTS_MAX;
      nudged = [];
      expect(settingsOf(host, code, GRID)).toBe('busy');
      expect(roomRow(id)!.settings).toEqual(FT3);
      expect(nudges(id)).toBe(0);
      member(id, a).actsAt! -= ROOM_ACTS_WINDOW_MS + 1;
      expect(act(a, code, { kind: 'ready', on: false })).toBe('ok');
      expect(member(id, a)).toMatchObject({ actsN: 1, readyAt: null });
      member(id, a).actsN = ROOM_ACTS_MAX;
      expect(act(a, code, { kind: 'leave' })).toBe('ok');
    });

    it('a host who left with no one present is not sent back by have_room', () => {
      const { id, code, members } = room(2, GRID);
      const [host, other] = members;
      unseen(id, other, HOST_AWAY_MS + 1000);
      expect(act(host, code, { kind: 'leave' })).toBe('ok');
      expect(roomRow(id)).toMatchObject({ host, closedAt: null });
      expect(create(host, nextCode())).toHaveProperty('id');
    });
  });
});

describe('arcade: room_attack, room_arcade, room_arcade_of', () => {
  const ARCADE = stored({ drill: 'gridshot', durationMs: ATTACK_ROUND_MS, twist: null, match: 'one', arcade: { win: 'score' } });
  const KNOCKOUT = stored({ drill: 'gridshot', durationMs: 90000, twist: null, match: 'one', arcade: { win: 'knockout' } });
  type Call = { to: string; seq: number; kind?: AttackKind; level?: Level; sentMs?: number };
  const attack = (u: string, id: string, a: Call, round = 1) =>
    fakeRoomAttack(s, u, id, round, { kind: 'tiny', level: 1, sentMs: ATTACK_RUN_MS, ...a }, t);
  /** A started arcade round `ms` into its run, the clock at that time. */
  const running = (n: number, ms = ATTACK_RUN_MS, settings = ARCADE) => {
    const r = playing(n, settings);
    t = roundRow(r.id, 1).goAt + ms;
    return r;
  };

  for (const c of ATTACK_CASES) {
    it(`ATTACK_CASES on the fake: ${c.name}`, () => {
      const { setup: u, input: i } = c;
      const classic = stored({ drill: 'gridshot', durationMs: 30000, twist: null, match: 'one' });
      const { id, members } = playing(u.players, u.classic ? classic : ARCADE);
      const stranger = player();
      const who = (n: number | null): string => (n === null ? '' : n === STRANGER ? stranger : members[n]);
      const rr = roundRow(id, 1);
      t = rr.goAt + (u.runMs ?? ATTACK_RUN_MS);
      const room = roomRow(id)!;
      for (const x of u.results ?? []) {
        room.results.push({ round: 1, userId: members[x], status: 'ok', reason: null, score: 0, hits: 0, shots: 0, accuracy: 0, place: null, points: null, at: t });
      }
      if (u.closed) rr.closedAt = t;
      for (const x of u.banned ?? []) s.profiles.find((p) => p.id === members[x])!.banned = true;
      if (u.claim) s.roomLimits = [...(s.roomLimits ?? []), { userId: members[u.claim.player], kind: 'replay', at: t - u.claim.agoMs, roomId: id, round: 1 }];
      for (const x of u.rows ?? []) {
        room.attacks = [
          ...(room.attacks ?? []),
          ...x.seqs.map((seq) => ({ round: 1, from: members[x.from], to: members[x.to], seq, kind: 'tiny' as const, level: 1 as const, sentMs: 0, at: t - x.agoMs })),
        ];
      }
      const before = (room.attacks ?? []).length;
      const sentMs = i.sentMs === undefined ? (u.runMs ?? ATTACK_RUN_MS) + (i.sentOff ?? 0) : i.sentMs;
      const got = fakeRoomAttack(
        s,
        who(i.as),
        id,
        i.round ?? 1,
        { to: who(i.to), seq: i.seq as number, kind: (i.kind === undefined ? 'tiny' : i.kind) as AttackKind, level: (i.level === undefined ? 1 : i.level) as Level, sentMs: sentMs as number },
        t,
      );
      expect(got).toBe(c.want);
      expect((room.attacks ?? []).length).toBe(before + (c.want === 'ok' ? 1 : 0));
    });
  }

  it('the table covers every refusal code at least once', () => {
    const wanted = new Set(ATTACK_CASES.map((c) => c.want));
    for (const code of ['ok', 'banned', 'not_found', 'closed', 'done', 'judging', 'bad_target', 'bad_seq', 'bad_time', 'too_fast']) expect(wanted.has(code as never)).toBe(true);
  });

  it('a refused attack writes nothing; a call as a stranger of the room or an unknown room is not_found', () => {
    const { id, members: [a, b] } = running(2);
    expect(fakeRoomAttack(s, a, crypto.randomUUID(), 1, { to: b, seq: 1, kind: 'tiny', level: 1, sentMs: ATTACK_RUN_MS }, t)).toBe('not_found');
    expect(roomRow(id)!.attacks ?? []).toEqual([]);
  });

  it('an account deleted answers as not_found, and its rows go with it', () => {
    const { id, members: [a, b, c] } = running(3);
    expect(attack(a, id, { to: b, seq: 1 })).toBe('ok');
    expect(attack(c, id, { to: b, seq: 1 })).toBe('ok');
    s.users = s.users.filter((x) => x.id !== c);
    expect(attack(c, id, { to: b, seq: 2 })).toBe('not_found');
    expect(attack(a, id, { to: c, seq: 2 })).toBe('bad_target');
    fakeRoomsUserDeleted(s, c);
    expect(roomRow(id)!.attacks!.map((x) => x.from)).toEqual([a]);
  });

  it('roomArcade gives the rows aimed at the caller in order, with atMs from go; out lists those with a result in roster order', () => {
    const { id, members: [a, b, c] } = running(3);
    const goAt = roundRow(id, 1).goAt;
    expect(attack(a, id, { to: c, seq: 1, kind: 'fog', level: 3, sentMs: ATTACK_RUN_MS })).toBe('ok');
    t += 400;
    expect(attack(b, id, { to: c, seq: 1, kind: 'rush', level: 2, sentMs: ATTACK_RUN_MS + 400 })).toBe('ok');
    expect(attack(b, id, { to: a, seq: 2, sentMs: ATTACK_RUN_MS + 400 })).toBe('ok');
    expect(fakeRoomArcade(s, c, id, 1)).toEqual({
      attacks: [
        { from: a, seq: 1, kind: 'fog', level: 3, sentMs: ATTACK_RUN_MS, atMs: ATTACK_RUN_MS },
        { from: b, seq: 1, kind: 'rush', level: 2, sentMs: ATTACK_RUN_MS + 400, atMs: ATTACK_RUN_MS + 400 },
      ],
      out: [],
    });
    expect(roomRow(id)!.attacks![0].at).toBe(goAt + ATTACK_RUN_MS);
    expect(submit(c, id, 1, OK(5))).toMatchObject({ fresh: true });
    expect(submit(a, id, 1, VOID)).toMatchObject({ fresh: true });
    expect(fakeRoomArcade(s, b, id, 1)).toMatchObject({ attacks: [], out: [a, c] });
  });

  it('roomArcade is not_found off the roster, for an unknown round, and on a classic round', () => {
    const { id, members: [a] } = running(2);
    const stranger = player();
    expect(fakeRoomArcade(s, stranger, id, 1)).toEqual({ error: 'not_found' });
    expect(fakeRoomArcade(s, a, id, 2)).toEqual({ error: 'not_found' });
    expect(fakeRoomArcade(s, a, crypto.randomUUID(), 1)).toEqual({ error: 'not_found' });
    const classic = playing(2, GRID);
    expect(fakeRoomArcade(s, classic.members[0], classic.id, 1)).toEqual({ error: 'not_found' });
  });

  it('roomArcadeOf gives every row and result of the round, results by user id, with standing', () => {
    const { id, members: [a, b, c] } = running(3, ATTACK_RUN_MS, KNOCKOUT);
    expect(attack(a, id, { to: b, seq: 1, kind: 'mirror', level: 4 })).toBe('ok');
    expect(submit(c, id, 1, { ...OK(10), standing: 1_000_040 })).toMatchObject({ fresh: true });
    const got = fakeRoomArcadeOf(s, id, 1);
    expect(got.attacks).toEqual([{ from: a, to: b, seq: 1, kind: 'mirror', level: 4, sentMs: ATTACK_RUN_MS, atMs: ATTACK_RUN_MS }]);
    expect(got.results).toEqual([{ userId: c, status: 'ok', standing: 1_000_040 }]);
    expect(fakeRoomArcadeOf(s, crypto.randomUUID(), 1)).toEqual({ attacks: [], results: [] });
  });

  describe('standing', () => {
    it('a classic submit stores a null standing; a standing is kept, and a non-finite one is null', () => {
      const { id, members: [a, b, c] } = running(3, ATTACK_RUN_MS, KNOCKOUT);
      submit(a, id, 1, OK(1));
      submit(b, id, 1, { ...OK(2), standing: 5 });
      submit(c, id, 1, { ...OK(3), standing: Number.NaN });
      expect(resultsOf(id, 1).map((r) => r.standing ?? null)).toEqual([null, 5, null]);
    });

    for (const c of PLACE_STANDING_CASES) {
      it(`PLACE_STANDING_CASES on the fake's settle: ${c.name}`, () => {
        const { id, members } = running(c.rosterSize, ATTACK_RUN_MS, KNOCKOUT);
        const ids = new Map(c.rows.map((r, i) => [r.userId, members[i]]));
        for (const r of c.rows) {
          if (r.status === 'ok') submit(ids.get(r.userId)!, id, 1, { ...OK(r.score), standing: r.standing ?? null });
          else submit(ids.get(r.userId)!, id, 1, { status: r.status, reason: null, score: 0, hits: 0, shots: 0, accuracy: 0, standing: null });
        }
        const user = (u: string) => ids.get(u)!;
        const got = resultsOf(id, 1).map((r) => ({ userId: r.userId, place: r.place, points: r.points }));
        for (const w of c.want) expect(got).toContainEqual({ userId: user(w.userId), place: w.place, points: w.points });
      });
    }
  });
});
