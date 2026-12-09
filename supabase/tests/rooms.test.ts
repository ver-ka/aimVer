// Rooms in the database (20261204000022_rooms.sql), part 1: rooms, members, the lobby calls, the
// Realtime channel policies and the nudges. PGlite cannot show Realtime itself (stub.sql); the live
// suite does.

import { readFileSync } from 'node:fs';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { ROOM_CODE_ALPHABET } from '../../src/rooms/code';
import {
  HOST_AWAY_MS,
  MEMBER_STALE_MS,
  ROOMS_MADE_HOUR_MAX,
  ROOMS_OPEN_MAX,
  ROOM_JOINS_HOUR_MAX,
  ROOM_MAX,
  ROOM_PEEKS_HOUR_MAX,
} from '../../src/rooms/constants';
import { openDb, type Db } from './harness';

type Who = Parameters<Db['as']>[0];
const user = (uid: string): Who => ({ role: 'authenticated', uid });
const ANON: Who = { role: 'anon' };
const SERVICE: Who = { role: 'service_role' };
const DENIED = /permission denied/;
const RLS = /row-level security/;
const MIGRATION = new URL('../migrations/20261204000022_rooms.sql', import.meta.url);

const TABLES = ['rooms', 'room_members', 'room_limits'];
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
];
const SETTINGS = { drill: 'gridshot', durationMs: 30000, twist: null, match: 'one' };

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
  const create = (uid: string, code: string) => svc(`public.room_create($1, $2, $3::jsonb)`, [uid, code, JSON.stringify(SETTINGS)]);
  const join = (uid: string, code: string) => svc(`public.room_join($1, $2)`, [uid, code]);
  /** A member call as `uid`: its answer. */
  const call = async (uid: string, fn: string, params: unknown[]) =>
    (await db.as(user(uid), (q) => q<{ v: string }>(`select public.${fn} as v`, params)))[0].v;
  /** A room made by a fresh host with `n - 1` more members joined; its id, code and members (host first). */
  const room = async (n = 1) => {
    const code = nextCode();
    const members = await players(n);
    const { id } = await create(members[0], code);
    for (const m of members.slice(1)) expect(await join(m, code)).toEqual({ id });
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
          await expect(db.as(who, (q) => q(`update public.${t} set ${t === 'rooms' ? 'host' : 'user_id'} = null`))).rejects.toThrow(DENIED);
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
    });

    it('clients are denied every service function', async () => {
      const uid = await player();
      for (const who of [ANON, user(uid)]) {
        await expect(db.as(who, (q) => q(`select public.room_create($1, 'ABCD', '{}')`, [uid]))).rejects.toThrow(DENIED);
        await expect(db.as(who, (q) => q(`select public.room_join($1, 'ABCD')`, [uid]))).rejects.toThrow(DENIED);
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

  it('a non-member reads nothing and acts on nothing', async () => {
    const { id, code, members } = await room(2);
    const stranger = await player();
    for (const [fn, args] of MEMBER_FNS) expect(await call(stranger, fn, [code, ...args])).toBe('not_member');
    expect(await call(stranger, 'room_ready($1, $2)', ['ZZZZ', true])).toBe('not_found');
    expect(await roomRow(id)).toMatchObject({ host: members[0], public: false, locked: false, closed_at: null });
    expect(await nudges(id)).toBe(1); // the second member's join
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
        [host, 'room_lock($1, $2)', [false]],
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
});
