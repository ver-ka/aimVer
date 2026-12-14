// Rooms in the database (20261204000022_rooms.sql): rooms, members, the lobby calls, the Realtime
// channel policies and the nudges (part 1); rounds, results, the lazy close, placement, matches and
// cleanup (part 2). PGlite cannot show Realtime itself (stub.sql); the live suite does.

import { readFileSync } from 'node:fs';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { ROOM_CODE_ALPHABET } from '../../src/rooms/code';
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
} from '../../src/rooms/constants';
import { MATCH_CASES, PLACE_CASES, standingsOf, type Placed } from '../../src/rooms/score';
import { resolveRoomSettings, type RoomSettingsInput, type StoredRoomSettings } from '../../src/rooms/settings';
import { phaseOf } from '../../src/rooms/state';
import { CLUSTERS_CAP_MS } from '../../src/sim';
import { openDb, type Db } from './harness';
import { loadState } from './load';
import { emptyState, type FakeState } from '../../src/account/fake/state';
import { fakeRoomAct, fakeRoomCreate, fakeRoomJoin, fakeRoomRound, fakeRoomSettings, fakeRoomsPublic, fakeRoomStart, fakeRoomState, fakeRoomSubmit } from '../../src/account/fake/rooms';
import { roomPeeksOf, roomReadOf } from '../../src/account/supabase/map';
import type { RoomAction, RoomRead, RoomState } from '../../src/rooms/state';
import type { RoomResultRow } from '../../src/server/store';

type Who = Parameters<Db['as']>[0];
const user = (uid: string): Who => ({ role: 'authenticated', uid });
const ANON: Who = { role: 'anon' };
const SERVICE: Who = { role: 'service_role' };
const DENIED = /permission denied/;
const RLS = /row-level security/;
const MIGRATION = new URL('../migrations/20261204000022_rooms.sql', import.meta.url);

const TABLES = ['rooms', 'room_members', 'room_limits', 'room_rounds', 'room_results', 'room_attacks'];
/** The member calls with a valid argument list each (the code first). */
const MEMBER_FNS: readonly [string, unknown[]][] = [
  ['room_seen($1)', []],
  ['room_ready($1, $2)', [true]],
  ['room_watch($1, $2)', [true]],
  ['room_kick($1, $2)', ['00000000-0000-0000-0000-000000000000']],
  ['room_make_host($1, $2)', ['00000000-0000-0000-0000-000000000000']],
  ['room_public($1, $2)', [true]],
  ['room_lock($1, $2)', [true]],
  ['room_leave($1)', []],
  ['room_new_match($1)', []],
];
const SETTINGS = { drill: 'gridshot', durationMs: 30000, twist: null, match: 'one' };
/** Settings as the server stores them (resolveRoomSettings). */
const stored = (input: RoomSettingsInput): StoredRoomSettings => {
  const s = resolveRoomSettings(input, '2026-12-09T00:00:00.000Z');
  if (s === null || s === 'one_drill') throw new Error('bad settings');
  return s;
};
const GRID = stored({ drill: 'gridshot', durationMs: 30000, twist: null, match: 'one' });
const FT3 = stored({ drill: 'gridshot', durationMs: 30000, twist: null, match: 'ft3' });

