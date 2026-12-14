// Arcade in the database (20261204000025_arcade.sql): room_attacks and the member call that writes it
// (room_attack), the target's read (room_arcade), the judge's read (room_arcade_of), and standing in
// room_submit and room_settle. PGlite runs one transaction at a time, so two calls never truly race
// here: the per-round lock is shown by the row lock a call holds on the round until it commits.

import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { fakeCloseRound } from '../../src/account/fake/rooms';
import { emptyState, type FakeRoomResult } from '../../src/account/fake/state';
import { ARCADE_SENDS_MAX } from '../../src/account/verify';
import { ROOM_CODE_ALPHABET } from '../../src/rooms/code';
import { ROOM_REPLAY_CLAIM_MS } from '../../src/rooms/constants';
import { PLACE_STANDING_CASES, placeRound, type Placed } from '../../src/rooms/score';
import { resolveRoomSettings, type RoomSettingsInput, type StoredRoomSettings } from '../../src/rooms/settings';
import { ATTACK_KINDS } from '../../src/sim';
import { openDb, type Db } from './harness';

type Who = Parameters<Db['as']>[0];
type Q = Parameters<Parameters<Db['as']>[1]>[0];
type Json = Record<string, unknown>;
const user = (uid: string): Who => ({ role: 'authenticated', uid });
const ANON: Who = { role: 'anon' };
const SERVICE: Who = { role: 'service_role' };
const DENIED = /permission denied/;
const CHECK = /violates check constraint/;

const stored = (input: RoomSettingsInput): StoredRoomSettings => {
  const s = resolveRoomSettings(input, '2026-12-13T00:00:00.000Z');
  if (s === null || s === 'one_drill') throw new Error('bad settings');
  return s;
};
const SCORE_RACE = stored({ drill: 'gridshot', durationMs: 60000, twist: null, match: 'one', arcade: { win: 'score' } });
const KNOCKOUT = stored({ drill: 'gridshot', durationMs: 90000, twist: null, match: 'one', arcade: { win: 'knockout' } });
/** A classic room's settings: its rounds' config has no arcade key. */
const CLASSIC = stored({ drill: 'gridshot', durationMs: 30000, twist: null, match: 'one' });
/** How long a round has run when an attack is sent, unless a test says otherwise. */
const RUN_MS = 10_000;
/** Per second: a sender's attacks, and a target's received (room_attack's limits). */
const SENDS_PER_SEC = 3;
const RECEIVED_PER_SEC = 2;

describe('arcade', () => {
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

  const nextCode = () => {
    const a = ROOM_CODE_ALPHABET;
    const n = codes++;
    return `${a[n % a.length]}${a[Math.floor(n / a.length) % a.length]}A${a[Math.floor(n / a.length ** 2) % a.length]}`;
  };
  const player = async (): Promise<string> => {
    const uid = await db.addUser();
    await db.sql(`insert into public.profiles (id, handle) values ($1, $2)`, [uid, `p${uid.replace(/-/g, '').slice(0, 15)}`]);
    return uid;
  };
  const svc = async <T = Json | null>(text: string, params: unknown[]): Promise<T> =>
    (await db.as(SERVICE, (q) => q<{ v: T }>(`select ${text} as v`, params)))[0].v;
  const call = async <T = string>(uid: string, text: string, params: unknown[]): Promise<T> =>
    (await db.as(user(uid), (q) => q<{ v: T }>(`select public.${text} as v`, params)))[0].v;

  /**
   * A room of `n` players with its first round started (roster: the players, in this order) and running
   * for RUN_MS.
   */
  const playing = async (n: number, settings: StoredRoomSettings = SCORE_RACE) => {
    const code = nextCode();
    const members: string[] = [];
    for (let i = 0; i < n; i++) members.push(await player());
    const { id } = (await svc(`public.room_create($1, $2, $3::jsonb)`, [members[0], code, JSON.stringify(settings)])) as { id: string };
    for (const m of members.slice(1)) expect(await svc(`public.room_join($1, $2)`, [m, code])).toEqual({ id });
    // joined a second apart, in this order (the roster's order; PGlite's clock can repeat a now())
    for (const [i, m] of members.entries())
      await db.sql(`update public.room_members set joined_at = joined_at - make_interval(secs => $3) where room_id = $1 and user_id = $2`, [id, m, n - i]);
    for (const m of members) expect(await call(m, 'room_ready($1, $2)', [code, true])).toBe('ok');
    expect(await svc(`public.room_start($1, $2, $3, $4)`, [members[0], code, 7, false])).toMatchObject({ round: 1 });
    await db.sql(`update public.room_rounds set go_at = now() - interval '10 seconds' where room_id = $1`, [id]);
    expect((await db.sql<{ roster: string[] }>(`select roster from public.room_rounds where room_id = $1`, [id]))[0].roster).toEqual(members);
    return { id, code, members };
  };

  /** Runs `fn` as the superuser inside a transaction that `db.as` opened (so it shares that now()). */
  const asSuper = async (q: Q, fn: () => Promise<unknown>, role = 'authenticated') => {
    await q('reset role');
    await fn();
    await q(`set local role ${role}`);
  };

  type Attack = {
    to: string | null;
    seq: number | null;
    kind?: string | null;
    level?: number | null;
    sentMs?: number | null;
    room?: string | null;
    round?: number | null;
    /** How long round 1 has run on the server's clock at the call: go_at is moved in the call's transaction. */
    runMs?: number;
    /** Superuser statements run first in the call's transaction (the same now()). */
    prep?: (q: Q) => Promise<unknown>;
    failSend?: boolean;
  };
  /** room_attack as `uid`: its answer. Defaults: round 1, kind tiny, level 1, run RUN_MS, sent at the run time. */
  const attack = (uid: string, roomId: string, a: Attack): Promise<string> =>
    db.as(user(uid), async (q) => {
      const runMs = a.runMs ?? RUN_MS;
      await asSuper(q, async () => {
        await q(`update public.room_rounds set go_at = now() - $2::integer * interval '1 millisecond' where room_id = $1 and round = 1`, [roomId, runMs]);
        await a.prep?.(q);
      });
      if (a.failSend) await q(`select set_config('realtime.fail_send', 'on', true)`);
      const [{ v }] = await q<{ v: string }>(`select public.room_attack($1, $2, $3, $4, $5, $6, $7) as v`, [
        a.room === undefined ? roomId : a.room,
        a.round === undefined ? 1 : a.round,
        a.to,
        a.seq,
        a.kind === undefined ? 'tiny' : a.kind,
        a.level === undefined ? 1 : a.level,
        a.sentMs === undefined ? runMs : a.sentMs,
      ]);
      return v;
    });
  /** Ages every attack row of the room by `ms` more (inside an attack's transaction). */
  const age = (roomId: string, ms: number) => (q: Q) =>
    q(`update public.room_attacks set created_at = created_at - $2::integer * interval '1 millisecond' where room_id = $1`, [roomId, ms]);
  /** Dates every attack row of the room `ms` before the call's now() (inside an attack's transaction). */
  const ago = (roomId: string, ms: number) => (q: Q) =>
    q(`update public.room_attacks set created_at = now() - $2::integer * interval '1 millisecond' where room_id = $1`, [roomId, ms]);
  /** Rows from `from` to `to` of round 1, superuser writes, created `agoMs` before now(). */
  const seed = (roomId: string, from: string, to: string, seqs: number[], agoMs: number) =>
    db.sql(
      `insert into public.room_attacks (room_id, round, from_id, to_id, seq, kind, level, sent_ms, created_at)
       select $1, 1, $2, $3, s, 'tiny', 1, 0, now() - $5::integer * interval '1 millisecond' from unnest($4::integer[]) s`,
      [roomId, from, to, seqs, agoMs],
    );
  const rows = (roomId: string) =>
    db.sql<Json>(`select from_id, to_id, seq, kind, level, sent_ms from public.room_attacks where room_id = $1 order by from_id, seq`, [roomId]);
  const nudges = async (id: string) =>
    (await db.sql<{ n: number }>(`select count(*)::int as n from realtime.messages where topic = $1 and event = 'nudge'`, [`room:${id}`]))[0].n;
  const result = (roomId: string, uid: string, status = 'ok', standing: number | null = null) =>
    db.sql(`insert into public.room_results (room_id, round, user_id, status, score, hits, shots, accuracy, standing) values ($1, 1, $2, $3, 0, 0, 0, 0, $4)`, [
      roomId,
      uid,
      status,
      standing,
    ]);
  const submit = (uid: string, roomId: string, r: object | string) =>
    svc(`public.room_submit($1, $2, 1, $3::jsonb)`, [uid, roomId, typeof r === 'string' ? r : JSON.stringify(r)]);
  const durationOf = (s: StoredRoomSettings) => s.config.durationMs;

  describe('room_attack', () => {
    it("inserts and broadcasts 'attack' to the room topic; no nudge, no member write counted", async () => {
      const { id, members: [a, b] } = await playing(2);
      const nudged = await nudges(id);
      const acts = (await db.sql<{ acts_n: number }>(`select acts_n from public.room_members where room_id = $1 and user_id = $2`, [id, a]))[0].acts_n;
      expect(await attack(a, id, { to: b, seq: 1, kind: 'fog', level: 3 })).toBe('ok');
      expect(await rows(id)).toEqual([{ from_id: a, to_id: b, seq: 1, kind: 'fog', level: 3, sent_ms: RUN_MS }]);
      expect(await db.sql(`select topic, event, payload, private from realtime.messages where event = 'attack'`)).toEqual([
        { topic: `room:${id}`, event: 'attack', payload: { to: b, from: a, seq: 1 }, private: true },
      ]);
      // the nudge counts of rooms.test.ts stay as they are: an attack is no room change
      expect(await nudges(id)).toBe(nudged);
      expect((await db.sql<{ acts_n: number }>(`select acts_n from public.room_members where room_id = $1 and user_id = $2`, [id, a]))[0].acts_n).toBe(acts);
    });

    it('a failed broadcast never fails the insert', async () => {
      const { id, members: [a, b] } = await playing(2);
      expect(await attack(a, id, { to: b, seq: 1, failSend: true })).toBe('ok');
      expect(await rows(id)).toHaveLength(1);
      expect(await db.sql(`select * from realtime.messages where event = 'attack'`)).toEqual([]);
    });

    it('takes every one of the seven kinds and the levels 1 to 4', async () => {
      const { id, members: [a, b] } = await playing(2);
      let seq = 0;
      for (const kind of ATTACK_KINDS) expect([kind, await attack(a, id, { to: b, seq: ++seq, kind, prep: age(id, 2000) })]).toEqual([kind, 'ok']);
      for (const level of [1, 2, 3, 4]) expect([level, await attack(a, id, { to: b, seq: ++seq, level, prep: age(id, 2000) })]).toEqual([level, 'ok']);
      expect(ATTACK_KINDS).toHaveLength(7);
    });

    describe('refusals, one per code', () => {
      it("refuses a stranger, an unknown round and a caller whose account is gone: 'not_found'", async () => {
        const { id, members: [a, b] } = await playing(3);
        const stranger = await player();
        expect(await attack(stranger, id, { to: b, seq: 1 })).toBe('not_found');
        expect(await attack(a, id, { to: b, seq: 1, round: 2 })).toBe('not_found');
        expect(await attack(a, id, { to: b, seq: 1, room: crypto.randomUUID() })).toBe('not_found');
        await db.sql(`delete from auth.users where id = $1`, [a]);
        // the roster still names them, and their token lives on a while
        expect(await attack(a, id, { to: b, seq: 1 })).toBe('not_found');
        expect(await rows(id)).toEqual([]);
      });

      it("refuses every call on a classic round (no config.arcade): 'not_found', first and before the lock", async () => {
        const { id, members: [a, b, c] } = await playing(3, CLASSIC);
        expect(CLASSIC.config).not.toHaveProperty('arcade');
        // a call that would pass every other check
        expect(await attack(a, id, { to: b, seq: 1 })).toBe('not_found');
        // one that breaks every other rule still answers the first
        await result(id, c);
        expect(await attack(c, id, { to: c, seq: 0, kind: 'nuke', sentMs: RUN_MS + 5000, runMs: durationOf(CLASSIC) + 1 })).toBe('not_found');
        // the round row is not locked for it
        const locks = await db.as(user(a), async (q) => {
          await q(`select public.room_attack($1, 1, $2, 2, 'tiny', 1, $3)`, [id, b, RUN_MS]);
          return (await q<{ n: number }>(`select count(*)::int as n from pg_locks l where l.relation = 'public.room_rounds'::regclass and l.mode = 'RowShareLock' and l.pid = pg_backend_pid()`))[0].n;
        });
        expect(locks).toBe(0);
        expect(await rows(id)).toEqual([]);
        expect(await db.sql(`select * from realtime.messages where event = 'attack'`)).toEqual([]);

        // an arcade key that is JSON null is no arcade round either
        const arcade = await playing(2);
        await db.sql(`update public.room_rounds set config = config || '{"arcade": null}' where room_id = $1`, [arcade.id]);
        expect(await attack(arcade.members[0], arcade.id, { to: arcade.members[1], seq: 1 })).toBe('not_found');
      });

      it("refuses a round not yet open, past its length, or closed: 'closed'", async () => {
        const { id, members: [a, b, c] } = await playing(3);
        const dur = durationOf(SCORE_RACE);
        expect(await attack(a, id, { to: b, seq: 1, runMs: -1, sentMs: 0 })).toBe('closed');
        expect(await attack(a, id, { to: b, seq: 1, runMs: 0 })).toBe('ok');
        expect(await attack(b, id, { to: c, seq: 1, runMs: dur })).toBe('ok');
        expect(await attack(c, id, { to: a, seq: 1, runMs: dur + 1, sentMs: dur })).toBe('closed');
        await db.sql(`update public.room_rounds set closed_at = now() where room_id = $1`, [id]);
        expect(await attack(c, id, { to: a, seq: 1 })).toBe('closed');
      });

      it("refuses a caller with a result: 'done'", async () => {
        const { id, members: [a, b] } = await playing(3);
        expect(await submit(a, id, { status: 'ok', score: 10 })).toMatchObject({ fresh: true });
        expect(await attack(a, id, { to: b, seq: 1 })).toBe('done');
      });

      it(`refuses a caller holding a replay claim younger than ${ROOM_REPLAY_CLAIM_MS / 1000} s: 'judging'`, async () => {
        const { id, code, members: [a, b] } = await playing(3);
        expect(await svc(`public.room_round($1, $2, $3)`, [a, code, 1])).toMatchObject({ claim: 'ok' });
        expect(await attack(a, id, { to: b, seq: 1 })).toBe('judging');
        // another player's claim holds nobody else
        expect(await attack(b, id, { to: a, seq: 1 })).toBe('ok');
        const claimAt = (ms: number) => (q: Q) =>
          q(`update public.room_limits set at = now() - $2::integer * interval '1 millisecond' where user_id = $1 and kind = 'replay'`, [a, ms]);
        expect(await attack(a, id, { to: b, seq: 1, prep: claimAt(ROOM_REPLAY_CLAIM_MS - 1) })).toBe('judging');
        expect(await attack(a, id, { to: b, seq: 1, prep: claimAt(ROOM_REPLAY_CLAIM_MS) })).toBe('ok');
      });

      it("refuses a target off the roster, the caller, a target with a result, or one whose account is gone: 'bad_target'", async () => {
        const { id, members: [a, b, c, d] } = await playing(4);
        const stranger = await player();
        expect(await attack(a, id, { to: stranger, seq: 1 })).toBe('bad_target');
        expect(await attack(a, id, { to: a, seq: 1 })).toBe('bad_target');
        await result(id, b, 'dnf');
        expect(await attack(a, id, { to: b, seq: 1 })).toBe('bad_target');
        await db.sql(`delete from auth.users where id = $1`, [c]);
        expect(await attack(a, id, { to: c, seq: 1 })).toBe('bad_target');
        expect(await attack(a, id, { to: d, seq: 1 })).toBe('ok');
      });

      it("refuses a seq that does not rise, or is out of 1..1023: 'bad_seq'", async () => {
        const { id, members: [a, b] } = await playing(2);
        expect(await attack(a, id, { to: b, seq: 0 })).toBe('bad_seq');
        expect(await attack(a, id, { to: b, seq: -1 })).toBe('bad_seq');
        expect(await attack(a, id, { to: b, seq: 1024 })).toBe('bad_seq');
        expect(await attack(a, id, { to: b, seq: 3 })).toBe('ok');
        expect(await attack(a, id, { to: b, seq: 3, prep: age(id, 2000) })).toBe('bad_seq');
        expect(await attack(a, id, { to: b, seq: 2, prep: age(id, 2000) })).toBe('bad_seq');
        // seq rises per sender: b's own count starts over
        expect(await attack(b, id, { to: a, seq: 1, prep: age(id, 2000) })).toBe('ok');
        expect(await attack(a, id, { to: b, seq: 1023, prep: age(id, 2000) })).toBe('ok');
        expect(await attack(a, id, { to: b, seq: 1024, prep: age(id, 2000) })).toBe('bad_seq');
      });

      it("refuses sent_ms 3001 off the server's run time, out of 0..2000000, or a bad kind or level: 'bad_time'", async () => {
        const { id, members: [a, b] } = await playing(2);
        expect(await attack(a, id, { to: b, seq: 1, sentMs: RUN_MS + 3001 })).toBe('bad_time');
        expect(await attack(a, id, { to: b, seq: 1, sentMs: RUN_MS - 3001 })).toBe('bad_time');
        // within 3000 of the run time, but under the table's bound
        expect(await attack(a, id, { to: b, seq: 1, runMs: 0, sentMs: -1 })).toBe('bad_time');
        expect(await attack(a, id, { to: b, seq: 1, kind: 'nuke' })).toBe('bad_time');
        expect(await attack(a, id, { to: b, seq: 1, kind: 'TINY' })).toBe('bad_time');
        expect(await attack(a, id, { to: b, seq: 1, level: 0 })).toBe('bad_time');
        expect(await attack(a, id, { to: b, seq: 1, level: 5 })).toBe('bad_time');
        expect(await rows(id)).toEqual([]);
      });

      it("sent_ms over 2000000 is 'bad_time' even within 3000 of a run that long", async () => {
        const { id, members: [a, b] } = await playing(2);
        await db.sql(`update public.room_rounds set config = jsonb_set(config, '{durationMs}', '2100000') where room_id = $1`, [id]);
        expect(await attack(a, id, { to: b, seq: 1, runMs: 1_999_000, sentMs: 2_000_001 })).toBe('bad_time');
        expect(await attack(a, id, { to: b, seq: 1, runMs: 1_999_000, sentMs: 2_000_000 })).toBe('ok');
      });

      it("refuses past the send limits: 'too_fast' (the limits' own test is below)", async () => {
        const { id, members: [a, b, c] } = await playing(3);
        await seed(id, a, c, [1, 2, 3], 0);
        expect(await attack(a, id, { to: b, seq: 4 })).toBe('too_fast');
      });

      it('null arguments answer the first refusal that applies, never an error', async () => {
        const { id, members: [a, b] } = await playing(2);
        expect(await attack(a, id, { to: b, seq: 1, room: null })).toBe('not_found');
        expect(await attack(a, id, { to: b, seq: 1, round: null })).toBe('not_found');
        expect(await attack(a, id, { to: null, seq: 1 })).toBe('bad_target');
        expect(await attack(a, id, { to: b, seq: null })).toBe('bad_seq');
        expect(await attack(a, id, { to: b, seq: 1, sentMs: null })).toBe('bad_time');
        expect(await attack(a, id, { to: b, seq: 1, kind: null })).toBe('bad_time');
        expect(await attack(a, id, { to: b, seq: 1, level: null })).toBe('bad_time');
        expect(await rows(id)).toEqual([]);
      });

      it('answers the first refusal in order: not_found, closed, done, judging, bad_target, bad_seq, bad_time, too_fast', async () => {
        const { id, code, members: [a, b, c] } = await playing(3);
        const stranger = await player();
        const dur = durationOf(SCORE_RACE);
        // a: three rows to c in the last second (seq 1..3), a replay claim and a result
        await seed(id, a, c, [1, 2, 3], 0);
        expect(await svc(`public.room_round($1, $2, $3)`, [a, code, 1])).toMatchObject({ claim: 'ok' });
        await result(id, a);
        const worst: Attack = { to: a, seq: 2, sentMs: RUN_MS + 5000, runMs: dur + 1 };
        expect(await attack(stranger, id, worst)).toBe('not_found');
        expect(await attack(a, id, worst)).toBe('closed');
        expect(await attack(a, id, { ...worst, runMs: RUN_MS })).toBe('done');
        await db.sql(`delete from public.room_results where room_id = $1`, [id]);
        expect(await attack(a, id, { ...worst, runMs: RUN_MS })).toBe('judging');
        await db.sql(`delete from public.room_limits where user_id = $1`, [a]);
        expect(await attack(a, id, { ...worst, runMs: RUN_MS })).toBe('bad_target');
        expect(await attack(a, id, { ...worst, runMs: RUN_MS, to: b })).toBe('bad_seq');
        expect(await attack(a, id, { ...worst, runMs: RUN_MS, to: b, seq: 4 })).toBe('bad_time');
        expect(await attack(a, id, { to: b, seq: 4, prep: ago(id, 0) })).toBe('too_fast');
        expect(await attack(a, id, { to: b, seq: 4, prep: ago(id, 1000) })).toBe('ok');
      });
    });

    describe('limits', () => {
      it("sent_ms within 3000 of the server's run time, either side, is accepted", async () => {
        const { id, members: [a, b] } = await playing(2);
        expect(await attack(a, id, { to: b, seq: 1, sentMs: RUN_MS - 3000 })).toBe('ok');
        expect(await attack(a, id, { to: b, seq: 2, sentMs: RUN_MS + 3000, prep: age(id, 2000) })).toBe('ok');
        expect(await attack(a, id, { to: b, seq: 3, sentMs: RUN_MS + 3001, prep: age(id, 2000) })).toBe('bad_time');
        expect(await attack(a, id, { to: b, seq: 3, sentMs: RUN_MS - 3001, prep: age(id, 2000) })).toBe('bad_time');
      });

      it('a gap in seq is accepted (1 then 5)', async () => {
        const { id, members: [a, b] } = await playing(2);
        expect(await attack(a, id, { to: b, seq: 1 })).toBe('ok');
        expect(await attack(a, id, { to: b, seq: 5, prep: age(id, 2000) })).toBe('ok');
        expect(await attack(a, id, { to: b, seq: 4, prep: age(id, 2000) })).toBe('bad_seq');
        expect(await attack(a, id, { to: b, seq: 6, prep: age(id, 2000) })).toBe('ok');
        expect((await rows(id)).map((r) => r.seq)).toEqual([1, 5, 6]);
      });

      it(`${SENDS_PER_SEC} per second per sender, ${ARCADE_SENDS_MAX} per round, ${RECEIVED_PER_SEC} per second per target`, async () => {
        const { id, members: [a, b, c, d] } = await playing(4);
        // per sender: three to three targets (one each), then the fourth waits out the second
        expect(await attack(a, id, { to: b, seq: 1 })).toBe('ok');
        expect(await attack(a, id, { to: c, seq: 2 })).toBe('ok');
        expect(await attack(a, id, { to: d, seq: 3 })).toBe('ok');
        expect(await attack(a, id, { to: b, seq: 4 })).toBe('too_fast');
        expect(await attack(a, id, { to: b, seq: 4, prep: ago(id, 999) })).toBe('too_fast');
        expect(await attack(a, id, { to: b, seq: 4, prep: ago(id, 1000) })).toBe('ok');
        await db.sql(`delete from public.room_attacks where room_id = $1`, [id]);

        // per target: two from anyone in the last second
        expect(await attack(b, id, { to: a, seq: 1 })).toBe('ok');
        expect(await attack(c, id, { to: a, seq: 1 })).toBe('ok');
        expect(await attack(d, id, { to: a, seq: 1 })).toBe('too_fast');
        expect(await attack(d, id, { to: a, seq: 1, prep: ago(id, 999) })).toBe('too_fast');
        expect(await attack(d, id, { to: b, seq: 1 })).toBe('ok');
        expect(await attack(d, id, { to: a, seq: 2, prep: ago(id, 1000) })).toBe('ok');
        await db.sql(`delete from public.room_attacks where room_id = $1`, [id]);

        // per round: ARCADE_SENDS_MAX in all, whenever sent; others' rows do not count
        await seed(id, a, b, Array.from({ length: ARCADE_SENDS_MAX - 1 }, (_, i) => i + 1), 10_000);
        await seed(id, b, a, Array.from({ length: ARCADE_SENDS_MAX }, (_, i) => i + 1), 10_000);
        expect(await attack(a, id, { to: c, seq: ARCADE_SENDS_MAX })).toBe('ok');
        expect(await attack(a, id, { to: c, seq: ARCADE_SENDS_MAX + 1, prep: age(id, 10_000) })).toBe('too_fast');
        expect(await attack(b, id, { to: c, seq: ARCADE_SENDS_MAX + 1 })).toBe('too_fast');
        expect(await attack(c, id, { to: d, seq: 1 })).toBe('ok');
        expect((await db.sql<{ n: number }>(`select count(*)::int as n from public.room_attacks where room_id = $1 and from_id = $2`, [id, a]))[0].n).toBe(
          ARCADE_SENDS_MAX,
        );
      });

      it('two calls with one seq: one is ok and the other bad_seq', async () => {
        const { id, members: [a, b] } = await playing(2);
        const both = await Promise.all([attack(a, id, { to: b, seq: 1 }), attack(a, id, { to: b, seq: 1 })]);
        expect(both.sort()).toEqual(['bad_seq', 'ok']);
        expect(await rows(id)).toHaveLength(1);
      });

      it("serialises attacks per round: a member's call locks the round row (for update) before it checks; a stranger's does not", async () => {
        const { id, members: [a, b] } = await playing(2);
        const stranger = await player();
        const held = async (uid: string, a2: Attack) =>
          db.as(user(uid), async (q) => {
            const [{ v }] = await q<{ v: string }>(`select public.room_attack($1, 1, $2, $3, 'tiny', 1, $4) as v`, [id, a2.to, a2.seq, a2.sentMs ?? RUN_MS]);
            let lock: Json = {};
            await asSuper(q, async () => {
              [lock] = await q<Json>(
                `select
                   (select x.xmax::text = (txid_current() % 4294967296)::text from public.room_rounds x where x.room_id = $1 and x.round = 1) as row_locked,
                   (select count(*)::int from pg_locks l where l.relation = 'public.room_rounds'::regclass and l.mode = 'RowShareLock' and l.pid = pg_backend_pid()) as row_share`,
                [id],
              );
            });
            return { v, ...lock };
          });
        // a refusal that writes nothing still took the lock (so the checks ran under it)
        expect(await held(a, { to: b, seq: 0 })).toEqual({ v: 'bad_seq', row_locked: true, row_share: 1 });
        expect(await held(stranger, { to: b, seq: 1 })).toEqual({ v: 'not_found', row_locked: false, row_share: 0 });
      });
    });
  });

  describe('room_arcade', () => {
    it('returns only rows aimed at the caller, with atMs, and out lists players with results', async () => {
      const { id, members: [a, b, c, d] } = await playing(4);
      const at = async (from: string, to: string, seq: number, ms: number, kind = 'tiny', level = 1, sentMs = ms) =>
        db.sql(
          `insert into public.room_attacks (room_id, round, from_id, to_id, seq, kind, level, sent_ms, created_at)
           select $1, 1, $2, $3, $4, $5, $6, $7, x.go_at + $8::integer * interval '1 millisecond' from public.room_rounds x where x.room_id = $1 and x.round = 1`,
          [id, from, to, seq, kind, level, sentMs, ms],
        );
      await at(b, a, 1, 2000, 'rush', 2, 1990);
      await at(c, a, 1, 1500, 'fog', 4, 1400);
      await at(b, c, 2, 2500);
      await at(d, a, 1, 3000, 'mirror', 1, 3100);
      expect(await call(a, 'room_arcade($1, $2)', [id, 1])).toEqual({
        attacks: [
          { from: c, seq: 1, kind: 'fog', level: 4, sentMs: 1400, atMs: 1500 },
          { from: b, seq: 1, kind: 'rush', level: 2, sentMs: 1990, atMs: 2000 },
          { from: d, seq: 1, kind: 'mirror', level: 1, sentMs: 3100, atMs: 3000 },
        ],
        out: [],
      });
      expect(await call(b, 'room_arcade($1, $2)', [id, 1])).toEqual({ attacks: [], out: [] });
      expect(await call(c, 'room_arcade($1, $2)', [id, 1])).toMatchObject({ attacks: [{ from: b, seq: 2, atMs: 2500 }] });

      // out: the roster players with any result this round, in roster order
      await submit(d, id, { status: 'void', reason: 'replay' });
      await submit(b, id, { status: 'ok', score: 50 });
      expect(await call(a, 'room_arcade($1, $2)', [id, 1])).toMatchObject({ out: [b, d] });
      expect(await call(b, 'room_arcade($1, $2)', [id, 1])).toEqual({ attacks: [], out: [b, d] });
    });

    it("answers { error: 'not_found' } on a classic round, even to a roster player with rows aimed at them", async () => {
      const { id, members: [a, b] } = await playing(2, CLASSIC);
      await seed(id, b, a, [1], 0);
      await db.sql(`insert into public.room_results (room_id, round, user_id, status, score, hits, shots, accuracy) values ($1, 1, $2, 'ok', 1, 0, 0, 0)`, [id, b]);
      expect(await call(a, 'room_arcade($1, $2)', [id, 1])).toEqual({ error: 'not_found' });
      expect(await call(b, 'room_arcade($1, $2)', [id, 1])).toEqual({ error: 'not_found' });
    });

    it("answers a caller off the roster, an unknown round or null arguments with { error: 'not_found' }", async () => {
      const { id, members: [a] } = await playing(2);
      const stranger = await player();
      expect(await call(stranger, 'room_arcade($1, $2)', [id, 1])).toEqual({ error: 'not_found' });
      expect(await call(a, 'room_arcade($1, $2)', [id, 2])).toEqual({ error: 'not_found' });
      expect(await call(a, 'room_arcade($1, $2)', [null, 1])).toEqual({ error: 'not_found' });
      expect(await call(a, 'room_arcade($1, $2)', [id, null])).toEqual({ error: 'not_found' });
    });
  });

  describe('room_arcade_of', () => {
    it('is refused to authenticated and anon and returns all rows and results to service_role', async () => {
      const { id, members: [a, b, c] } = await playing(3, KNOCKOUT);
      for (const who of [ANON, user(a)]) {
        await expect(db.as(who, (q) => q(`select public.room_arcade_of($1, 1)`, [id]))).rejects.toThrow(DENIED);
      }
      expect(await svc(`public.room_arcade_of($1, $2)`, [id, 1])).toEqual({ attacks: [], results: [] });
      expect(await attack(a, id, { to: b, seq: 1, kind: 'drift', level: 2, sentMs: RUN_MS - 40 })).toBe('ok');
      expect(await attack(b, id, { to: c, seq: 7, kind: 'blackout', level: 4 })).toBe('ok');
      await submit(c, id, { status: 'ok', score: 120, standing: 1_000_000 + 4250 });
      await submit(b, id, { status: 'void', reason: 'replay' });
      const got = (await svc(`public.room_arcade_of($1, $2)`, [id, 1])) as { attacks: Json[]; results: Json[] };
      const [{ ms }] = await db.sql<{ ms: number[] }>(
        `select json_agg(public.room_ms(k.created_at) - public.room_ms(x.go_at) order by k.created_at, k.from_id) as ms
         from public.room_attacks k join public.room_rounds x on x.room_id = k.room_id and x.round = k.round where k.room_id = $1`,
        [id],
      );
      expect(got.attacks).toEqual([
        { from: a, to: b, seq: 1, kind: 'drift', level: 2, sentMs: RUN_MS - 40, atMs: ms[0] },
        { from: b, to: c, seq: 7, kind: 'blackout', level: 4, sentMs: RUN_MS, atMs: ms[1] },
      ]);
      expect(got.results).toEqual(
        [
          { user: b, status: 'void', standing: null },
          { user: c, status: 'ok', standing: 1_004_250 },
        ].sort((x, y) => (x.user < y.user ? -1 : 1)),
      );
      expect(await svc(`public.room_arcade_of($1, $2)`, [id, 2])).toEqual({ attacks: [], results: [] });
    });
  });

  describe('standing', () => {
    it('room_submit stores standing; room_settle ranks by standing then score', async () => {
      const { id, members: [a, b, c, d] } = await playing(4, KNOCKOUT);
      await submit(a, id, { status: 'ok', score: 900, standing: 30000 });
      await submit(b, id, { status: 'ok', score: 100, standing: 1_000_050 });
      await submit(c, id, { status: 'ok', score: 500, standing: 1_000_050 });
      await submit(d, id, { status: 'ok', score: 50 });
      const got = await db.sql<{ user_id: string; standing: number | null; place: number; points: number }>(
        `select user_id, standing, place, points from public.room_results where room_id = $1 order by place, user_id`,
        [id],
      );
      expect(got).toEqual([
        { user_id: c, standing: 1_000_050, place: 1, points: 3 },
        { user_id: b, standing: 1_000_050, place: 2, points: 2 },
        { user_id: a, standing: 30000, place: 3, points: 1 },
        { user_id: d, standing: null, place: 4, points: 0 },
      ]);
    });

    it('a standing that is not a finite JSON number is stored as null, never an error', async () => {
      const { id, members: [a] } = await playing(2, KNOCKOUT);
      const base = '{"status": "ok", "score": 1, "standing": %}';
      const cases: [string, number | null][] = [
        ['"NaN"', null],
        ['"Infinity"', null],
        ['"-Infinity"', null],
        ['"abc"', null],
        ['"123"', null],
        ['true', null],
        ['{}', null],
        ['[1]', null],
        ['null', null],
        ['1e400', null],
        ['-1e400', null],
        ['1050.25', 1050.25],
        ['-3', -3],
        ['0', 0],
      ];
      for (const [raw, want] of cases) {
        await db.sql(`delete from public.room_results where room_id = $1`, [id]);
        expect([raw, await submit(a, id, base.replace('%', raw))]).toMatchObject([raw, { fresh: true }]);
        const [{ standing }] = await db.sql<{ standing: number | null }>(`select standing from public.room_results where room_id = $1 and user_id = $2`, [id, a]);
        expect([raw, standing]).toEqual([raw, want]);
      }
      await db.sql(`delete from public.room_results where room_id = $1`, [id]);
      expect(await submit(a, id, { status: 'ok', score: 1 })).toMatchObject({ fresh: true });
      expect((await db.sql<{ standing: unknown }>(`select standing from public.room_results where room_id = $1`, [id]))[0].standing).toBeNull();
    });

    it('the table refuses a standing that is NaN or infinite', async () => {
      const { id, members: [a] } = await playing(2, KNOCKOUT);
      for (const v of ['NaN', 'Infinity', '-Infinity']) {
        await expect(db.sql(`insert into public.room_results (room_id, round, user_id, status, score, hits, shots, accuracy, standing) values ($1, 1, $2, 'ok', 0, 0, 0, 0, $3::double precision)`, [id, a, v])).rejects.toThrow(CHECK);
      }
    });

    describe('PLACE_STANDING_CASES give the same places in TS, the fake and SQL', () => {
      const usersFor = async (names: readonly string[]) => {
        const sorted = [...new Set(names)].sort();
        const ids = new Map(sorted.map((n, i) => [n, `00000000-0000-4000-8000-${String(i + 1).padStart(12, '0')}`]));
        for (const uid of ids.values()) await db.sql(`insert into auth.users (id) values ($1)`, [uid]);
        return ids;
      };
      const rosterOf = (ids: string[], size: number) => [
        ...ids,
        ...Array.from({ length: size - ids.length }, (_, i) => `ffffffff-0000-4000-8000-${String(i).padStart(12, '0')}`),
      ];

      for (const c of PLACE_STANDING_CASES) {
        it(c.name, async () => {
          expect(placeRound(c.rows, c.rosterSize)).toEqual(c.want);

          // the fake: its settle places by placeRound over the stored rows (Task 8 stores standing on submit)
          const t = Date.parse('2026-12-13T12:00:00.000Z');
          const s = emptyState();
          const fakeIds = new Map(c.rows.map((r) => [r.userId, `fake-${r.userId}`]));
          for (const uid of fakeIds.values()) s.users.push({ id: uid, avatarUrl: null });
          s.rooms = [
            {
              id: 'room',
              code: 'ABCD',
              host: null,
              public: false,
              locked: false,
              settings: KNOCKOUT,
              match: 1,
              createdAt: t,
              touchedAt: t,
              closedAt: null,
              members: [],
              rounds: [{ round: 1, match: 1, config: KNOCKOUT.config, seed: 1, twist: null, goAt: t - 30_000, deadline: t + 60_000, roster: rosterOf([...fakeIds.values()], c.rosterSize), closedAt: null }],
              results: c.rows.map(
                (r) =>
                  ({ round: 1, userId: fakeIds.get(r.userId)!, status: r.status, reason: null, score: r.score, standing: r.standing ?? null, hits: 0, shots: 0, accuracy: 0, place: null, points: null, at: t }) as FakeRoomResult,
              ),
            },
          ];
          fakeCloseRound(s, 'room', 1, t, () => {});
          const fakeNames = new Map([...fakeIds].map(([n, uid]) => [uid, n]));
          const fake = [...s.rooms[0].results]
            .sort((x, y) => x.place! - y.place! || (x.userId < y.userId ? -1 : 1))
            .map((g): Placed => ({ userId: fakeNames.get(g.userId)!, status: g.status, score: g.score, place: g.place!, points: g.points! }));
          expect(fake).toEqual(c.want);

          // the SQL
          const ids = await usersFor(c.rows.map((r) => r.userId));
          const names = new Map([...ids].map(([n, uid]) => [uid, n]));
          const [{ id }] = await db.sql<{ id: string }>(`insert into public.rooms (code, settings) values ('ABCD', '{}') returning id`);
          await db.sql(
            `insert into public.room_rounds (room_id, round, match, config, seed, go_at, deadline, roster)
             values ($1, 1, 1, '{}', 1, now() - interval '30 seconds', now() + interval '60 seconds', $2::uuid[])`,
            [id, rosterOf([...ids.values()], c.rosterSize)],
          );
          for (const r of c.rows) {
            await db.sql(
              `insert into public.room_results (room_id, round, user_id, status, score, hits, shots, accuracy, standing) values ($1, 1, $2, $3, $4, 0, 0, 0, $5)`,
              [id, ids.get(r.userId)!, r.status, r.score, r.standing ?? null],
            );
          }
          await db.sql(`select public.room_close_round($1, 1)`, [id]);
          const got = await db.sql<{ user_id: string; status: string; score: number; place: number; points: number }>(
            `select user_id, status, score, place, points from public.room_results where room_id = $1 order by place, user_id`,
            [id],
          );
          expect(got.map((g): Placed => ({ userId: names.get(g.user_id)!, status: g.status as Placed['status'], score: g.score, place: g.place, points: g.points }))).toEqual(c.want);
        });
      }
    });
  });

  describe('no direct access', () => {
    it('no table policy lets authenticated select room_attacks; clients have nothing on it', async () => {
      const { id, members: [a, b] } = await playing(2);
      expect(await attack(a, id, { to: b, seq: 1 })).toBe('ok');
      expect(await db.sql(`select policyname from pg_policies where schemaname = 'public' and tablename = 'room_attacks'`)).toEqual([]);
      expect(await db.sql(`select relrowsecurity from pg_class where oid = 'public.room_attacks'::regclass`)).toEqual([{ relrowsecurity: true }]);
      for (const who of [ANON, user(a), user(b)]) {
        await expect(db.as(who, (q) => q(`select * from public.room_attacks`))).rejects.toThrow(DENIED);
        await expect(db.as(who, (q) => q(`insert into public.room_attacks default values`))).rejects.toThrow(DENIED);
        await expect(db.as(who, (q) => q(`update public.room_attacks set level = 4`))).rejects.toThrow(DENIED);
        await expect(db.as(who, (q) => q(`delete from public.room_attacks`))).rejects.toThrow(DENIED);
      }
      // the server reads it (the judge goes through room_arcade_of)
      expect(await db.as(SERVICE, (q) => q(`select seq from public.room_attacks`))).toEqual([{ seq: 1 }]);
    });

    it('anon is denied room_attack and room_arcade; service_role is denied the member calls', async () => {
      const { id, members: [, b] } = await playing(2);
      for (const who of [ANON, SERVICE]) {
        await expect(db.as(who, (q) => q(`select public.room_attack($1, 1, $2, 1, 'tiny', 1, 0)`, [id, b]))).rejects.toThrow(DENIED);
        await expect(db.as(who, (q) => q(`select public.room_arcade($1, 1)`, [id]))).rejects.toThrow(DENIED);
      }
    });

    it('the table holds its bounds: seq 1..1023, sent_ms 0..2000000, level 1..4, the seven kinds', async () => {
      const { id, members: [a, b] } = await playing(2);
      const put = (seq: number, kind: string, level: number, sentMs: number) =>
        db.sql(`insert into public.room_attacks (room_id, round, from_id, to_id, seq, kind, level, sent_ms) values ($1, 1, $2, $3, $4, $5, $6, $7)`, [
          id,
          a,
          b,
          seq,
          kind,
          level,
          sentMs,
        ]);
      for (const [seq, kind, level, sentMs] of [
        [0, 'tiny', 1, 0],
        [1024, 'tiny', 1, 0],
        [1, 'nuke', 1, 0],
        [1, 'tiny', 0, 0],
        [1, 'tiny', 5, 0],
        [1, 'tiny', 1, -1],
        [1, 'tiny', 1, 2_000_001],
      ] as const) {
        await expect(put(seq, kind, level, sentMs)).rejects.toThrow(CHECK);
      }
      await put(1, 'fog', 4, 2_000_000);
      await put(1023, 'tiny', 1, 0);
      expect(await rows(id)).toHaveLength(2);
    });
  });
});