describe('rooms', () => {
  let db: Db;
  let codes = 0;

  beforeAll(async () => {
    db = await openDb();
  }, 30_000);
  afterAll(async () => {
    await db.close();
  });
  beforeEach(async () => {
    await db.reset();
    codes = 0;
  });

  /** A fresh code of the alphabet, distinct within a test. */
  const nextCode = () => {
    const a = ROOM_CODE_ALPHABET;
    const n = codes++;
    return `${a[n % a.length]}${a[Math.floor(n / a.length) % a.length]}${a[Math.floor(n / a.length ** 2) % a.length]}A`;
  };
  /** `n` open rooms, each with `uid` as a member seen now (superuser writes). */
  const seedOpen = async (n: number, uid: string) => {
    for (let i = 0; i < n; i++) {
      const [{ id }] = await db.sql<{ id: string }>(`insert into public.rooms (code, settings) values ($1, '{}') returning id`, [nextCode()]);
      await db.sql(`insert into public.room_members (room_id, user_id) values ($1, $2)`, [id, uid]);
    }
  };
  /** A player with a profile. */
  const player = async (): Promise<string> => {
    const uid = await db.addUser();
    await db.sql(`insert into public.profiles (id, handle) values ($1, $2)`, [uid, `p${uid.replace(/-/g, '').slice(0, 15)}`]);
    return uid;
  };
  const players = (n: number) => Promise.all(Array.from({ length: n }, player));
  const svc = async (text: string, params: unknown[]) =>
    (await db.as(SERVICE, (q) => q<{ v: Record<string, string> }>(`select ${text} as v`, params)))[0].v;
  const create = (uid: string, code: string, settings: object = SETTINGS) =>
    svc(`public.room_create($1, $2, $3::jsonb)`, [uid, code, JSON.stringify(settings)]);
  const join = (uid: string, code: string) => svc(`public.room_join($1, $2)`, [uid, code]);
  /** A member call as `uid`: its answer. */
  const call = async (uid: string, fn: string, params: unknown[]) =>
    (await db.as(user(uid), (q) => q<{ v: string }>(`select public.${fn} as v`, params)))[0].v;
  /** A room made by a fresh host with `n - 1` more members joined; its id, code and members (host first). */
  const room = async (n = 1, settings: object = SETTINGS) => {
    const code = nextCode();
    const members = await players(n);
    const { id } = await create(members[0], code, settings);
    for (const m of members.slice(1)) expect(await join(m, code)).toEqual({ id });
    // PGlite's clock can give two of these calls the same now(), and the roster's tie-break is the user
    // id (random here): set the join times a second apart, in join order, and before any later join.
    for (const [i, m] of members.entries())
      await db.sql(`update public.room_members set joined_at = joined_at - make_interval(secs => $3) where room_id = $1 and user_id = $2`, [id, m, members.length - i]);
    return { id, code, members };
  };
  const member = async (roomId: string, uid: string) =>
    (await db.sql<Record<string, unknown>>(`select * from public.room_members where room_id = $1 and user_id = $2`, [roomId, uid]))[0];
  const roomRow = async (id: string) => (await db.sql<Record<string, unknown>>(`select * from public.rooms where id = $1`, [id]))[0];
  const nudges = async (id: string) =>
    (await db.sql<{ n: number }>(`select count(*)::int as n from realtime.messages where topic = $1 and event = 'nudge'`, [`room:${id}`]))[0].n;
  /** Moves `uid`'s seen_at `ms` into the past. */
  const unseen = (roomId: string, uid: string, ms: number) =>
    db.sql(`update public.room_members set seen_at = now() - make_interval(secs => $3::double precision / 1000) where room_id = $1 and user_id = $2`, [
      roomId,
      uid,
      ms,
    ]);
  /** room_peek as `uid` (a fresh player when absent). */
  const peek = async (code: string, uid?: string) => {
    const who = uid ?? (await player());
    return (await db.as(user(who), (q) => q<{ v: Record<string, unknown> | null }>(`select public.room_peek($1) as v`, [code])))[0].v;
  };
  const limits = async (uid: string, kind: string) =>
    (await db.sql<{ n: number }>(`select count(*)::int as n from public.room_limits where user_id = $1 and kind = $2`, [uid, kind]))[0].n;
  const listed = async () =>
    (await db.as(ANON, (q) => q<{ v: { code: string }[] }>(`select public.rooms_public(50) as v`)))[0].v.map((r) => r.code);

  describe('no direct table access', () => {
    it('anon and authenticated are denied every table', async () => {
      const uid = await player();
      for (const who of [ANON, user(uid)]) {
        for (const t of TABLES) {
          await expect(db.as(who, (q) => q(`select * from public.${t}`))).rejects.toThrow(DENIED);
          await expect(db.as(who, (q) => q(`insert into public.${t} default values`))).rejects.toThrow(DENIED);
          await expect(db.as(who, (q) => q(`update public.${t} set ${t === 'rooms' ? 'host' : t === 'room_rounds' ? 'twist' : t === 'room_attacks' ? 'to_id' : 'user_id'} = null`))).rejects.toThrow(DENIED);
          await expect(db.as(who, (q) => q(`delete from public.${t}`))).rejects.toThrow(DENIED);
        }
      }
    });

    it('anon is denied every member function', async () => {
      for (const [fn, args] of MEMBER_FNS) {
        await expect(db.as(ANON, (q) => q(`select public.${fn}`, ['ABCD', ...args]))).rejects.toThrow(DENIED);
      }
      await expect(db.as(ANON, (q) => q(`select public.room_topic_member('room:x')`))).rejects.toThrow(DENIED);
      await expect(db.as(ANON, (q) => q(`select public.room_peek('ABCD')`))).rejects.toThrow(DENIED);
      await expect(db.as(ANON, (q) => q(`select public.room_state('ABCD')`))).rejects.toThrow(DENIED);
    });

    it('clients are denied every service function', async () => {
      const uid = await player();
      for (const who of [ANON, user(uid)]) {
        await expect(db.as(who, (q) => q(`select public.room_create($1, 'ABCD', '{}')`, [uid]))).rejects.toThrow(DENIED);
        await expect(db.as(who, (q) => q(`select public.room_join($1, 'ABCD')`, [uid]))).rejects.toThrow(DENIED);
        await expect(db.as(who, (q) => q(`select public.room_settings($1, 'ABCD', '{}')`, [uid]))).rejects.toThrow(DENIED);
        await expect(db.as(who, (q) => q(`select public.room_start($1, 'ABCD', 1, false)`, [uid]))).rejects.toThrow(DENIED);
        await expect(db.as(who, (q) => q(`select public.room_round($1, 'ABCD')`, [uid]))).rejects.toThrow(DENIED);
        await expect(db.as(who, (q) => q(`select public.room_submit($1, $1, 1, '{}')`, [uid]))).rejects.toThrow(DENIED);
        await expect(db.as(who, (q) => q(`select public.rooms_cleanup()`))).rejects.toThrow(DENIED);
      }
      for (const who of [ANON, user(uid), SERVICE]) {
        for (const fn of ['room_close_round($1, 1)', 'room_phase($1)']) {
          await expect(db.as(who, (q) => q(`select public.${fn}`, [uid]))).rejects.toThrow(DENIED);
        }
      }
    });
  });

  describe('create', () => {
    it('writes the room with its maker as host and first member', async () => {
      const uid = await player();
      const { id } = await create(uid, 'abcd');
      const r = await roomRow(id);
      expect(r).toMatchObject({ code: 'ABCD', kind: 'custom', host: uid, public: false, locked: false, settings: SETTINGS, match: 1, closed_at: null });
      expect(await member(id, uid)).toMatchObject({ ready_at: null, watching: false, kicked: false, left_at: null });
      expect(await db.sql(`select kind from public.room_limits where user_id = $1`, [uid])).toEqual([{ kind: 'create' }]);
    });

    it('takes every symbol of the alphabet and refuses look-alikes', async () => {
      for (const ch of ROOM_CODE_ALPHABET) {
        await db.sql(`insert into public.rooms (code, settings) values ($1, '{}')`, [ch.repeat(4)]);
      }
      for (const ch of ['I', 'L', 'O', '0', '1', 'a']) {
        await expect(db.sql(`insert into public.rooms (code, settings) values ($1, '{}')`, [`${ch}AAA`])).rejects.toThrow(/check/);
      }
    });

    it('a taken code gives taken', async () => {
      const [a, b] = await players(2);
      await create(a, 'ABCD');
      expect(await create(b, 'ABCD')).toEqual({ error: 'taken' });
    });

    it(`the ${ROOMS_MADE_HOUR_MAX + 1}th create in an hour gives too_fast`, async () => {
      const uid = await player();
      for (let i = 0; i < ROOMS_MADE_HOUR_MAX; i++) {
        expect(await create(uid, nextCode())).toHaveProperty('id');
        await db.sql(`update public.rooms set closed_at = now() where host = $1`, [uid]);
      }
      expect(await create(uid, nextCode())).toEqual({ error: 'too_fast' });
      // An hour later it may make rooms again.
      await db.sql(`update public.room_limits set at = at - interval '61 minutes'`);
      expect(await create(uid, nextCode())).toHaveProperty('id');
    });

    it(`the ${ROOMS_OPEN_MAX + 1}st open room gives busy`, async () => {
      const someone = await player();
      await seedOpen(ROOMS_OPEN_MAX - 1, someone);
      await db.sql(`insert into public.rooms (code, settings, closed_at) values ($1, '{}', now())`, [nextCode()]);
      const [a, b] = await players(2);
      expect(await create(a, nextCode())).toHaveProperty('id');
      expect(await create(b, nextCode())).toEqual({ error: 'busy' });
    });

    it('a create first closes open rooms with no current member seen within 10 min, so they free the cap', async () => {
      const someone = await player();
      await seedOpen(ROOMS_OPEN_MAX, someone);
      // one room's only member was last seen 10 min 1 s ago; another's 9 min ago
      const ids = (await db.sql<{ id: string }>(`select id from public.rooms order by code limit 2`)).map((r) => r.id);
      await db.sql(`update public.room_members set seen_at = now() - make_interval(secs => $2::double precision / 1000 + 1) where room_id = $1`, [ids[0], MEMBER_STALE_MS]);
      await db.sql(`update public.room_members set seen_at = now() - interval '9 minutes' where room_id = $1`, [ids[1]]);
      const uid = await player();
      expect(await create(uid, nextCode())).toHaveProperty('id');
      expect((await roomRow(ids[0])).closed_at).not.toBeNull();
      expect((await roomRow(ids[1])).closed_at).toBeNull();
      expect(await create(await player(), nextCode())).toEqual({ error: 'busy' });
    });

    it('a player who hosts an open room gets have_room with its code', async () => {
      const uid = await player();
      expect(await create(uid, 'ABCD')).toHaveProperty('id');
      expect(await create(uid, 'WXYZ')).toEqual({ error: 'have_room', code: 'ABCD' });
      expect(await limits(uid, 'create')).toBe(1);
      // handing host on does not free them: a current member of an open room makes no other
      const other = await player();
      await join(other, 'ABCD');
      expect(await call(uid, 'room_make_host($1, $2)', ['ABCD', other])).toBe('ok');
      expect(await create(uid, 'WXYZ')).toEqual({ error: 'have_room', code: 'ABCD' });
      // nor does joining one: the joiner is a current member
      expect(await create(other, 'WXYZ')).toEqual({ error: 'have_room', code: 'ABCD' });
      // once they leave, they may
      expect(await call(uid, 'room_leave($1)', ['ABCD'])).toBe('ok');
      expect(await create(uid, 'WXYZ')).toHaveProperty('id');
    });
  });

  describe('join', () => {
    it('a rejoin is idempotent and refreshes seen', async () => {
      const { id, code, members } = await room(2);
      await unseen(id, members[1], 5000);
      expect(await join(members[1], code.toLowerCase())).toEqual({ id });
      expect(await db.sql(`select count(*)::int as n from public.room_members where room_id = $1`, [id])).toEqual([{ n: 2 }]);
      expect(Date.now() - new Date((await member(id, members[1])).seen_at as string).getTime()).toBeLessThan(4000);
    });

    it('an unknown code is not_found', async () => {
      const uid = await player();
      expect(await join(uid, 'ZZZZ')).toEqual({ error: 'not_found' });
    });

    it('kicked is refused for good', async () => {
      const { code, members } = await room(2);
      expect(await call(members[0], 'room_kick($1, $2)', [code, members[1]])).toBe('ok');
      expect(await join(members[1], code)).toEqual({ error: 'kicked' });
      await db.sql(`update public.room_members set left_at = now() - interval '1 hour'`);
      expect(await join(members[1], code)).toEqual({ error: 'kicked' });
    });

    it('a left member rejoining an unlocked room is current again, ready and watching reset', async () => {
      const { id, code, members } = await room(2);
      await call(members[1], 'room_watch($1, $2)', [code, true]);
      expect(await call(members[1], 'room_leave($1)', [code])).toBe('ok');
      expect(await join(members[1], code)).toEqual({ id });
      expect(await member(id, members[1])).toMatchObject({ left_at: null, ready_at: null, watching: false, kicked: false });
    });

    it('locked refuses a newcomer and a member who left over 10 min ago, not a recent leaver or a current member', async () => {
      const { id, code, members } = await room(4);
      const [host, current, recent, old] = members;
      await call(recent, 'room_leave($1)', [code]);
      await call(old, 'room_leave($1)', [code]);
      await db.sql(`update public.room_members set left_at = now() - make_interval(secs => $3::double precision / 1000 + 1) where room_id = $1 and user_id = $2`, [
        id,
        old,
        MEMBER_STALE_MS,
      ]);
      expect(await call(host, 'room_lock($1, $2)', [code, true])).toBe('ok');
      const newcomer = await player();
      expect(await join(newcomer, code)).toEqual({ error: 'locked' });
      expect(await join(old, code)).toEqual({ error: 'locked' });
      expect(await join(recent, code)).toEqual({ id });
      expect(await join(current, code)).toEqual({ id });
    });

    it(`the ${ROOM_MAX + 1}th member gives full`, async () => {
      const { code } = await room(ROOM_MAX);
      expect(await join(await player(), code)).toEqual({ error: 'full' });
    });

    it(`two concurrent joins at ${ROOM_MAX - 1} members make exactly ${ROOM_MAX}`, async () => {
      // PGlite is one connection, so the two joins cannot truly race here. The guard is the room row's
      // lock: a join takes it (select … for update, a RowShareLock on rooms) before it counts, so a
      // second join waits for the first to commit and then counts 8.
      const { id, code } = await room(ROOM_MAX - 1);
      const [a, b] = await players(2);
      const locks = await db.as(SERVICE, async (q) => {
        await q(`select public.room_join($1, $2)`, [a, code]);
        return q<{ mode: string }>(`select mode from pg_locks where locktype = 'relation' and relation = 'public.rooms'::regclass and pid = pg_backend_pid()`);
      });
      expect(locks.map((l) => l.mode)).toContain('RowShareLock');
      expect(await join(b, code)).toEqual({ error: 'full' });
      expect(await db.sql(`select count(*)::int as n from public.room_members where room_id = $1 and left_at is null and not kicked`, [id])).toEqual([{ n: ROOM_MAX }]);
    });

    it(`the ${ROOM_JOINS_HOUR_MAX + 1}st join attempt in an hour gives too_fast`, async () => {
      const { id, code } = await room(1);
      const uid = await player();
      for (let i = 0; i < ROOM_JOINS_HOUR_MAX; i++) expect(await join(uid, 'ZZZZ')).toEqual({ error: 'not_found' });
      // past the limit, a real code and a made-up one answer the same, and no more attempts are recorded
      expect(await join(uid, code)).toEqual({ error: 'too_fast' });
      expect(await join(uid, 'ZZZZ')).toEqual({ error: 'too_fast' });
      expect(await limits(uid, 'join')).toBe(ROOM_JOINS_HOUR_MAX);
      await db.sql(`update public.room_limits set at = at - interval '61 minutes' where user_id = $1`, [uid]);
      expect(await join(uid, code)).toEqual({ id });
    });
  });

  describe('only the host', () => {
    it('a non-host is refused; the host is not', async () => {
      const { id, code, members } = await room(3);
      const [host, other, third] = members;
      expect(await call(other, 'room_kick($1, $2)', [code, third])).toBe('not_host');
      expect(await call(other, 'room_make_host($1, $2)', [code, other])).toBe('not_host');
      expect(await call(other, 'room_public($1, $2)', [code, true])).toBe('not_host');
      expect(await call(other, 'room_lock($1, $2)', [code, true])).toBe('not_host');
      expect(await roomRow(id)).toMatchObject({ host, public: false, locked: false });

      expect(await call(host, 'room_public($1, $2)', [code, true])).toBe('ok');
      expect(await call(host, 'room_lock($1, $2)', [code, true])).toBe('ok');
      expect(await roomRow(id)).toMatchObject({ public: true, locked: true });
      expect(await call(host, 'room_kick($1, $2)', [code, host])).toBe('busy');
      expect(await call(host, 'room_kick($1, $2)', [code, third])).toBe('ok');
      expect(await member(id, third)).toMatchObject({ kicked: true });
      expect(await call(host, 'room_make_host($1, $2)', [code, third])).toBe('not_member');
      expect(await call(host, 'room_make_host($1, $2)', [code, other])).toBe('ok');
      expect(await roomRow(id)).toMatchObject({ host: other });
      expect(await call(host, 'room_lock($1, $2)', [code, false])).toBe('not_host');
    });
  });

  it('a stranger acts on nothing and learns nothing: not_found from every member call, for a real code and a made-up one alike', async () => {
    const { id, code, members } = await room(2);
    const stranger = await player();
    for (const [fn, args] of MEMBER_FNS) {
      expect(await call(stranger, fn, [code, ...args])).toBe('not_found');
      expect(await call(stranger, fn, ['ZZZZ', ...args])).toBe('not_found');
    }
    expect(await roomRow(id)).toMatchObject({ host: members[0], public: false, locked: false, closed_at: null });
    expect(await nudges(id)).toBe(1); // the second member's join
  });

  it("a stranger's member call takes no lock on the room's row; a member's takes it", async () => {
    const { code, members } = await room(2);
    const stranger = await player();
    const rowLocks = (uid: string) =>
      db.as(user(uid), async (q) => {
        const [a] = await q<{ v: string }>(`select public.room_seen($1) as v`, [code]);
        const locks = await q<{ mode: string }>(`select mode from pg_locks where locktype = 'relation' and relation = 'public.rooms'::regclass and pid = pg_backend_pid()`);
        return { answer: a.v, modes: locks.map((l) => l.mode) };
      });
    const s = await rowLocks(stranger);
    expect(s.answer).toBe('not_found');
    expect(s.modes).not.toContain('RowShareLock');
    const m = await rowLocks(members[1]);
    expect(m.answer).toBe('ok');
    expect(m.modes).toContain('RowShareLock');
  });

  it('a left member and a kicked member, who know the code, still get not_member', async () => {
    const { id, code, members } = await room(3);
    const [host, left, kicked] = members;
    expect(await call(left, 'room_leave($1)', [code])).toBe('ok');
    expect(await call(host, 'room_kick($1, $2)', [code, kicked])).toBe('ok');
    const before = await nudges(id);
    for (const [fn, args] of MEMBER_FNS) {
      expect(await call(left, fn, [code, ...args])).toBe('not_member');
      expect(await call(kicked, fn, [code, ...args])).toBe('not_member');
    }
    expect(await nudges(id)).toBe(before);
  });

  it('a banned caller gets banned', async () => {
    const { code, members } = await room(2);
    await db.sql(`update public.profiles set banned = true where id = $1`, [members[1]]);
    for (const [fn, args] of MEMBER_FNS) expect(await call(members[1], fn, [code, ...args])).toBe('banned');
    const noProfile = await db.addUser();
    expect(await call(noProfile, 'room_seen($1)', [code])).toBe('banned');
  });

  it('every member call marks its caller seen', async () => {
    const { id, code, members } = await room(2);
    await unseen(id, members[1], 30_000);
    expect(await call(members[1], 'room_ready($1, $2)', [code, true])).toBe('ok');
    const m = await member(id, members[1]);
    expect(Date.now() - new Date(m.seen_at as string).getTime()).toBeLessThan(4000);
    expect(m.ready_at).not.toBeNull();
    expect(await call(members[1], 'room_watch($1, $2)', [code, true])).toBe('ok');
    expect(await member(id, members[1])).toMatchObject({ watching: true, ready_at: null });
  });

  describe('tidy', () => {
    it(`a host unseen for ${HOST_AWAY_MS / 1000 + 1} s hands host to the earliest-joined present member`, async () => {
      const { id, code, members } = await room(4);
      const [host, away, present, caller] = members;
      await unseen(id, host, HOST_AWAY_MS + 1000);
      await unseen(id, away, HOST_AWAY_MS + 1000);
      expect(await call(caller, 'room_seen($1)', [code])).toBe('ok');
      expect(await roomRow(id)).toMatchObject({ host: present });
      // host unseen for less than HOST_AWAY_MS keeps it
      await unseen(id, present, HOST_AWAY_MS - 5000);
      await call(caller, 'room_seen($1)', [code]);
      expect(await roomRow(id)).toMatchObject({ host: present });
    });

    it(`a member unseen for ${MEMBER_STALE_MS / 60000} min 1 s is left`, async () => {
      const { id, code, members } = await room(3);
      await unseen(id, members[1], MEMBER_STALE_MS + 1000);
      await unseen(id, members[2], MEMBER_STALE_MS - 5000);
      await call(members[0], 'room_seen($1)', [code]);
      expect((await member(id, members[1])).left_at).not.toBeNull();
      expect((await member(id, members[2])).left_at).toBeNull();
    });

    it('a banned member is left', async () => {
      const { id, code, members } = await room(2);
      await db.sql(`update public.profiles set banned = true where id = $1`, [members[1]]);
      await call(members[0], 'room_seen($1)', [code]);
      expect((await member(id, members[1])).left_at).not.toBeNull();
    });

    it('a host who leaves hands host on at once; the last leave closes the room, and its code can be made again', async () => {
      const { id, code, members } = await room(2);
      expect(await call(members[0], 'room_leave($1)', [code])).toBe('ok');
      expect(await roomRow(id)).toMatchObject({ host: members[1], closed_at: null });
      expect(await call(members[1], 'room_leave($1)', [code])).toBe('ok');
      expect((await roomRow(id)).closed_at).not.toBeNull();
      expect(await join(members[1], code)).toEqual({ error: 'not_found' });
      const again = await create(members[1], code);
      expect(again).toHaveProperty('id');
      expect(again.id).not.toBe(id);
    });

    it('a deleted host hands host on', async () => {
      const { id, code, members } = await room(2);
      await db.sql(`delete from auth.users where id = $1`, [members[0]]);
      expect(await roomRow(id)).toMatchObject({ host: null });
      await call(members[1], 'room_seen($1)', [code]);
      expect(await roomRow(id)).toMatchObject({ host: members[1] });
    });
  });

  describe('nudges', () => {
    it('each state change writes exactly one nudge on room:<id>; room_seen alone and a read write none', async () => {
      const { id, code, members } = await room(3);
      const [host, a, b] = members;
      await db.sql(`truncate realtime.messages`);
      const steps: [string, string, unknown[]][] = [
        [a, 'room_ready($1, $2)', [true]],
        [a, 'room_watch($1, $2)', [true]],
        [host, 'room_public($1, $2)', [true]],
        [host, 'room_lock($1, $2)', [true]],
        [host, 'room_make_host($1, $2)', [a]],
        [a, 'room_kick($1, $2)', [b]],
        [host, 'room_leave($1)', []],
      ];
      let want = 0;
      for (const [who, fn, args] of steps) {
        expect(await call(who, fn, [code, ...args])).toBe('ok');
        expect([fn, await nudges(id)]).toEqual([fn, ++want]);
      }
      expect(await join(host, code)).toEqual({ id });
      expect(await nudges(id)).toBe(++want);
      expect(await call(a, 'room_seen($1)', [code])).toBe('ok');
      await peek(code);
      await listed();
      expect(await nudges(id)).toBe(want);
      const rows = await db.sql<Record<string, unknown>>(`select topic, extension, event, private, payload from realtime.messages`);
      for (const r of rows) {
        expect(r).toMatchObject({ topic: `room:${id}`, extension: 'broadcast', event: 'nudge', private: true });
        expect(typeof (r.payload as { v: unknown }).v).toBe('number');
      }
    });

    it('room_seen nudges when its tidy changed something', async () => {
      const { id, code, members } = await room(2);
      await db.sql(`truncate realtime.messages`);
      await unseen(id, members[1], MEMBER_STALE_MS + 1000);
      await call(members[0], 'room_seen($1)', [code]);
      expect(await nudges(id)).toBe(1);
    });

    it('a failed send never fails the write', async () => {
      const { id, code, members } = await room(2);
      const v = await db.as(user(members[1]), async (q) => {
        await q(`select set_config('realtime.fail_send', 'on', true)`);
        return (await q<{ v: string }>(`select public.room_ready($1, true) as v`, [code]))[0].v;
      });
      expect(v).toBe('ok');
      expect((await member(id, members[1])).ready_at).not.toBeNull();
    });
  });

  describe('channel policies', () => {
    /** As `who` with realtime.topic set: the broadcast rows it sees, and whether its insert landed. */
    const onTopic = async (who: Who, topic: string, extension = 'broadcast') => {
      const seen = await db
        .as(who, async (q) => {
          await q(`select set_config('realtime.topic', $1, true)`, [topic]);
          return (await q<{ n: number }>(`select count(*)::int as n from realtime.messages where topic = $1`, [topic]))[0].n;
        })
        .catch((e: Error) => e.message);
      const sent = await db
        .as(who, async (q) => {
          await q(`select set_config('realtime.topic', $1, true)`, [topic]);
          await q(`insert into realtime.messages (topic, extension, payload, event, private) values ($1, $2, '{}', 'live', true)`, [topic, extension]);
          return true;
        })
        .catch((e: Error) => e.message);
      return { seen, sent };
    };

    it('a current member of an open room receives and sends; no one else does', async () => {
      const { id, code, members } = await room(4);
      const [host, a, kicked, left] = members;
      const topic = `room:${id}`;
      await call(host, 'room_kick($1, $2)', [code, kicked]);
      await call(left, 'room_leave($1)', [code]);
      await db.sql(`insert into realtime.messages (topic, extension, payload, event, private) values ($1, 'postgres_changes', '{}', 'x', true)`, [topic]);
      const all = await nudges(id);

      const mine = await onTopic(user(a), topic);
      expect(mine).toEqual({ seen: all, sent: true });
      expect(await db.as(user(a), async (q) => {
        await q(`select set_config('realtime.topic', $1, true)`, [topic]);
        return (await q<{ v: boolean }>(`select public.room_topic_member($1) as v`, [topic]))[0].v;
      })).toBe(true);

      const stranger = await player();
      for (const who of [user(stranger), user(kicked), user(left)]) {
        const r = await onTopic(who, topic);
        expect(r.seen).toBe(0);
        expect(r.sent).toMatch(RLS);
      }
      const anon = await onTopic(ANON, topic);
      expect(anon.seen).toMatch(DENIED);
      expect(anon.sent).toMatch(DENIED);

      // A postgres_changes row is refused even for a member.
      expect((await onTopic(user(a), topic, 'postgres_changes')).sent).toMatch(RLS);
      // A topic not of this room's shape is nothing.
      for (const t of ['room:nope', `room:${id}x`, id, '']) expect((await onTopic(user(a), t)).sent).toMatch(RLS);

      // A closed room's members are no one.
      await db.sql(`update public.rooms set closed_at = now() where id = $1`, [id]);
      const closed = await onTopic(user(a), topic);
      expect(closed.seen).toBe(0);
      expect(closed.sent).toMatch(RLS);
    });

    it('the migration never enables RLS on realtime.messages', () => {
      expect(readFileSync(MIGRATION, 'utf8')).not.toMatch(/alter\s+table\s+realtime\.messages/i);
    });
  });

  describe('the hourly limits are serialised per player', () => {
    /** The two-key advisory locks this backend holds on (`name`, `uid`). */
    const held = (q: (text: string, params?: unknown[]) => Promise<{ n: number }[]>, name: string, uid: string) =>
      q(
        `select count(*)::int as n from pg_locks where locktype = 'advisory' and pid = pg_backend_pid() and objsubid = 2
           and classid = (hashtext($1)::bigint & 4294967295)::oid and objid = (hashtext($2)::bigint & 4294967295)::oid`,
        [name, uid],
      );

    it('a peek takes the player\'s room_peek lock before counting', async () => {
      const uid = await player();
      const n = await db.as(user(uid), async (q) => {
        await q(`select public.room_peek('ZZZZ')`);
        return held(q, 'room_peek', uid);
      });
      expect(n).toEqual([{ n: 1 }]);
    });

    it('a join takes the player\'s room_join lock before counting, even past the limit', async () => {
      const uid = await player();
      const n = await db.as(SERVICE, async (q) => {
        await q(`select public.room_join($1, 'ZZZZ')`, [uid]);
        return held(q, 'room_join', uid);
      });
      expect(n).toEqual([{ n: 1 }]);
      await db.sql(`insert into public.room_limits (user_id, kind) select $1, 'join' from generate_series(1, $2::int)`, [uid, ROOM_JOINS_HOUR_MAX]);
      const past = await db.as(SERVICE, async (q) => {
        const [{ v }] = await q<{ v: unknown }>(`select public.room_join($1, 'ZZZZ') as v`, [uid]);
        return { v, locks: await held(q, 'room_join', uid) };
      });
      expect(past).toEqual({ v: { error: 'too_fast' }, locks: [{ n: 1 }] });
    });
  });

  describe('peek and the public list', () => {
    it('lists open, public, unlocked rooms that are not full, newest first', async () => {
      const priv = await room(1);
      const locked = await room(1);
      const full = await room(ROOM_MAX);
      const open = await room(2);
      const newer = await room(1);
      for (const r of [locked, full, open, newer]) await call(r.members[0], 'room_public($1, $2)', [r.code, true]);
      await call(locked.members[0], 'room_lock($1, $2)', [locked.code, true]);
      await db.sql(`update public.rooms set created_at = now() + interval '1 second' where id = $1`, [newer.id]);
      expect(await listed()).toEqual([newer.code, open.code]);
      expect(priv.code).toBeTruthy();
      // the limit is held to 1..50
      expect(await db.as(ANON, (q) => q<{ v: unknown[] }>(`select public.rooms_public(0) as v`))).toEqual([{ v: [expect.anything()] }]);
      expect((await db.as(ANON, (q) => q<{ v: unknown[] }>(`select public.rooms_public(null) as v`)))[0].v).toHaveLength(2);
    });

    it('lists a public room only while a current member has been seen within HOST_AWAY_MS; the peek still counts everyone', async () => {
      const gone = await room(1);
      const here = await room(1);
      const mixed = await room(2);
      for (const r of [gone, here, mixed]) await call(r.members[0], 'room_public($1, $2)', [r.code, true]);
      await unseen(gone.id, gone.members[0], 61_000);
      await unseen(here.id, here.members[0], 59_000);
      await unseen(mixed.id, mixed.members[0], 61_000);
      expect((await listed()).sort()).toEqual([here.code, mixed.code].sort());
      await unseen(mixed.id, mixed.members[1], 61_000);
      expect(await listed()).toEqual([here.code]);
      expect(await peek(mixed.code)).toMatchObject({ players: 2 });
    });

    it(`past ${ROOM_PEEKS_HOUR_MAX} peeks an hour, a real code and a made-up one both answer too_fast`, async () => {
      const { code } = await room(1);
      const uid = await player();
      await db.sql(`insert into public.room_limits (user_id, kind) select $1, 'peek' from generate_series(1, $2::int - 1)`, [uid, ROOM_PEEKS_HOUR_MAX]);
      expect(await peek(code, uid)).toMatchObject({ code });
      expect(await peek(code, uid)).toEqual({ error: 'too_fast' });
      expect(await peek('ZZZZ', uid)).toEqual({ error: 'too_fast' });
      expect(await limits(uid, 'peek')).toBe(ROOM_PEEKS_HOUR_MAX);
      await db.sql(`update public.room_limits set at = at - interval '61 minutes' where user_id = $1`, [uid]);
      expect(await peek('ZZZZ', uid)).toBeNull();
    });

    it('peek shows the public facts without members; a closed room is null', async () => {
      const { id, code } = await room(3);
      expect(await peek(code.toLowerCase())).toEqual({ code, settings: SETTINGS, players: 3, phase: 'lobby', public: false, locked: false });
      expect(await peek('ZZZZ')).toBeNull();
      await db.sql(`update public.rooms set closed_at = now() where id = $1`, [id]);
      expect(await peek(code)).toBeNull();
      expect(await listed()).toEqual([]);
    });
  });

  // Part 2: rounds, results, the lazy close, placement, matches and cleanup ----------------------

  describe('rounds', () => {
    type Json = Record<string, unknown>;
    type Result = { status: string; reason?: string | null; score?: number; hits?: number; shots?: number; accuracy?: number };
    const OK = (score: number): Result => ({ status: 'ok', reason: null, score, hits: 10, shots: 12, accuracy: 10 / 12 });
    const VOID: Result = { status: 'void', reason: 'replay', score: 0, hits: 0, shots: 0, accuracy: 0 };

    const svcJson = async (text: string, params: unknown[]) =>
      (await db.as(SERVICE, (q) => q<{ v: Json | null }>(`select ${text} as v`, params)))[0].v;
    const start = (uid: string, code: string, force = false, seed = 7) =>
      svcJson(`public.room_start($1, $2, $3, $4)`, [uid, code, seed, force]) as Promise<Json>;
    const settingsOf = (uid: string, code: string, s: object) =>
      svc(`public.room_settings($1, $2, $3::jsonb)`, [uid, code, JSON.stringify(s)]) as unknown as Promise<string>;
    const roundOf = (uid: string, code: string) => svcJson(`public.room_round($1, $2)`, [uid, code]);
    const submit = (uid: string, roomId: string, round: number, r: Result) =>
      svcJson(`public.room_submit($1, $2, $3, $4::jsonb)`, [uid, roomId, round, JSON.stringify(r)]) as Promise<Json>;
    const state = async (uid: string, code: string) =>
      (await db.as(user(uid), (q) => q<{ v: Json | null }>(`select public.room_state($1) as v`, [code])))[0].v;
    const ready = async (uid: string, code: string, on = true) => expect(await call(uid, 'room_ready($1, $2)', [code, on])).toBe('ok');
    const phase = async (id: string) => (await db.sql<{ v: string }>(`select public.room_phase($1) as v`, [id]))[0].v;
    const roundRow = async (id: string, n: number) =>
      (await db.sql<Json>(`select * from public.room_rounds where room_id = $1 and round = $2`, [id, n]))[0];
    const resultsOf = async (id: string, n: number) =>
      db.sql<{ user_id: string; status: string; place: number | null; points: number | null; reason: string | null }>(
        `select user_id, status, place, points, reason from public.room_results where room_id = $1 and round = $2 order by user_id`,
        [id, n],
      );
    /** Moves round `n` past its deadline. */
    const overdue = (id: string, n: number) =>
      db.sql(`update public.room_rounds set go_at = now() - interval '60 seconds', deadline = now() - interval '1 second' where room_id = $1 and round = $2`, [id, n]);
    /** A room of `n` with stored settings and everyone ready; its first round started (roster: all). */
    const playing = async (n: number, settings: StoredRoomSettings = GRID) => {
      const r = await room(n, settings);
      for (const m of r.members) await ready(m, r.code);
      const s = await start(r.members[0], r.code);
      expect(s).toMatchObject({ round: 1 });
      return r;
    };
    const ms = (v: unknown) => new Date(v as string).getTime();

    describe('placement and phase on the SQL rule', () => {
      /** Users whose ids sort as their names do (so tie order is checked too). */
      const usersFor = async (names: readonly string[]) => {
        const sorted = [...new Set(names)].sort();
        const ids = new Map(sorted.map((n, i) => [n, `00000000-0000-4000-8000-${String(i + 1).padStart(12, '0')}`]));
        for (const id of ids.values()) await db.sql(`insert into auth.users (id) values ($1)`, [id]);
        return ids;
      };
      const seedRound = async (roomId: string, round: number, match: number, roster: string[]) =>
        db.sql(
          `insert into public.room_rounds (room_id, round, match, config, seed, go_at, deadline, roster)
           values ($1, $2, $3, '{}', 1, now() - interval '30 seconds', now() + interval '60 seconds', $4::uuid[])`,
          [roomId, round, match, roster],
        );
      const seedResult = (roomId: string, round: number, uid: string, status: string, score: number) =>
        db.sql(`insert into public.room_results (room_id, round, user_id, status, score, hits, shots, accuracy) values ($1, $2, $3, $4, $5, 0, 0, 0)`, [
          roomId,
          round,
          uid,
          status,
          score,
        ]);
      /** A padded roster: the players, then ids of no user up to `size` (they count, and get no dnf). */
      const rosterOf = (ids: string[], size: number) => [
        ...ids,
        ...Array.from({ length: size - ids.length }, (_, i) => `ffffffff-0000-4000-8000-${String(i).padStart(12, '0')}`),
      ];

      for (const c of PLACE_CASES) {
        it(`PLACE_CASES on the SQL rule: ${c.name}`, async () => {
          const ids = await usersFor(c.rows.map((r) => r.userId));
          const names = new Map([...ids].map(([n, id]) => [id, n]));
          const [{ id }] = await db.sql<{ id: string }>(`insert into public.rooms (code, settings) values ('ABCD', '{}') returning id`);
          await seedRound(id, 1, 1, rosterOf([...ids.values()], c.rosterSize));
          for (const r of c.rows) await seedResult(id, 1, ids.get(r.userId)!, r.status, r.score);
          await db.sql(`select public.room_close_round($1, 1)`, [id]);
          const got = await db.sql<{ user_id: string; status: string; score: number; place: number; points: number }>(
            `select user_id, status, score, place, points from public.room_results where room_id = $1 order by place, user_id`,
            [id],
          );
          expect(got.map((g): Placed => ({ userId: names.get(g.user_id)!, status: g.status as Placed['status'], score: g.score, place: g.place, points: g.points }))).toEqual(c.want);
          expect((await roundRow(id, 1)).closed_at).not.toBeNull();
        });
      }

      for (const c of MATCH_CASES) {
        it(`MATCH_CASES and phase on the SQL rule: ${c.name}`, async () => {
          const all = [...c.members, ...c.rounds.flatMap((r) => r.rows.map((x) => x.userId))];
          const ids = await usersFor(all);
          const [{ id }] = await db.sql<{ id: string }>(`insert into public.rooms (code, settings) values ('ABCD', $1) returning id`, [
            JSON.stringify({ ...SETTINGS, match: c.match }),
          ]);
          for (const [name, uid] of ids) {
            const current = c.members.includes(name);
            await db.sql(`insert into public.room_members (room_id, user_id, left_at) values ($1, $2, $3)`, [id, uid, current ? null : new Date().toISOString()]);
          }
          expect(await phase(id)).toBe('lobby');
          const placed: (Placed & { userId: string })[] = [];
          for (const [i, r] of c.rounds.entries()) {
            const roster = rosterOf(r.rows.map((x) => ids.get(x.userId)!), r.rosterSize);
            await seedRound(id, i + 1, 1, roster);
            for (const x of r.rows) await seedResult(id, i + 1, ids.get(x.userId)!, x.status, x.score);
            expect(await phase(id)).toBe('round');
            await db.sql(`select public.room_close_round($1, $2)`, [id, i + 1]);
            const rows = await db.sql<{ user_id: string; status: string; score: number; place: number; points: number }>(
              `select user_id, status, score, place, points from public.room_results where room_id = $1 and round = $2`,
              [id, i + 1],
            );
            const names = new Map([...ids].map(([n, u]) => [u, n]));
            for (const g of rows) placed.push({ userId: names.get(g.user_id)!, status: g.status as Placed['status'], score: g.score, place: g.place, points: g.points });
          }
          const standings = standingsOf(placed, c.members);
          expect(standings).toEqual(c.want.standings);
          const want = phaseOf(c.match, c.rounds.map(() => ({ closed: true })), standings);
          expect(want).toBe(c.want.over ? 'over' : 'between');
          expect(await phase(id)).toBe(want);
          // a new match has no rounds yet
          await db.sql(`update public.rooms set match = 2 where id = $1`, [id]);
          expect(await phase(id)).toBe('lobby');
        });
      }
    });

    describe('start', () => {
      it('only the host; need 2; every present non-watching member ready', async () => {
        const solo = await room(1, GRID);
        await ready(solo.members[0], solo.code);
        expect(await start(solo.members[0], solo.code)).toEqual({ error: 'need_2' });

        const { id, code, members } = await room(3, GRID);
        const [host, a, b] = members;
        await ready(host, code);
        await ready(a, code);
        expect(await start(a, code)).toEqual({ error: 'not_host' });
        // A non-member learns nothing about the code: not_found, as for a code with no room.
        expect(await start(await player(), code)).toEqual({ error: 'not_found' });
        expect(await start(host, 'ZZZZ')).toEqual({ error: 'not_found' });
        expect(await start(host, code)).toEqual({ error: 'not_ready' });
        // a watcher does not block, and is not on the roster
        expect(await call(b, 'room_watch($1, $2)', [code, true])).toBe('ok');
        expect(await start(host, code)).toMatchObject({ round: 1 });
        expect((await roundRow(id, 1)).roster).toEqual([host, a]);
      });

      it(`a member unseen for ${PRESENT_MS / 1000 + 1} s is neither on the roster nor blocking`, async () => {
        const { id, code, members } = await room(3, GRID);
        const [host, a, b] = members;
        await ready(host, code);
        await ready(a, code);
        await unseen(id, b, PRESENT_MS + 1000);
        expect(await start(host, code)).toMatchObject({ round: 1 });
        expect((await roundRow(id, 1)).roster).toEqual([host, a]);
      });

      it(`start anyway needs 2 ready, the second for ${START_ANYWAY_MS / 1000} s; the roster is the ready ones`, async () => {
        const { id, code, members } = await room(3, GRID);
        const [host, a] = members;
        await ready(host, code);
        expect(await start(host, code, true)).toEqual({ error: 'not_ready' });
        await ready(a, code);
        expect(await start(host, code, true)).toEqual({ error: 'not_ready' });
        await db.sql(`update public.room_members set ready_at = now() - make_interval(secs => $3::double precision / 1000 + 1) where room_id = $1 and user_id = $2`, [
          id,
          host,
          START_ANYWAY_MS,
        ]);
        await db.sql(`update public.room_members set ready_at = now() - make_interval(secs => $3::double precision / 1000 - 2) where room_id = $1 and user_id = $2`, [
          id,
          a,
          START_ANYWAY_MS,
        ]);
        expect(await start(host, code, true)).toEqual({ error: 'not_ready' });
        await db.sql(`update public.room_members set ready_at = now() - make_interval(secs => $2::double precision / 1000 + 1) where room_id = $1 and ready_at is not null`, [
          id,
          START_ANYWAY_MS,
        ]);
        expect(await start(host, code)).toEqual({ error: 'not_ready' });
        expect(await start(host, code, true)).toMatchObject({ round: 1 });
        expect((await roundRow(id, 1)).roster).toEqual([host, a]);
      });

      it('writes the round from the settings, clears ready and nudges once; a second start is busy', async () => {
        const settings = stored({ drill: 'gridshot', durationMs: 30000, twist: 'tiny', match: 'one' });
        const { id, code, members } = await room(2, settings);
        for (const m of members) await ready(m, code);
        await db.sql(`truncate realtime.messages`);
        const before = Date.now();
        const s = await start(members[0], code, false, 4294967295);
        expect(s).toEqual({ round: 1, go_at: expect.any(Number) });
        expect(Math.abs((s.go_at as number) - (before + ROUND_LEAD_MS))).toBeLessThan(2000);
        const r = await roundRow(id, 1);
        expect(r).toMatchObject({ round: 1, match: 1, config: settings.config, seed: 4294967295, twist: 'tiny', closed_at: null, roster: members });
        expect(ms(r.go_at)).toBe(s.go_at);
        expect(ms(r.deadline) - ms(r.go_at)).toBe(30000 + ROUND_GRACE_MS);
        expect(await db.sql(`select ready_at from public.room_members where room_id = $1`, [id])).toEqual([{ ready_at: null }, { ready_at: null }]);
        expect(await nudges(id)).toBe(1);
        expect(await start(members[0], code)).toEqual({ error: 'busy' });
        expect(await phase(id)).toBe('round');
      });

      it('a clusters round has its time cap for a length', async () => {
        const { id, code, members } = await room(2, stored({ drill: 'clusters', durationMs: 30000, twist: null, match: 'one' }));
        for (const m of members) await ready(m, code);
        expect(await start(members[0], code)).toMatchObject({ round: 1 });
        const r = await roundRow(id, 1);
        expect(ms(r.deadline) - ms(r.go_at)).toBe(CLUSTERS_CAP_MS + ROUND_GRACE_MS);
        expect(r.twist).toBeNull();
      });
    });

    describe('between rounds', () => {
      it('next round needs no ready, and a member who stopped watching plays it', async () => {
        const { id, code, members } = await room(3, FT3);
        const [host, a, c] = members;
        expect(await call(c, 'room_watch($1, $2)', [code, true])).toBe('ok');
        await ready(host, code);
        await ready(a, code);
        expect(await start(host, code)).toMatchObject({ round: 1 });
        await submit(host, id, 1, OK(500));
        await submit(a, id, 1, OK(300));
        expect(await phase(id)).toBe('between');
        expect(await call(c, 'room_watch($1, $2)', [code, false])).toBe('ok');
        expect(await start(host, code)).toMatchObject({ round: 2 });
        expect((await roundRow(id, 2)).roster).toEqual([host, a, c]);
      });

      it('one present player is need_2; end match is allowed (no winner) and the room is in the lobby', async () => {
        const { id, code, members } = await playing(2, FT3);
        const [host, a] = members;
        await submit(host, id, 1, OK(500));
        await submit(a, id, 1, OK(300));
        expect(await phase(id)).toBe('between');
        expect(await call(a, 'room_new_match($1)', [code])).toBe('not_host');
        await unseen(id, a, PRESENT_MS + 1000);
        expect(await start(host, code)).toEqual({ error: 'need_2' });
        expect(await call(host, 'room_new_match($1)', [code])).toBe('ok');
        expect(await roomRow(id)).toMatchObject({ match: 2 });
        expect(await phase(id)).toBe('lobby');
      });

      it('the host ends a match between rounds whoever is present (owner), never during a round', async () => {
        const { id, code, members } = await playing(2, FT3);
        const [host, a] = members;
        expect(await call(host, 'room_new_match($1)', [code])).toBe('busy');
        await submit(host, id, 1, OK(300));
        await submit(a, id, 1, OK(300));
        expect(await phase(id)).toBe('between');
        await db.sql(`truncate realtime.messages`);
        expect(await call(host, 'room_new_match($1)', [code])).toBe('ok');
        expect(await nudges(id)).toBe(1);
        expect(await roomRow(id)).toMatchObject({ match: 2 });
        expect(await phase(id)).toBe('lobby');
      });

      it('after over, start is over; rematch returns the room to the lobby with ready cleared', async () => {
        const { id, code, members } = await playing(2);
        const [host, a] = members;
        expect(await call(host, 'room_new_match($1)', [code])).toBe('busy');
        await submit(host, id, 1, OK(500));
        await submit(a, id, 1, OK(300));
        expect(await phase(id)).toBe('over');
        await ready(a, code);
        expect(await start(host, code)).toEqual({ error: 'over' });
        await db.sql(`truncate realtime.messages`);
        expect(await call(host, 'room_new_match($1)', [code])).toBe('ok');
        expect(await nudges(id)).toBe(1);
        expect(await roomRow(id)).toMatchObject({ match: 2 });
        expect(await phase(id)).toBe('lobby');
        expect((await member(id, a)).ready_at).toBeNull();
        expect(await state(host, code)).toMatchObject({ phase: 'lobby', match: 2, round: null, results: [] });
        // the next match starts with the ready rule again, round numbers go on
        expect(await start(host, code)).toEqual({ error: 'not_ready' });
        for (const m of members) await ready(m, code);
        expect(await start(host, code)).toMatchObject({ round: 2 });
        expect(await roundRow(id, 2)).toMatchObject({ match: 2 });
      });
    });

    it('the seed goes only to the roster, and only once the round exists', async () => {
      const { code, members } = await room(3, GRID);
      const [host, a, w] = members;
      expect(await call(w, 'room_watch($1, $2)', [code, true])).toBe('ok');
      await ready(host, code);
      await ready(a, code);
      expect(await state(host, code)).toMatchObject({ round: null });
      await start(host, code, false, 123456);
      expect(((await state(w, code))!.round as Json).seed).toBeNull();
      expect(((await state(a, code))!.round as Json).seed).toBe(123456);
      expect(((await state(host, code))!.round as Json).seed).toBe(123456);
      expect(await roundOf(w, code)).toMatchObject({ seed: 123456, mine: null }); // the server's read (the submit route checks the roster)
    });

    describe('submit and close', () => {
      it('one result each: a second submit gives the first; the last result closes the round with one nudge', async () => {
        const { id, code, members } = await playing(3);
        const [host, a, b] = members;
        await db.sql(`truncate realtime.messages`);
        expect(await submit(a, id, 1, OK(400))).toEqual({ fresh: true, result: OK(400) });
        expect(await submit(a, id, 1, OK(999))).toEqual({ fresh: false, result: OK(400) });
        expect(await submit(host, id, 1, VOID)).toEqual({ fresh: true, result: VOID });
        expect(await nudges(id)).toBe(0);
        expect((await roundRow(id, 1)).closed_at).toBeNull();
        expect(await submit(b, id, 1, OK(400))).toMatchObject({ fresh: true });
        expect((await roundRow(id, 1)).closed_at).not.toBeNull();
        expect(await nudges(id)).toBe(1);
        expect((await resultsOf(id, 1)).map((r) => [r.user_id, r.status, r.place, r.points])).toEqual(
          [
            [host, 'void', 3, 0],
            [a, 'ok', 1, 2],
            [b, 'ok', 1, 2],
          ].sort((x, y) => ((x[0] as string) < (y[0] as string) ? -1 : 1)),
        );
        // the last submitter's retry after its own submission closed the round: done, with its stored status
        expect(await roundOf(b, code)).toMatchObject({ round: 1, closed: true, mine: 'ok' });
        expect(await submit(b, id, 1, OK(1))).toEqual({ fresh: false, result: OK(400) });
        expect(await nudges(id)).toBe(1);
      });

      it('no result for a round that is not there, or from a player not on its roster', async () => {
        const { id, code, members } = await room(3, GRID);
        const [host, a, w] = members;
        await call(w, 'room_watch($1, $2)', [code, true]);
        await ready(host, code);
        await ready(a, code);
        await start(host, code);
        expect(await submit(w, id, 1, OK(1))).toEqual({ error: 'no_round' });
        expect(await submit(host, id, 2, OK(1))).toEqual({ error: 'no_round' });
        expect(await submit(host, crypto.randomUUID(), 1, OK(1))).toEqual({ error: 'no_round' });
        expect(await db.sql(`select count(*)::int as n from public.room_results`)).toEqual([{ n: 0 }]);
        expect(await roundOf(await player(), code)).toBeNull();
        expect(await roundOf(host, 'ZZZZ')).toBeNull();
      });

      it('an overdue round closes on the next room_state, the missing players dnf', async () => {
        const { id, code, members } = await playing(3);
        const [host, a, b] = members;
        await submit(a, id, 1, OK(250));
        await overdue(id, 1);
        await db.sql(`truncate realtime.messages`);
        const s = (await state(host, code))!;
        expect(s.phase).toBe('over');
        expect((s.round as Json).closed).toBe(true);
        expect(await nudges(id)).toBe(1);
        const rows = await resultsOf(id, 1);
        expect(Object.fromEntries(rows.map((r) => [r.user_id, [r.status, r.place, r.points]]))).toEqual({
          [host]: ['dnf', 2, 0],
          [a]: ['ok', 1, 2],
          [b]: ['dnf', 2, 0],
        });
        // a late submit gets the stored dnf
        expect(await submit(b, id, 1, OK(999))).toMatchObject({ fresh: false, result: { status: 'dnf' } });
        expect(await roundOf(b, code)).toMatchObject({ closed: true, mine: 'dnf' });
      });

      it('an overdue round closes on room_round and on a submit too', async () => {
        const one = await playing(2);
        await overdue(one.id, 1);
        expect(await roundOf(one.members[0], one.code)).toMatchObject({ closed: true, mine: 'dnf' });
        const two = await playing(2);
        await overdue(two.id, 1);
        expect(await submit(two.members[0], two.id, 1, OK(5))).toMatchObject({ fresh: true });
        expect((await roundRow(two.id, 1)).closed_at).not.toBeNull();
        expect((await resultsOf(two.id, 1)).find((r) => r.user_id === two.members[1])).toMatchObject({ status: 'dnf' });
      });

      it('close is idempotent: two calls, one nudge, places unchanged', async () => {
        const { id } = await playing(2);
        await overdue(id, 1);
        await db.sql(`truncate realtime.messages`);
        await db.sql(`select public.room_close_round($1, 1)`, [id]);
        const first = await resultsOf(id, 1);
        await db.sql(`select public.room_close_round($1, 1)`, [id]);
        expect(await nudges(id)).toBe(1);
        expect(await resultsOf(id, 1)).toEqual(first);
        // a round not yet due and not complete stays open
        const other = await playing(2);
        await db.sql(`select public.room_close_round($1, 1)`, [other.id]);
        expect((await roundRow(other.id, 1)).closed_at).toBeNull();
      });
    });

    it('kick, leave or staleness of a roster player mid-round writes their dnf at once, and the round closes when the rest are in', async () => {
      const { id, code, members } = await playing(5);
      const [host, a, kicked, left, stale] = members;
      await submit(a, id, 1, OK(300));
      expect(await call(host, 'room_kick($1, $2)', [code, kicked])).toBe('ok');
      expect(await call(left, 'room_leave($1)', [code])).toBe('ok');
      await unseen(id, stale, MEMBER_STALE_MS + 1000);
      expect(await call(a, 'room_seen($1)', [code])).toBe('ok');
      const rows = Object.fromEntries((await resultsOf(id, 1)).map((r) => [r.user_id, r]));
      expect(rows[kicked]).toMatchObject({ status: 'dnf', place: null, reason: 'kicked' });
      expect(rows[left]).toMatchObject({ status: 'dnf', place: null, reason: 'left' });
      expect(rows[stale]).toMatchObject({ status: 'dnf', place: null, reason: 'removed' });
      expect((await roundRow(id, 1)).closed_at).toBeNull();
      await db.sql(`truncate realtime.messages`);
      expect(await submit(host, id, 1, OK(100))).toMatchObject({ fresh: true });
      expect((await roundRow(id, 1)).closed_at).not.toBeNull();
      expect(await nudges(id)).toBe(1);
      // their rows stay in the round results, with handles
      const s = (await state(host, code))!;
      expect((s.results as Json[]).map((r) => [r.user_id, r.status, r.place, r.points])).toEqual([
        [a, 'ok', 1, 4],
        [host, 'ok', 2, 3],
        ...[kicked, left, stale].sort().map((u) => [u, 'dnf', 3, 0]),
      ]);
      expect((s.results as Json[]).every((r) => typeof r.handle === 'string')).toBe(true);
      // a player who already submitted keeps their result when they leave
      const two = await playing(3);
      await submit(two.members[1], two.id, 1, OK(50));
      await call(two.members[1], 'room_leave($1)', [two.code]);
      expect((await resultsOf(two.id, 1)).find((r) => r.user_id === two.members[1])).toMatchObject({ status: 'ok' });
      // the last two leaving close the round and then the room
      await call(two.members[2], 'room_leave($1)', [two.code]);
      expect((await roundRow(two.id, 1)).closed_at).toBeNull();
      await call(two.members[0], 'room_leave($1)', [two.code]);
      expect((await roundRow(two.id, 1)).closed_at).not.toBeNull();
      expect((await roomRow(two.id)).closed_at).not.toBeNull();
    });

    it("the host's tab closes mid-round: the round closes at the deadline on a member's read, host passes, and the new host starts", async () => {
      const { id, code, members } = await playing(3, FT3);
      const [host, a, b] = members;
      await submit(a, id, 1, OK(300));
      await submit(b, id, 1, OK(200));
      expect((await roundRow(id, 1)).closed_at).toBeNull();
      await unseen(id, host, HOST_AWAY_MS + 1000);
      await overdue(id, 1);
      const s = (await state(a, code))!;
      expect(s).toMatchObject({ host: a, phase: 'between' });
      expect((await resultsOf(id, 1)).find((r) => r.user_id === host)).toMatchObject({ status: 'dnf', points: 0 });
      expect(await start(a, code)).toMatchObject({ round: 2 });
      expect((await roundRow(id, 2)).roster).toEqual([a, b]);
    });

    it("a non-member's start or settings is not_found and takes no lock on the room's row; a member's takes it", async () => {
      const { code, members } = await room(2, GRID);
      const stranger = await player();
      const rowLocks = (uid: string, sql: string, args: unknown[]) =>
        db.as(SERVICE, async (q) => {
          const [answer] = await q<{ r: unknown }>(`select ${sql} as r`, args);
          const locks = await q<{ mode: string }>(`select mode from pg_locks where locktype = 'relation' and relation = 'public.rooms'::regclass and pid = pg_backend_pid()`);
          return { answer: answer.r, modes: locks.map((l) => l.mode) };
        });
      const s1 = await rowLocks(stranger, 'public.room_start($1, $2, 7, false)', [stranger, code]);
      expect(s1.answer).toEqual({ error: 'not_found' });
      expect(s1.modes).not.toContain('RowShareLock');
      const s2 = await rowLocks(stranger, 'public.room_settings($1, $2, $3::jsonb)', [stranger, code, JSON.stringify(FT3)]);
      expect(s2.answer).toBe('not_found');
      expect(s2.modes).not.toContain('RowShareLock');
      const m = await rowLocks(members[1], 'public.room_settings($1, $2, $3::jsonb)', [members[1], code, JSON.stringify(FT3)]);
      expect(m.answer).toBe('not_host');
      expect(m.modes).toContain('RowShareLock');
    });

    it('settings: host only, lobby only; a change clears ready and nudges once', async () => {
      const { id, code, members } = await room(2, GRID);
      const [host, a] = members;
      await ready(a, code);
      expect(await settingsOf(a, code, FT3)).toBe('not_host');
      expect(await settingsOf(await player(), code, FT3)).toBe('not_found');
      expect(await settingsOf(host, 'ZZZZ', FT3)).toBe('not_found');
      await db.sql(`truncate realtime.messages`);
      expect(await settingsOf(host, code, FT3)).toBe('ok');
      expect(await nudges(id)).toBe(1);
      expect(await roomRow(id)).toMatchObject({ settings: FT3 });
      expect((await member(id, a)).ready_at).toBeNull();
      // mid-round, and between rounds
      for (const m of members) await ready(m, code);
      await start(host, code);
      expect(await settingsOf(host, code, GRID)).toBe('busy');
      await submit(host, id, 1, OK(5));
      await submit(a, id, 1, OK(6));
      expect(await phase(id)).toBe('between');
      expect(await settingsOf(host, code, GRID)).toBe('busy');
      expect(await roomRow(id)).toMatchObject({ settings: FT3 });
    });

    describe('seen stays fresh through a round', () => {
      it('room_state, a submit and a start mark their caller seen', async () => {
        const { id, code, members } = await room(2, GRID);
        const [host, a] = members;
        const fresh = async (uid: string) => expect(Date.now() - ms((await member(id, uid)).seen_at)).toBeLessThan(4000);
        await unseen(id, a, 30_000);
        await state(a, code);
        await fresh(a);
        for (const m of members) await ready(m, code);
        await unseen(id, host, 30_000);
        await start(host, code);
        await fresh(host);
        await unseen(id, a, 30_000);
        await submit(a, id, 1, OK(1));
        await fresh(a);
        await unseen(id, host, 30_000);
        await roundOf(host, code);
        await fresh(host);
      });

      it("a create's abandoned-room sweep never closes a room whose round is running", async () => {
        const { id } = await playing(2);
        await db.sql(`update public.room_members set seen_at = now() - interval '11 minutes' where room_id = $1`, [id]);
        expect(await create(await player(), nextCode())).toHaveProperty('id');
        expect((await roomRow(id)).closed_at).toBeNull();
        // once it is past its deadline, the room is abandoned like any other
        await overdue(id, 1);
        expect(await create(await player(), nextCode())).toHaveProperty('id');
        expect((await roomRow(id)).closed_at).not.toBeNull();
      });
    });

    describe('room_state', () => {
      it('the exact keys of the member answer, a member row, a round and a result row', async () => {
        const { id, code, members } = await playing(2);
        await submit(members[0], id, 1, OK(10));
        await submit(members[1], id, 1, OK(20));
        const s = (await state(members[0], code))!;
        expect(Object.keys(s).sort()).toEqual(['code', 'host', 'id', 'locked', 'match', 'members', 'now', 'phase', 'public', 'results', 'round', 'settings'].sort());
        const m = (s.members as Json[])[0];
        expect(Object.keys(m).sort()).toEqual(['avatar_url', 'handle', 'joined_at', 'name_colour', 'ready_at', 'seen_at', 'user_id', 'watching']);
        expect(Object.keys(s.round as Json).sort()).toEqual(['closed', 'config', 'deadline', 'go_at', 'match', 'roster', 'round', 'seed', 'twist']);
        const r = (s.results as Json[])[0];
        expect(Object.keys(r).sort()).toEqual(['accuracy', 'avatar_url', 'handle', 'hits', 'place', 'points', 'round', 'score', 'shots', 'status', 'user_id']);
        // times are epoch ms numbers
        for (const v of [s.now, m.joined_at, m.seen_at, (s.round as Json).go_at, (s.round as Json).deadline]) expect(typeof v).toBe('number');
        expect(Math.abs((s.now as number) - Date.now())).toBeLessThan(4000);
        expect(m.ready_at).toBeNull();
        expect(s).toMatchObject({ id, code, host: members[0], public: false, locked: false, settings: GRID, match: 1, phase: 'over' });
        expect((s.members as Json[]).map((x) => x.user_id)).toEqual(members);
        expect(s.round).toMatchObject({ round: 1, match: 1, config: GRID.config, seed: 7, twist: null, roster: members, closed: true });
        expect((s.results as Json[]).map((x) => [x.user_id, x.place, x.points, x.score])).toEqual([
          [members[1], 1, 1, 20],
          [members[0], 2, 0, 10],
        ]);
      });

      it('a non-member gets the peek; a kicked one is told so; an unknown code is null', async () => {
        const { code, members } = await room(3, GRID);
        const [host, kicked, left] = members;
        await call(host, 'room_kick($1, $2)', [code, kicked]);
        await call(left, 'room_leave($1)', [code]);
        const peekNow = { code, settings: GRID, players: 1, phase: 'lobby', public: false, locked: false };
        expect(await state(await player(), code)).toEqual({ member: false, kicked: false, peek: peekNow });
        expect(await state(kicked, code)).toEqual({ member: false, kicked: true, peek: peekNow });
        expect(await state(left, code)).toEqual({ member: false, kicked: false, peek: peekNow });
        expect(await state(host, 'ZZZZ')).toBeNull();
        const banned = await player();
        await db.sql(`update public.profiles set banned = true where id = $1`, [banned]);
        expect(await state(banned, code)).toEqual({ error: 'banned' });
      });

      it("a stranger's read is a peek: it counts toward the peek limit, so it cannot walk the codes", async () => {
        const { code } = await room(1, GRID);
        const uid = await player();
        await db.sql(`insert into public.room_limits (user_id, kind) select $1, 'peek' from generate_series(1, $2::int - 1)`, [uid, ROOM_PEEKS_HOUR_MAX]);
        expect(await state(uid, 'ZZZZ')).toBeNull();
        expect(await state(uid, code)).toEqual({ error: 'too_fast' });
        expect(await state(uid, 'ZZZZ')).toEqual({ error: 'too_fast' });
        expect(await limits(uid, 'peek')).toBe(ROOM_PEEKS_HOUR_MAX);
      });

      it('marks its caller seen and writes no nudge when nothing changed', async () => {
        const { id, code, members } = await room(2, GRID);
        await unseen(id, members[1], 30_000);
        await db.sql(`truncate realtime.messages`);
        await state(members[1], code);
        expect(Date.now() - ms((await member(id, members[1])).seen_at)).toBeLessThan(4000);
        expect(await nudges(id)).toBe(0);
      });

      it('a room read stays cheap: a full room with 50 closed rounds reads in under 1 s', async () => {
        const { id, code, members } = await room(ROOM_MAX, FT3);
        await db.sql(
          `insert into public.room_rounds (room_id, round, match, config, seed, go_at, deadline, roster, closed_at)
           select $1, g, 1, $3::jsonb, g, now() - interval '1 hour', now() - interval '59 minutes', $2::uuid[], now() - interval '58 minutes'
           from generate_series(1, 50) g`,
          [id, members, JSON.stringify(GRID.config)],
        );
        // no one reaches 3 wins: each round's winner rotates
        await db.sql(
          `insert into public.room_results (room_id, round, user_id, status, score, hits, shots, accuracy, place, points)
           select $1, g, u.id, 'ok', 100 + ((u.n + g) % 8), 10, 12, 0.8, 8 - ((u.n + g) % 8), (u.n + g) % 8
           from generate_series(1, 50) g, unnest($2::uuid[]) with ordinality u(id, n)`,
          [id, members],
        );
        await state(members[0], code); // warm
        const t = performance.now();
        const s = (await state(members[0], code))!;
        expect(performance.now() - t).toBeLessThan(1000);
        expect(s.results as Json[]).toHaveLength(50 * ROOM_MAX);
      });
    });

    describe('peek and the public list show the phase', () => {
      it('round, between and over', async () => {
        const one = await playing(2, FT3);
        await call(one.members[0], 'room_public($1, $2)', [one.code, true]);
        const listedPhase = async () =>
          ((await db.as(ANON, (q) => q<{ v: Json[] }>(`select public.rooms_public(50) as v`)))[0].v.find((r) => r.code === one.code) as Json).phase;
        expect(await peek(one.code)).toMatchObject({ phase: 'round' });
        expect(await listedPhase()).toBe('round');
        await submit(one.members[0], one.id, 1, OK(5));
        await submit(one.members[1], one.id, 1, OK(6));
        expect(await peek(one.code)).toMatchObject({ phase: 'between' });
        expect(await listedPhase()).toBe('between');
        const two = await playing(2);
        await overdue(two.id, 1);
        await state(two.members[0], two.code);
        expect(await peek(two.code)).toMatchObject({ phase: 'over' });
      });
    });

    describe('rooms_cleanup', () => {
      const cleanup = () => svcJson(`public.rooms_cleanup()`, []);
      it('closes rooms idle past ROOM_IDLE_MS, deletes rooms closed past ROOM_KEEP_MS with their rounds and results, prunes old limits', async () => {
        const idle = await room(1, GRID);
        const recent = await room(1, GRID);
        const old = await playing(2);
        const young = await playing(2);
        for (const r of [old, young]) {
          await overdue(r.id, 1);
          await state(r.members[0], r.code);
        }
        await db.sql(`update public.rooms set touched_at = now() - make_interval(secs => $2::double precision / 1000 + 60) where id = $1`, [idle.id, ROOM_IDLE_MS]);
        await db.sql(`update public.rooms set touched_at = now() - make_interval(secs => $2::double precision / 1000 - 60) where id = $1`, [recent.id, ROOM_IDLE_MS]);
        await db.sql(`update public.rooms set closed_at = now() - make_interval(secs => $2::double precision / 1000 + 60) where id = $1`, [old.id, ROOM_KEEP_MS]);
        await db.sql(`update public.rooms set closed_at = now() - make_interval(secs => $2::double precision / 1000 - 60) where id = $1`, [young.id, ROOM_KEEP_MS]);
        const someone = await player();
        await db.sql(`insert into public.room_limits (user_id, kind, at) values ($1, 'join', now() - interval '61 minutes'), ($1, 'join', now() - interval '59 minutes')`, [someone]);
        expect(await cleanup()).toEqual({ closed: 1, deleted: 1 });
        expect((await roomRow(idle.id)).closed_at).not.toBeNull();
        expect((await roomRow(recent.id)).closed_at).toBeNull();
        expect(await roomRow(old.id)).toBeUndefined();
        expect(await roomRow(young.id)).toBeDefined();
        for (const t of ['room_rounds', 'room_results', 'room_members']) {
          expect(await db.sql(`select count(*)::int as n from public.${t} where room_id = $1`, [old.id])).toEqual([{ n: 0 }]);
          expect((await db.sql<{ n: number }>(`select count(*)::int as n from public.${t} where room_id = $1`, [young.id]))[0].n).toBeGreaterThan(0);
        }
        expect(await limits(someone, 'join')).toBe(1);
        expect(await cleanup()).toEqual({ closed: 0, deleted: 0 });
      });
    });

    describe('bounds (the final fix wave)', () => {
      const rowLocksAs = (who: Who, sql: string, args: unknown[]) =>
        db.as(who, async (q) => {
          const [answer] = await q<{ r: unknown }>(`select ${sql} as r`, args);
          const locks = await q<{ mode: string }>(`select mode from pg_locks where locktype = 'relation' and relation = 'public.rooms'::regclass and pid = pg_backend_pid()`);
          return { answer: answer.r, modes: locks.map((l) => l.mode) };
        });
      const claimOf = (uid: string, code: string, round: number | null) => svcJson(`public.room_round($1, $2, $3)`, [uid, code, round]);
      const replays = async (uid: string) =>
        (await db.sql<{ n: number }>(`select count(*)::int as n from public.room_limits where user_id = $1 and kind = 'replay'`, [uid]))[0].n;

      it(`a host's ${ROOM_STARTS_HOUR_MAX + 1}st start in an hour is too_fast, counted only once they are proven host`, async () => {
        const { id, code, members } = await room(2, GRID);
        const [host, other] = members;
        await ready(host, code);
        await ready(other, code);
        await db.sql(`insert into public.room_limits (user_id, kind) select $1, 'start' from generate_series(1, $2::int)`, [other, ROOM_STARTS_HOUR_MAX]);
        expect(await start(other, code)).toEqual({ error: 'not_host' });
        await db.sql(`insert into public.room_limits (user_id, kind) select $1, 'start' from generate_series(1, $2::int - 1)`, [host, ROOM_STARTS_HOUR_MAX]);
        expect(await start(host, code)).toMatchObject({ round: 1 });
        expect(await limits(host, 'start')).toBe(ROOM_STARTS_HOUR_MAX);
        await overdue(id, 1);
        await db.sql(`truncate realtime.messages`);
        expect(await start(host, code)).toEqual({ error: 'too_fast' });
        expect(await db.sql(`select count(*)::int as n from public.room_rounds where room_id = $1`, [id])).toEqual([{ n: 1 }]);
        expect(await limits(host, 'start')).toBe(ROOM_STARTS_HOUR_MAX);
        // starts older than an hour do not count
        await db.sql(`update public.room_limits set at = now() - interval '61 minutes' where user_id = $1 and kind = 'start'`, [host]);
        expect(await start(host, code)).toEqual({ error: 'over' });
      });

      it('room_round gives the database clock and takes one replay claim per slot at a time, under the room lock', async () => {
        const { code, members } = await playing(2);
        const [host] = members;
        const before = Date.now();
        const first = await rowLocksAs(SERVICE, 'public.room_round($1, $2, $3)', [host, code, 1]);
        expect(first.answer).toMatchObject({ round: 1, claim: 'ok', mine: null });
        expect(first.modes).toContain('RowShareLock');
        const now = (first.answer as Json).now as number;
        expect(now).toBeGreaterThanOrEqual(before - 1000);
        expect(now).toBeLessThanOrEqual(Date.now() + 1000);
        // two at once while the first is in flight: both pending, nothing more recorded
        const both = await Promise.all([claimOf(host, code, 1), claimOf(host, code, 1)]);
        expect(both.map((r) => r!.claim)).toEqual(['pending', 'pending']);
        expect(await replays(host)).toBe(1);
        // a forfeit (no claim asked) is never held up
        expect(await roundOf(host, code)).toMatchObject({ round: 1, claim: null });
        // another round than the latest, or another player's slot, is not held by it
        expect(await claimOf(host, code, 2)).toMatchObject({ claim: null });
        expect(await claimOf(members[1], code, 1)).toMatchObject({ claim: 'ok' });
      });

      it(`a claim lapses after ${ROOM_REPLAY_CLAIM_MS / 1000} s; one slot takes ${ROOM_REPLAYS_SLOT_MAX} replays, then too_fast`, async () => {
        const { code, members } = await playing(2);
        const [host] = members;
        for (let i = 0; i < ROOM_REPLAYS_SLOT_MAX; i++) {
          expect(await claimOf(host, code, 1)).toMatchObject({ claim: 'ok' });
          expect(await claimOf(host, code, 1)).toMatchObject({ claim: 'pending' });
          await db.sql(`update public.room_limits set at = at - make_interval(secs => $2::double precision / 1000) where user_id = $1 and kind = 'replay'`, [host, ROOM_REPLAY_CLAIM_MS + 1]);
        }
        expect(await claimOf(host, code, 1)).toMatchObject({ claim: 'too_fast' });
        expect(await replays(host)).toBe(ROOM_REPLAYS_SLOT_MAX);
      });

      it(`past ${ROOM_REPLAYS_HOUR_MAX} replays an hour every slot is too_fast; a stored result asks no claim`, async () => {
        const { id, code, members } = await playing(2);
        const [host, other] = members;
        await db.sql(`insert into public.room_limits (user_id, kind, at, room_id, round) select $1, 'replay', now() - interval '30 minutes', gen_random_uuid(), 1 from generate_series(1, $2::int)`, [host, ROOM_REPLAYS_HOUR_MAX]);
        expect(await claimOf(host, code, 1)).toMatchObject({ claim: 'too_fast' });
        expect(await replays(host)).toBe(ROOM_REPLAYS_HOUR_MAX);
        await submit(other, id, 1, OK(5));
        expect(await claimOf(other, code, 1)).toMatchObject({ mine: 'ok', claim: null });
      });

      it("a stranger's room_state, room_round and room_submit take no lock on the room's row", async () => {
        const { id, code } = await playing(2);
        const stranger = await player();
        const s1 = await rowLocksAs(user(stranger), 'public.room_state($1)', [code]);
        expect(s1.answer).toMatchObject({ member: false });
        expect(s1.modes).not.toContain('RowShareLock');
        const s2 = await rowLocksAs(SERVICE, 'public.room_round($1, $2, 1)', [stranger, code]);
        expect(s2.answer).toBeNull();
        expect(s2.modes).not.toContain('RowShareLock');
        const s3 = await rowLocksAs(SERVICE, `public.room_submit($1, $2, 1, '{"status":"dnf"}'::jsonb)`, [stranger, id]);
        expect(s3.answer).toEqual({ error: 'no_round' });
        expect(s3.modes).not.toContain('RowShareLock');
      });

      it('a call asking for what is already so writes nothing and nudges nothing', async () => {
        const { id, code, members } = await room(3, GRID);
        const [host, a, b] = members;
        await ready(a, code);
        await call(host, 'room_kick($1, $2)', [code, b]);
        const readyAt = (await member(id, a)).ready_at;
        await db.sql(`truncate realtime.messages`);
        await db.sql(`update public.rooms set touched_at = touched_at where id = $1`, [id]);
        const noOps: [string, string, unknown[]][] = [
          [a, 'room_ready($1, $2)', [true]],
          [a, 'room_watch($1, $2)', [false]],
          [host, 'room_public($1, $2)', [false]],
          [host, 'room_lock($1, $2)', [false]],
          [host, 'room_make_host($1, $2)', [host]],
          [host, 'room_kick($1, $2)', [b]],
        ];
        for (const [who, fn, args] of noOps) expect([fn, await call(who, fn, [code, ...args])]).toEqual([fn, 'ok']);
        expect(await settingsOf(host, code, GRID)).toBe('ok');
        expect(await nudges(id)).toBe(0);
        expect((await member(id, a)).ready_at).toEqual(readyAt);
        // the same calls asking for a change nudge once each
        expect(await call(a, 'room_ready($1, $2)', [code, false])).toBe('ok');
        expect(await nudges(id)).toBe(1);
      });

      it(`a member's ${ROOM_ACTS_MAX + 1}st write in a minute is busy and writes nothing; reads and leave are not counted`, async () => {
        const { id, code, members } = await room(2, GRID);
        const [host, a] = members;
        expect(await call(a, 'room_ready($1, $2)', [code, true])).toBe('ok');
        expect(await member(id, a)).toMatchObject({ acts_n: 1 });
        expect(await call(a, 'room_seen($1)', [code])).toBe('ok');
        expect(await state(a, code)).toMatchObject({ code });
        expect(await member(id, a)).toMatchObject({ acts_n: 1 });
        await db.sql(`update public.room_members set acts_n = $3, seen_at = now() - interval '30 seconds' where room_id = $1 and user_id = $2`, [id, a, ROOM_ACTS_MAX]);
        const seen = (await member(id, a)).seen_at;
        await db.sql(`truncate realtime.messages`);
        for (const [fn, args] of [
          ['room_ready($1, $2)', [false]],
          ['room_watch($1, $2)', [true]],
        ] as const) {
          expect([fn, await call(a, fn, [code, ...args])]).toEqual([fn, 'busy']);
        }
        expect(await member(id, a)).toMatchObject({ acts_n: ROOM_ACTS_MAX, watching: false, seen_at: seen });
        expect((await member(id, a)).ready_at).not.toBeNull();
        expect(await nudges(id)).toBe(0);
        // the host has their own count, and settings count in it
        expect(await call(host, 'room_public($1, $2)', [code, true])).toBe('ok');
        expect(await member(id, host)).toMatchObject({ acts_n: 1 });
        expect(await settingsOf(host, code, FT3)).toBe('ok');
        expect(await member(id, host)).toMatchObject({ acts_n: 2 });
        await db.sql(`update public.room_members set acts_n = $3 where room_id = $1 and user_id = $2`, [id, host, ROOM_ACTS_MAX]);
        await db.sql(`truncate realtime.messages`);
        expect(await settingsOf(host, code, GRID)).toBe('busy');
        expect((await roomRow(id)).settings).toEqual(JSON.parse(JSON.stringify(FT3)));
        expect(await nudges(id)).toBe(0);
        // a minute on, the window starts again
        await db.sql(`update public.room_members set acts_at = acts_at - make_interval(secs => $3::double precision / 1000) where room_id = $1 and user_id = $2`, [id, a, ROOM_ACTS_WINDOW_MS + 1]);
        expect(await call(a, 'room_ready($1, $2)', [code, false])).toBe('ok');
        expect(await member(id, a)).toMatchObject({ acts_n: 1, ready_at: null });
        await db.sql(`update public.room_members set acts_n = $3 where room_id = $1 and user_id = $2`, [id, a, ROOM_ACTS_MAX]);
        expect(await call(a, 'room_leave($1)', [code])).toBe('ok');
      });

      it('a host who left with no one present is not sent back by have_room', async () => {
        const { id, code, members } = await room(2, GRID);
        const [host, other] = members;
        await unseen(id, other, HOST_AWAY_MS + 1000);
        expect(await call(host, 'room_leave($1)', [code])).toBe('ok');
        expect(await roomRow(id)).toMatchObject({ host, closed_at: null });
        expect(await create(host, nextCode())).toHaveProperty('id');
      });
    });
  });

  describe('parity', () => {
    // One scripted sequence, applied to a FakeState by the fake's functions and, step by step, to the
    // database by the SQL functions over the fake's state before the step (loadState). After each step
    // every viewer's room_state (mapped by roomReadOf) must equal the fake's fakeRoomState, `now` aside,
    // and the public list (rooms_public, mapped by roomPeeksOf) the fake's fakeRoomsPublic.
    // The database runs on the real clock, so the fake's state is loaded shifted to it (every time + d)
    // and the database's answer shifted back by d: every time it loaded must come back exactly. A time
    // a call writes is the database's now(): the actor's seen (and a join's joined time, a ready's ready
    // time, a start's go time and deadline), and each reader's own seen. Those alone are shifted back by
    // the offset taken just before the call that wrote them and compared within TOL ms (the call's own
    // latency); a deadline is also checked exactly against its go time. Steps are a second or more
    // apart (well past TOL), and every decision of the sequence (presence, the host's absence, a
    // deadline) is seconds from its bound.
    const TOL = 250;
    const S = 1000;
    const T0 = Date.UTC(2026, 11, 9, 12, 0, 0);
    const MEMBER_TIMES = ['joinedAt', 'seenAt', 'readyAt'] as const;
    const pid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
    const [H, A, B, C, X] = [1, 2, 3, 4, 5].map(pid);
    const VIEWERS = [H, A, B, C, X];
    const CODE = 'AB2C';
    const SEED_1 = 4_000_000_000;
    const SEED_2 = 2_200_000_000;
    const ok = (score: number) => ({ status: 'ok' as const, reason: null, score, hits: 10, shots: 12, accuracy: 10 / 12, standing: null });
    const VOID = { status: 'void' as const, reason: 'mismatch', score: 0, hits: 0, shots: 0, accuracy: 0, standing: null };

    type Step = { at: number; label: string } & (
      | { kind: 'create'; by: string }
      | { kind: 'join'; by: string }
      | { kind: 'act'; by: string; action: RoomAction }
      | { kind: 'start'; by: string; seed: number }
      | { kind: 'submit'; by: string; round: number; result: RoomResultRow }
      | { kind: 'read'; by: string }
    );
    const STEPS: Step[] = [
      { at: 0, label: 'create', kind: 'create', by: H },
      { at: 1, label: 'join A', kind: 'join', by: A },
      { at: 2, label: 'join B', kind: 'join', by: B },
      { at: 3, label: 'join C', kind: 'join', by: C },
      { at: 4, label: 'ready H', kind: 'act', by: H, action: { kind: 'ready', on: true } },
      { at: 5, label: 'ready A', kind: 'act', by: A, action: { kind: 'ready', on: true } },
      { at: 6, label: 'ready B', kind: 'act', by: B, action: { kind: 'ready', on: true } },
      { at: 7, label: 'ready C', kind: 'act', by: C, action: { kind: 'ready', on: true } },
      // Round 1: go at 13 s, deadline 63 s; all four on the roster.
      { at: 8, label: 'start', kind: 'start', by: H, seed: SEED_1 },
      { at: 40, label: 'submit A ok', kind: 'submit', by: A, round: 1, result: ok(50) },
      { at: 41, label: 'submit B void', kind: 'submit', by: B, round: 1, result: VOID },
      // Past the deadline: A's read closes round 1 (H and C dnf; B, H, C share place 2) and, H unseen
      // for 67 s (HOST_AWAY_MS 60 s), hands host to A.
      { at: 75, label: 'overdue close', kind: 'read', by: A },
      { at: 76, label: 'seen C', kind: 'act', by: C, action: { kind: 'seen' } },
      // Public from here: the room is on the public list (rooms_public is compared at every step).
      { at: 77, label: 'public on', kind: 'act', by: A, action: { kind: 'public', on: true } },
      // Round 2 (next round, no ready step): A, B, C present; go at 83 s, deadline 133 s.
      { at: 78, label: 'next round', kind: 'start', by: A, seed: SEED_2 },
      { at: 90, label: 'kick C mid-round', kind: 'act', by: A, action: { kind: 'kick', userId: C } },
      { at: 100, label: 'submit B ok', kind: 'submit', by: B, round: 2, result: ok(60) },
      // The last result closes round 2: A and B share place 1.
      { at: 105, label: 'close', kind: 'submit', by: A, round: 2, result: ok(60) },
      { at: 106, label: 'watch B', kind: 'act', by: B, action: { kind: 'watch', on: true } },
      // Between rounds with fewer than 2 present players: the next match.
      { at: 107, label: 'new_match', kind: 'act', by: A, action: { kind: 'new_match' } },
    ];

    const RPC: Record<RoomAction['kind'], (a: RoomAction) => [string, unknown[]]> = {
      seen: () => ['room_seen($1)', []],
      ready: (a) => ['room_ready($1, $2)', [(a as { on: boolean }).on]],
      watch: (a) => ['room_watch($1, $2)', [(a as { on: boolean }).on]],
      kick: (a) => ['room_kick($1, $2)', [(a as { userId: string }).userId]],
      host: (a) => ['room_make_host($1, $2)', [(a as { userId: string }).userId]],
      public: (a) => ['room_public($1, $2)', [(a as { on: boolean }).on]],
      lock: (a) => ['room_lock($1, $2)', [(a as { on: boolean }).on]],
      leave: () => ['room_leave($1)', []],
      new_match: () => ['room_new_match($1)', []],
    };

    /** The fake's state at the start: the five players (X never joins), no room. */
    function initial(): FakeState {
      const s = emptyState();
      for (const id of VIEWERS) {
        s.users.push({ id, avatarUrl: null });
        s.profiles.push({
          id,
          handle: `p_${id.slice(-4)}`,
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
      }
      return s;
    }

    /** The state with every room time moved by `d` ms. */
    function shifted(s: FakeState, d: number): FakeState {
      const c = structuredClone(s);
      const on = (v: number | null) => (v === null ? null : v + d);
      for (const r of c.rooms ?? []) {
        r.createdAt += d;
        r.touchedAt += d;
        r.closedAt = on(r.closedAt);
        for (const m of r.members) Object.assign(m, { joinedAt: m.joinedAt + d, seenAt: m.seenAt + d, readyAt: on(m.readyAt), leftAt: on(m.leftAt), actsAt: on(m.actsAt ?? null) });
        for (const x of r.rounds) Object.assign(x, { goAt: x.goAt + d, deadline: x.deadline + d, closedAt: on(x.closedAt) });
        for (const y of r.results) y.at += d;
      }
      for (const l of c.roomLimits ?? []) l.at += d;
      return c;
    }

    /** The fake's step: its answer, `s` changed in place. */
    function fakeStep(s: FakeState, st: Step, now: number): unknown {
      const nudge = () => {};
      switch (st.kind) {
        case 'create':
          return fakeRoomCreate(s, st.by, CODE, FT3, now, nudge);
        case 'join':
          return fakeRoomJoin(s, st.by, CODE, now, nudge);
        case 'act':
          return fakeRoomAct(s, st.by, CODE, st.action, now, nudge);
        case 'start':
          return fakeRoomStart(s, st.by, CODE, st.seed, false, now, nudge);
        case 'submit':
          return fakeRoomSubmit(s, st.by, s.rooms![0].id, st.round, st.result, now, nudge);
        case 'read':
          return fakeRoomState(s, st.by, CODE, now, nudge);
      }
    }

    /** The database's step, through the SQL functions as each is called (the server's as the service role). */
    async function sqlStep(st: Step, roomId: string | null): Promise<unknown> {
      switch (st.kind) {
        case 'create':
          return create(st.by, CODE, FT3);
        case 'join':
          return join(st.by, CODE);
        case 'act': {
          const [fn, args] = RPC[st.action.kind](st.action);
          return call(st.by, fn, [CODE, ...args]);
        }
        case 'start':
          return svc(`public.room_start($1, $2, $3, $4)`, [st.by, CODE, st.seed, false]);
        case 'submit':
          return svc(`public.room_submit($1, $2, $3, $4::jsonb)`, [st.by, roomId, st.round, JSON.stringify(st.result)]);
        case 'read':
          return sqlRead(st.by);
      }
    }

    const sqlRead = async (uid: string) => (await db.as(user(uid), (q) => q<{ v: unknown }>(`select public.room_state($1) as v`, [CODE])))[0].v;

    /** A read with `now` dropped. */
    function nowless(r: unknown): unknown {
      if (r && typeof r === 'object' && 'state' in r) {
        const { now: _now, ...state } = (r as { state: RoomState }).state;
        void _now;
        return { ...r, state };
      }
      return r;
    }
    /** The database's read as the backend maps it: SQL null is none, an `{ error }` as it is, the rest through roomReadOf. */
    const sqlReadOf = (v: unknown): unknown => nowless(v === null ? { kind: 'none' } : typeof v === 'object' && 'error' in v ? v : roomReadOf(v));

    /** The times a step writes, by `<user id>:<field>` (or `round:<field>`). */
    function writes(st: Step): string[] {
      const own = [`${st.by}:seenAt`];
      if (st.kind === 'create' || st.kind === 'join') return [...own, `${st.by}:joinedAt`];
      if (st.kind === 'act' && st.action.kind === 'ready' && st.action.on) return [...own, `${st.by}:readyAt`];
      if (st.kind === 'start') return [...own, 'round:goAt', 'round:deadline'];
      return own;
    }

    /** A time of the database's answer, back on the fake's clock: by the writing call's offset within TOL when `written` names it, else exactly by the load's. */
    function back(got: unknown, want: unknown, key: string, d: number, written: ReadonlyMap<string, number>): unknown {
      if (typeof got !== 'number') return got;
      const w = written.get(key);
      if (w === undefined) return got - d;
      const b = got - w;
      return typeof want === 'number' && Math.abs(b - want) <= TOL ? want : b;
    }

    /** The database's read with its times moved back (`back`); everything else as it is. */
    function aligned(got: unknown, want: unknown, d: number, written: ReadonlyMap<string, number>): unknown {
      if (!got || typeof got !== 'object' || !('state' in got)) return got;
      const g = (got as { state: RoomState }).state;
      const w = (want && typeof want === 'object' && 'state' in want ? (want as { state: RoomState }).state : null) as RoomState | null;
      const members = g.members.map((m) => {
        const wm = w?.members.find((x) => x.userId === m.userId);
        const out: Record<string, unknown> = { ...m };
        for (const k of MEMBER_TIMES) out[k] = back(m[k], wm?.[k], `${m.userId}:${k}`, d, written);
        return out;
      });
      const round = g.round && {
        ...g.round,
        goAt: back(g.round.goAt, w?.round?.goAt, 'round:goAt', d, written),
        deadline: back(g.round.deadline, w?.round?.deadline, 'round:deadline', d, written),
      };
      return { ...got, state: { ...g, members, round } };
    }

    it('the fake and SQL agree on rooms', async () => {
      const fake = initial();
      const seen = { void: false, dnf: false, sharedPlace: false, handover: false, kickedOutside: false, listed: false, steps: 0 };
      let dbRoomId: string | null = null;
      for (const st of STEPS) {
        const now = T0 + st.at * S;
        // The database: the fake's state before the step, shifted to the real clock, then the step.
        await db.reset();
        const d = Date.now() - now;
        await loadState(db, shifted(fake, d));
        // Each call's offset is taken just before it: what it writes is its now().
        const written = new Map<string, number>();
        const dStep = Date.now() - now;
        for (const k of writes(st)) written.set(k, dStep);
        const sqlAnswer = await sqlStep(st, fake.rooms?.[0]?.id ?? null);
        const sqlReads: { v: unknown; written: Map<string, number> }[] = [];
        for (const v of VIEWERS) {
          written.set(`${v}:seenAt`, Date.now() - now);
          sqlReads.push({ v: await sqlRead(v), written: new Map(written) });
        }
        const sqlListed = roomPeeksOf((await db.as(ANON, (q) => q<{ v: unknown }>(`select public.rooms_public(50) as v`)))[0].v);

        // The fake: the step, then the same reads in the same order on a copy.
        const fakeAnswer = fakeStep(fake, st, now);
        const copy = structuredClone(fake);
        const fakeReads = VIEWERS.map((v) => fakeRoomState(copy, v, CODE, now, () => {}));
        const fakeListed = fakeRoomsPublic(copy, now, 50);
        expect([st.label, 'rooms_public', sqlListed]).toEqual([st.label, 'rooms_public', fakeListed]);
        if (fakeListed.length > 0) seen.listed = true;

        if (st.kind === 'create') {
          dbRoomId = (sqlAnswer as { id: string }).id;
          expect(fakeAnswer).toEqual({ id: expect.any(String) });
        } else if (st.kind === 'start') {
          const { round, go_at } = sqlAnswer as { round: number; go_at: number };
          const want = fakeAnswer as { round: number; goAt: number };
          expect({ round, goAt: back(go_at, want.goAt, 'round:goAt', d, written) }).toEqual(want);
        } else if (st.kind !== 'read') {
          expect([st.label, sqlAnswer]).toEqual([st.label, fakeAnswer]);
        }
        for (const [i, v] of VIEWERS.entries()) {
          const want = nowless(fakeReads[i]);
          let got = sqlReadOf(sqlReads[i].v);
          // The created room's id is the database's own on that step only (later steps load the fake's).
          if (st.kind === 'create' && got && typeof got === 'object' && 'state' in got) {
            const g = got as { state: RoomState };
            if (g.state.id === dbRoomId) got = { ...g, state: { ...g.state, id: fake.rooms![0].id } };
          }
          expect([st.label, v, aligned(got, want, d, sqlReads[i].written)]).toEqual([st.label, v, want]);
          // A round's length and grace, exactly: its deadline from its go time.
          const gr = got && typeof got === 'object' && 'state' in got ? (got as { state: RoomState }).state.round : null;
          const wr = want && typeof want === 'object' && 'state' in want ? (want as { state: RoomState }).state.round : null;
          if (gr && wr) expect([st.label, v, gr.deadline - gr.goAt]).toEqual([st.label, v, wr.deadline - wr.goAt]);
          // What the sequence shows, so the check is not vacuous.
          const r = fakeReads[i] as RoomRead;
          if (r && 'kind' in r && r.kind === 'in') {
            const res = r.state.results;
            if (res.some((x) => x.status === 'void')) seen.void = true;
            if (res.some((x) => x.status === 'dnf')) seen.dnf = true;
            if (res.some((x, j) => res.some((y, k) => j !== k && x.round === y.round && x.place === y.place))) seen.sharedPlace = true;
            if (r.state.host === A) seen.handover = true;
          }
          if (r && 'kind' in r && r.kind === 'outside' && r.kicked) seen.kickedOutside = true;
        }
        seen.steps++;
      }
      expect(seen).toEqual({ void: true, dnf: true, sharedPlace: true, handover: true, kickedOutside: true, listed: true, steps: STEPS.length });
      // The end: the next match's lobby, read alike.
      const end = fakeRoomState(structuredClone(fake), A, CODE, T0 + 108 * S, () => {}) as RoomRead;
      expect(end).toMatchObject({ kind: 'in', state: { match: 2, phase: 'lobby', round: null, results: [], host: A } });
    }, 120_000);

    it('the fake and SQL agree on the bounds: no-op calls, the write window, the start limit, replay claims, end match', async () => {
      const fake = initial();
      type BStep = { at: number; label: string; prep?: (s: FakeState, now: number) => void; fake: (s: FakeState, now: number, nudge: () => void) => unknown; sql: () => Promise<unknown> };
      const roundView = (r: unknown) => (r === null ? null : (({ round, closed, mine, claim }: { round: number; closed: boolean; mine: unknown; claim: unknown }) => ({ round, closed, mine, claim }))(r as never));
      const sqlRound = async (uid: string, claim: number | null) =>
        roundView(await svc(`public.room_round($1, $2, $3)`, [uid, CODE, claim]));
      const startView = (r: unknown) => (r && typeof r === 'object' && 'error' in r ? r : { round: (r as { round: number }).round });
      const B: BStep[] = [
        { at: 0, label: 'create', fake: (s, n, nu) => (fakeRoomCreate(s, H, CODE, FT3, n, nu), 'made'), sql: async () => (await create(H, CODE, FT3), 'made') },
        { at: 1, label: 'join A', fake: (s, n, nu) => (fakeRoomJoin(s, A, CODE, n, nu), 'joined'), sql: async () => (await join(A, CODE), 'joined') },
        { at: 2, label: 'ready A', fake: (s, n, nu) => fakeRoomAct(s, A, CODE, { kind: 'ready', on: true }, n, nu), sql: () => call(A, 'room_ready($1, $2)', [CODE, true]) },
        { at: 3, label: 'ready A again (no-op)', fake: (s, n, nu) => fakeRoomAct(s, A, CODE, { kind: 'ready', on: true }, n, nu), sql: () => call(A, 'room_ready($1, $2)', [CODE, true]) },
        { at: 4, label: 'lock off (no-op)', fake: (s, n, nu) => fakeRoomAct(s, H, CODE, { kind: 'lock', on: false }, n, nu), sql: () => call(H, 'room_lock($1, $2)', [CODE, false]) },
        {
          at: 5,
          label: "A's window full: busy",
          prep: (s, n) => Object.assign(s.rooms![0].members.find((m) => m.userId === A)!, { actsAt: n - 1000, actsN: ROOM_ACTS_MAX }),
          fake: (s, n, nu) => fakeRoomAct(s, A, CODE, { kind: 'ready', on: false }, n, nu),
          sql: () => call(A, 'room_ready($1, $2)', [CODE, false]),
        },
        {
          at: 6,
          label: "H's window full: settings busy",
          prep: (s, n) => Object.assign(s.rooms![0].members.find((m) => m.userId === H)!, { actsAt: n - 1000, actsN: ROOM_ACTS_MAX }),
          fake: (s, n, nu) => fakeRoomSettings(s, H, CODE, GRID, n, nu),
          sql: () => svc(`public.room_settings($1, $2, $3::jsonb)`, [H, CODE, JSON.stringify(GRID)]),
        },
        {
          at: 7,
          label: 'settings',
          prep: (s) => Object.assign(s.rooms![0].members.find((m) => m.userId === H)!, { actsAt: null, actsN: 0 }),
          fake: (s, n, nu) => fakeRoomSettings(s, H, CODE, GRID, n, nu),
          sql: () => svc(`public.room_settings($1, $2, $3::jsonb)`, [H, CODE, JSON.stringify(GRID)]),
        },
        { at: 8, label: 'settings back', fake: (s, n, nu) => fakeRoomSettings(s, H, CODE, FT3, n, nu), sql: () => svc(`public.room_settings($1, $2, $3::jsonb)`, [H, CODE, JSON.stringify(FT3)]) },
        {
          at: 9,
          label: 'ready A (window cleared)',
          prep: (s) => Object.assign(s.rooms![0].members.find((m) => m.userId === A)!, { actsAt: null, actsN: 0 }),
          fake: (s, n, nu) => fakeRoomAct(s, A, CODE, { kind: 'ready', on: true }, n, nu),
          sql: () => call(A, 'room_ready($1, $2)', [CODE, true]),
        },
        { at: 10, label: 'ready H', fake: (s, n, nu) => fakeRoomAct(s, H, CODE, { kind: 'ready', on: true }, n, nu), sql: () => call(H, 'room_ready($1, $2)', [CODE, true]) },
        {
          at: 11,
          label: 'start past the limit',
          prep: (s, n) => s.roomLimits!.push(...Array.from({ length: ROOM_STARTS_HOUR_MAX }, () => ({ userId: H, kind: 'start' as const, at: n - 60_000 }))),
          fake: (s, n, nu) => startView(fakeRoomStart(s, H, CODE, SEED_1, false, n, nu)),
          sql: async () => startView(await svc(`public.room_start($1, $2, $3, $4)`, [H, CODE, SEED_1, false])),
        },
        {
          at: 12,
          label: 'start',
          prep: (s) => void (s.roomLimits = s.roomLimits!.filter((l) => l.kind !== 'start')),
          fake: (s, n, nu) => startView(fakeRoomStart(s, H, CODE, SEED_1, false, n, nu)),
          sql: async () => startView(await svc(`public.room_start($1, $2, $3, $4)`, [H, CODE, SEED_1, false])),
        },
        { at: 20, label: 'claim A', fake: (s, n, nu) => roundView(fakeRoomRound(s, A, CODE, n, nu, 1)), sql: () => sqlRound(A, 1) },
        { at: 21, label: 'claim A again: pending', fake: (s, n, nu) => roundView(fakeRoomRound(s, A, CODE, n, nu, 1)), sql: () => sqlRound(A, 1) },
        { at: 22, label: 'forfeit read: no claim', fake: (s, n, nu) => roundView(fakeRoomRound(s, A, CODE, n, nu, null)), sql: () => sqlRound(A, null) },
        { at: 40, label: 'submit H', fake: (s, n, nu) => fakeRoomSubmit(s, H, s.rooms![0].id, 1, ok(50), n, nu), sql: () => svc(`public.room_submit($1, $2, $3, $4::jsonb)`, [H, fake.rooms![0].id, 1, JSON.stringify(ok(50))]) },
        { at: 41, label: 'submit A: a tie', fake: (s, n, nu) => fakeRoomSubmit(s, A, s.rooms![0].id, 1, ok(50), n, nu), sql: () => svc(`public.room_submit($1, $2, $3, $4::jsonb)`, [A, fake.rooms![0].id, 1, JSON.stringify(ok(50))]) },
        { at: 42, label: 'end match between, both present', fake: (s, n, nu) => fakeRoomAct(s, H, CODE, { kind: 'new_match' }, n, nu), sql: () => call(H, 'room_new_match($1)', [CODE]) },
      ];
      for (const st of B) {
        const now = T0 + st.at * S;
        st.prep?.(fake, now);
        await db.reset();
        const d = Date.now() - now;
        await loadState(db, shifted(fake, d));
        await db.sql(`truncate realtime.messages`);
        const sqlAnswer = await st.sql();
        const roomId = fake.rooms?.[0]?.id ?? (await db.sql<{ id: string }>(`select id from public.rooms limit 1`))[0]?.id;
        const sqlNudges = roomId ? await nudges(roomId) : 0;
        const sqlReads = [];
        for (const v of [H, A]) sqlReads.push(nowless(sqlReadOf(await sqlRead(v))));
        let fakeNudges = 0;
        const fakeAnswer = st.fake(fake, now, () => void fakeNudges++);
        expect([st.label, sqlAnswer, sqlNudges]).toEqual([st.label, fakeAnswer, fakeNudges]);
        // what each step left: ready, host, phase and match read alike (times aside)
        const facts = (r: unknown) => {
          const g = r as { kind?: string; state?: RoomState };
          return g.kind === 'in' && g.state ? { phase: g.state.phase, match: g.state.match, host: g.state.host, locked: g.state.locked, ready: g.state.members.map((m) => [m.userId, m.readyAt !== null]) } : g;
        };
        const copy = structuredClone(fake);
        const fakeReads = [H, A].map((v) => facts(nowless(fakeRoomState(copy, v, CODE, now, () => {}))));
        expect([st.label, sqlReads.map(facts)]).toEqual([st.label, fakeReads]);
      }
      expect(fakeRoomState(structuredClone(fake), H, CODE, T0 + 43 * S, () => {})).toMatchObject({ kind: 'in', state: { match: 2, phase: 'lobby' } });
    }, 120_000);
  });
});
