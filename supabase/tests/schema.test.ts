import { PGlite } from '@electric-sql/pglite';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { BADGES } from '../../src/account/badges';
import { BANNERS, CUSTOM_BANNER, UNLOCK_RANK } from '../../src/account/banners';
import { BANNER_BYTES_MAX, BANNER_EXTS, BANNER_TYPES } from '../../src/account/bannerUpload';
import { RESERVED_HANDLES } from '../../src/account/handle';
import { AVATAR_HOSTS, avatarOk } from '../../src/account/profile';
import {
  DOCS_BYTES_MAX,
  DOCS_MAX,
  DOC_BYTES_MAX,
  RUNS_BYTES_MAX,
  RUNS_MAX,
  RUN_BYTES_MAX,
  RUN_MS_MAX,
  jsonbBytes,
} from '../../src/account/fake/limits';
import { openDb, type Db } from './harness';

describe('pglite', () => {
  it('switches roles and enforces row-level security', async () => {
    const pg = new PGlite();
    await pg.exec(`
      create role spike nologin;
      create table t (owner text not null);
      alter table t enable row level security;
      grant select, insert on t to spike;
      create policy own on t for insert to spike with check (owner = current_setting('spike.me', true));
    `);
    await pg.exec(`begin; set local role spike; select set_config('spike.me', 'a', true);`);
    expect((await pg.query(`select current_user as u`)).rows).toEqual([{ u: 'spike' }]);
    await pg.query(`insert into t values ('a')`);
    await expect(pg.query(`insert into t values ('b')`)).rejects.toThrow(/row-level security/);
    await pg.exec('rollback');
    await pg.close();
    // A fresh PGlite takes seconds to boot while the other database suites run beside it.
  }, 30_000);
});

const RLS = /row-level security/;
const DENIED = /permission denied/;

type Who = Parameters<Db['as']>[0];
const user = (uid: string): Who => ({ role: 'authenticated', uid });
const ANON: Who = { role: 'anon' };
const SERVICE: Who = { role: 'service_role' };
/**
 * The functions of schemas public and private that anon and authenticated may execute: the public
 * reads, and (in private, which the API does not expose) the check the logs bucket's read policy
 * calls. Every other function (the trigger functions, the internal ones, the server's) is closed
 * to them.
 */
const PUBLIC_READS = [
  'daily_me(integer,uuid)',
  'daily_page(integer,integer,integer)',
  'board_page(text,integer,timestamp with time zone,integer,integer)',
  'board_rank(text,integer,timestamp with time zone,uuid)',
  'profile_activity(uuid,date)',
  'profile_bests(uuid)',
  'profile_page(text)',
  'profile_recent(uuid)',
  'profile_series(uuid,text,integer)',
  'public_run(uuid,uuid)',
  'rooms_public(integer)',
  'season_podiums()',
  'private.log_readable(text)',
];
/**
 * The signed-in player's own calls: authenticated only (daily_days answers the caller's own days; the
 * room member calls act as the caller, room_peek is limited per caller, and room_topic_member is the Realtime channel policies' check).
 */
const OWN_READS = [
  'daily_days(uuid,integer,integer)',
  'room_seen(text)',
  'room_ready(text,boolean)',
  'room_watch(text,boolean)',
  'room_kick(text,uuid)',
  'room_make_host(text,uuid)',
  'room_public(text,boolean)',
  'room_lock(text,boolean)',
  'room_leave(text)',
  'room_topic_member(text)',
  'room_peek(text)',
  'room_state(text)',
  'room_new_match(text)',
];
const CLIENT_FUNCTIONS: Record<'anon' | 'authenticated', string[]> = { anon: PUBLIC_READS, authenticated: [...PUBLIC_READS, ...OWN_READS] };
const TABLES = ['profiles', 'runs', 'docs', 'submissions', 'reserved_handles'];
const RUN_COLS = '(user_id, id, at, drill, duration_ms, played_ms, score, accuracy, cm360, data)';
/** A JSON value of exactly `bytes` bytes as jsonb text (at least 9). */
const sized = (bytes: number) => ({ s: 'a'.repeat(bytes - 9) });

describe('schema', () => {
  let db: Db;
  let u1: string;
  let u2: string;

  // A fresh PGlite takes seconds to boot while the other database suites run beside it (as below).
  beforeAll(async () => {
    db = await openDb();
  }, 30_000);
  afterAll(async () => {
    await db.close();
  });
  beforeEach(async () => {
    await db.reset();
    u1 = await db.addUser();
    u2 = await db.addUser();
  });

  /**
   * A client writes runs and docs only once it has a profile (20261204000010_final_fixes.sql): gives
   * `uid` one (as the superuser) unless it has one already.
   */
  const ensureProfile = (uid: string) =>
    db.sql(`insert into public.profiles (id, handle) values ($1, $2) on conflict (id) do nothing`, [uid, `p${uid.replace(/-/g, '').slice(0, 15)}`]);

  /** Counts `uid`'s allowance from 30 days back (giving it a profile first), so the quota tests meet today's full caps. */
  const aged = async (uid: string) => {
    await ensureProfile(uid);
    await db.sql(`update public.profiles set quota_from = now() - interval '30 days' where id = $1`, [uid]);
  };

  /** Inserts a run as `who` (giving `uid` a profile first); `over` replaces columns of a valid row of `uid`. */
  const insertRun = async (who: Who, uid: string, over: Record<string, unknown> = {}) => {
    await ensureProfile(uid);
    const row: Record<string, unknown> = {
      user_id: uid,
      id: crypto.randomUUID(),
      at: '2026-12-04T10:00:00.000Z',
      drill: 'gridshot',
      duration_ms: 60_000,
      played_ms: 60_000,
      score: 1000,
      accuracy: 0.9,
      cm360: 34,
      data: JSON.stringify({ drill: 'gridshot' }),
      ...over,
    };
    const cols = Object.keys(row);
    const text = `insert into public.runs (${cols.join(', ')}) values (${cols.map((c, i) => (c === 'data' ? `$${i + 1}::jsonb` : `$${i + 1}`)).join(', ')})`;
    return db.as(who, (q) => q(text, Object.values(row)));
  };
  const insertDoc = async (who: Who, uid: string, id: string, data: unknown, changedAt: string) => {
    await ensureProfile(uid);
    return db.as(who, (q) =>
      q(`insert into public.docs (user_id, kind, id, data, changed_at) values ($1, 'preset', $2, $3::jsonb, $4)`, [
        uid,
        id,
        JSON.stringify(data),
        changedAt,
      ]),
    );
  };
  const insertProfile = (uid: string, handle: string) =>
    db.as(user(uid), (q) => q(`insert into public.profiles (id, handle) values ($1, $2)`, [uid, handle]));
  const setHandle = (uid: string, handle: string) =>
    db.as(user(uid), (q) => q(`update public.profiles set handle = $1 where id = $2`, [handle, uid]));
  const setAvatar = (uid: string, url: string) =>
    db.as(user(uid), (q) => q(`update public.profiles set avatar_url = $1 where id = $2 returning id`, [url, uid]));

  it('a client cannot insert a verified run', async () => {
    await insertRun(user(u1), u1);
    await expect(insertRun(user(u1), u1, { verified: true })).rejects.toThrow(RLS);
    await expect(insertRun(user(u1), u1, { held: true })).rejects.toThrow(RLS);
    await expect(insertRun(user(u1), u1, { hidden: true })).rejects.toThrow(RLS);
    await expect(insertRun(user(u1), u1, { log_path: 'logs/x.gz' })).rejects.toThrow(RLS);
    await expect(insertRun(user(u1), u2)).rejects.toThrow(RLS);
    expect(await db.sql(`select user_id from public.runs`)).toEqual([{ user_id: u1 }]);
  });

  it('a client without a profile writes no run or doc', async () => {
    const row = `values ($1, gen_random_uuid(), now(), 'gridshot', 60000, 60000, 1, 1, 34, '{}')`;
    await expect(db.as(user(u1), (q) => q(`insert into public.runs ${RUN_COLS} ${row}`, [u1]))).rejects.toThrow(RLS);
    await expect(
      db.as(user(u1), (q) => q(`insert into public.docs (user_id, kind, id, data, changed_at) values ($1, 'preset', 'p1', '{}', now())`, [u1])),
    ).rejects.toThrow(RLS);
    await insertProfile(u1, 'player_one');
    await db.as(user(u1), (q) => q(`insert into public.runs ${RUN_COLS} ${row}`, [u1]));
    await db.as(user(u1), (q) => q(`insert into public.docs (user_id, kind, id, data, changed_at) values ($1, 'preset', 'p1', '{}', now())`, [u1]));
    expect(await db.sql(`select (select count(*)::int from public.runs) as runs, (select count(*)::int from public.docs) as docs`)).toEqual([{ runs: 1, docs: 1 }]);
  });

  it('a full database takes no more client writes (capacity), but the server\'s and a client\'s deletes', async () => {
    await insertRun(user(u1), u1);
    await insertDoc(user(u1), u1, 'p1', {}, '2026-12-04T10:00:00.000Z');
    expect(await db.sql(`select public.capacity_full() as full`)).toEqual([{ full: false }]);
    // The guard's answer as cached a moment ago: full.
    await db.sql(`insert into public.capacity (id, full_now, checked_at) values (1, true, now()) on conflict (id) do update set full_now = true, checked_at = now()`);
    const row = `values ($1, gen_random_uuid(), now(), 'gridshot', 60000, 60000, 1, 1, 34, '{}')`;
    await expect(db.as(user(u1), (q) => q(`insert into public.runs ${RUN_COLS} ${row}`, [u1]))).rejects.toThrow(/capacity/);
    await expect(
      db.as(user(u1), (q) => q(`insert into public.docs (user_id, kind, id, data, changed_at) values ($1, 'preset', 'p2', '{}', now())`, [u1])),
    ).rejects.toThrow(/capacity/);
    await expect(db.as(user(u1), (q) => q(`update public.docs set data = '{"v": 1}', changed_at = '2030-01-01T00:00:00Z' where id = 'p1'`))).rejects.toThrow(/capacity/);
    // Nothing written is nothing refused: a push of runs already there passes.
    const [{ id }] = await db.sql<{ id: string }>(`select id from public.runs`);
    await db.as(user(u1), (q) => q(`insert into public.runs ${RUN_COLS} values ($1, $2, now(), 'gridshot', 60000, 60000, 1, 1, 34, '{}') on conflict do nothing`, [u1, id]));
    expect(await db.as(user(u1), (q) => q(`delete from public.docs where id = 'p1' returning id`))).toEqual([{ id: 'p1' }]);
    await insertRun(SERVICE, u1, { verified: true });
    expect(await db.sql(`select count(*)::int as n from public.runs`)).toEqual([{ n: 2 }]);
    // A cached answer older than 60 s is measured again (this database is small): writes go on.
    await db.sql(`update public.capacity set checked_at = now() - interval '61 seconds'`);
    await db.as(user(u1), (q) => q(`insert into public.runs ${RUN_COLS} ${row}`, [u1]));
    const [cache] = await db.sql<{ full_now: boolean; age: number }>(`select full_now, extract(epoch from now() - checked_at)::float as age from public.capacity`);
    expect(cache.full_now).toBe(false);
    expect(cache.age).toBeLessThan(5);
  });

  it('the capacity cache is no client\'s to read or write', async () => {
    for (const who of [user(u1), ANON]) {
      await expect(db.as(who, (q) => q(`select * from public.capacity`))).rejects.toThrow(DENIED);
      await expect(db.as(who, (q) => q(`update public.capacity set full_now = false`))).rejects.toThrow(DENIED);
    }
  });

  it('the service role reads and writes every table, now and later', async () => {
    const tables = await db.sql<{ t: string; ok: boolean }>(
      `select tablename as t,
              has_table_privilege('service_role', format('public.%I', tablename), 'select, insert, update, delete') as ok
       from pg_tables where schemaname = 'public'`,
    );
    expect(tables.length).toBeGreaterThanOrEqual(TABLES.length);
    expect(tables.filter((x) => !x.ok)).toEqual([]);
    expect(await db.sql(`select count(*)::int as n from pg_indexes where indexname = 'runs_board'`)).toEqual([{ n: 0 }]);
  });

  it('a bio holds no control characters', async () => {
    await insertProfile(u1, 'player_one');
    const setBio = (bio: string) => db.as(user(u1), (q) => q(`update public.profiles set bio = $1 where id = $2`, [bio, u1]));
    await setBio('a b é');
    for (const bad of ['a\nb', 'a\tb', 'a\u0007b', 'a\rb']) await expect(setBio(bad)).rejects.toThrow(/profiles_bio_plain/);
  });

  it('the service role sets verified, held and hidden', async () => {
    await insertRun({ role: 'service_role' }, u1, { verified: true, held: true, hidden: true, log_path: 'logs/x.gz' });
    const rows = await db.as({ role: 'service_role' }, (q) => q(`update public.runs set held = false returning held`));
    expect(rows).toEqual([{ held: false }]);
  });

  it('a client cannot update or delete a run', async () => {
    await insertRun(user(u1), u1);
    await expect(db.as(user(u1), (q) => q(`update public.runs set verified = true`))).rejects.toThrow(DENIED);
    await expect(db.as(user(u1), (q) => q(`update public.runs set score = 2`))).rejects.toThrow(DENIED);
    await expect(db.as(user(u1), (q) => q(`delete from public.runs`))).rejects.toThrow(DENIED);
  });

  it('a client deletes its own docs only', async () => {
    await insertDoc(user(u1), u1, 'p1', {}, '2026-12-04T10:00:00.000Z');
    await insertDoc(user(u1), u1, 'p2', {}, '2026-12-04T10:00:00.000Z');
    await insertDoc(user(u2), u2, 'p1', {}, '2026-12-04T10:00:00.000Z');
    expect(await db.as(user(u2), (q) => q(`delete from public.docs where user_id = $1 returning id`, [u1]))).toEqual([]);
    expect(await db.as(user(u1), (q) => q(`delete from public.docs where id = 'p1' returning user_id`))).toEqual([{ user_id: u1 }]);
    expect(await db.sql(`select user_id, id from public.docs order by id, user_id`)).toEqual(
      [
        { user_id: u2, id: 'p1' },
        { user_id: u1, id: 'p2' },
      ],
    );
    await expect(db.as(ANON, (q) => q(`delete from public.docs`))).rejects.toThrow(DENIED);
  });

  it('a client cannot get round the rules with an upsert or a truncate', async () => {
    await insertRun(user(u1), u1);
    const [{ id }] = await db.sql<{ id: string }>(`select id from public.runs`);
    const upsert = (runId: string, tail: string) =>
      db.as(user(u1), (q) =>
        q(`insert into public.runs ${RUN_COLS} values ($1, $2, now(), 'gridshot', 60000, 60000, 1, 1, 34, '{}') ${tail}`, [u1, runId]),
      );
    await expect(upsert(id, `on conflict (user_id, id) do update set verified = true`)).rejects.toThrow(DENIED);
    await expect(upsert(id, `on conflict (user_id, id) do update set score = 2`)).rejects.toThrow(DENIED);
    for (const runId of [id, crypto.randomUUID()]) {
      await expect(
        db.as(user(u1), (q) =>
          q(
            `insert into public.runs (user_id, id, at, drill, duration_ms, played_ms, score, accuracy, cm360, data, verified)
             values ($1, $2, now(), 'gridshot', 60000, 60000, 1, 1, 34, '{}', true) on conflict do nothing`,
            [u1, runId],
          ),
        ),
      ).rejects.toThrow(RLS);
    }
    expect(await db.sql(`select verified, score from public.runs`)).toEqual([{ verified: false, score: 1000 }]);
    for (const who of [user(u1), ANON]) {
      for (const t of TABLES) await expect(db.as(who, (q) => q(`truncate public.${t}`))).rejects.toThrow(DENIED);
    }
  });

  it('tables made later start closed to clients', async () => {
    await db.sql(`begin`);
    try {
      await db.sql(`create table public.later (x int)`);
      const [row] = await db.sql(
        `select has_table_privilege('anon', 'public.later', 'select') as anon,
                has_table_privilege('authenticated', 'public.later', 'select') as auth,
                has_table_privilege('service_role', 'public.later', 'select') as service`,
      );
      expect(row).toEqual({ anon: false, auth: false, service: true });
    } finally {
      await db.sql(`rollback`);
    }
  });

  it('clients execute only the functions on the allow-list', async () => {
    const fns = await db.sql<{ fn: string; anon: boolean; auth: boolean }>(
      `select p.oid::regprocedure::text as fn,
              has_function_privilege('anon', p.oid, 'execute') as anon,
              has_function_privilege('authenticated', p.oid, 'execute') as auth
       from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname in ('public', 'private')`,
    );
    expect(fns.length).toBeGreaterThanOrEqual(5);
    expect(fns.filter((f) => f.anon).map((f) => f.fn).sort()).toEqual([...CLIENT_FUNCTIONS.anon].sort());
    expect(fns.filter((f) => f.auth).map((f) => f.fn).sort()).toEqual([...CLIENT_FUNCTIONS.authenticated].sort());
  });

  it('every function of public and private pins its search_path, and the quotas count with definer rights', async () => {
    const fns = await db.sql<{ name: string; config: string[] | null; definer: boolean; owner: string }>(
      `select proname as name, proconfig as config, prosecdef as definer, pg_get_userbyid(proowner) as owner
       from pg_proc where pronamespace in ('public'::regnamespace, 'private'::regnamespace) order by proname`,
    );
    for (const f of fns) expect([f.name, f.config]).toEqual([f.name, ['search_path=""']]);
    const quotas = fns.filter((f) => f.name.endsWith('_quota'));
    expect(quotas.map(({ name, definer, owner }) => ({ name, definer, owner }))).toEqual([
      { name: 'docs_quota', definer: true, owner: 'postgres' },
      { name: 'runs_quota', definer: true, owner: 'postgres' },
    ]);
  });

  it('a client reads only its own runs, docs, submissions and profile row', async () => {
    await insertProfile(u1, 'player_one');
    await insertRun(user(u1), u1);
    await insertDoc(user(u1), u1, 'p1', { name: 'a' }, '2026-12-04T10:00:00.000Z');
    await db.sql(`insert into public.submissions (ticket_id, user_id, run_id) values ($1, $2, $3)`, [
      crypto.randomUUID(),
      u1,
      crypto.randomUUID(),
    ]);
    const tables = ['profiles', 'runs', 'docs', 'submissions'];
    for (const t of tables) {
      expect(await db.as(user(u1), (q) => q(`select count(*)::int as n from public.${t}`))).toEqual([{ n: 1 }]);
      expect(await db.as(user(u2), (q) => q(`select count(*)::int as n from public.${t}`))).toEqual([{ n: 0 }]);
    }
    for (const t of TABLES) {
      await expect(db.as(ANON, (q) => q(`select * from public.${t}`))).rejects.toThrow(DENIED);
    }
    await expect(db.as(user(u1), (q) => q(`select * from public.reserved_handles`))).rejects.toThrow(DENIED);
    await expect(
      db.as(user(u1), (q) => q(`insert into public.submissions (ticket_id, user_id, run_id) values ($1, $2, $1)`, [crypto.randomUUID(), u1])),
    ).rejects.toThrow(DENIED);
  });

  it('a client cannot edit another\'s profile', async () => {
    await insertProfile(u1, 'player_one');
    await insertProfile(u2, 'player_two');
    expect(await db.as(user(u2), (q) => q(`update public.profiles set bio = 'x' where id = $1 returning id`, [u1]))).toEqual([]);
    expect(await db.sql(`select bio from public.profiles where id = $1`, [u1])).toEqual([{ bio: '' }]);
    for (const set of [
      `banned = true`,
      `banner_hidden = true`,
      `banner_ext = 'png', banner_at = now()`,
      `banner_busy_until = null`,
      `banner_day = null`,
      `banner_day_count = 0`,
      `created_at = now()`,
      `handle_changed_at = null`,
      `id = '${u2}'`,
    ]) {
      await expect(db.as(user(u1), (q) => q(`update public.profiles set ${set} where id = $1`, [u1]))).rejects.toThrow(DENIED);
    }
    const u3 = await db.addUser();
    await expect(
      db.as(user(u3), (q) => q(`insert into public.profiles (id, handle, banned) values ($1, 'player_three', false)`, [u3])),
    ).rejects.toThrow(DENIED);
    await expect(insertProfile(u1, 'player_four')).rejects.toThrow(/duplicate key/);
    await expect(db.as(user(u3), (q) => q(`insert into public.profiles (id, handle) values ($1, 'player_five')`, [u2]))).rejects.toThrow(RLS);
  });

  it('handles', async () => {
    await expect(insertProfile(u1, 'Admin')).rejects.toThrow(/profiles_handle_check/);
    await expect(insertProfile(u1, 'ab')).rejects.toThrow(/profiles_handle_check/);
    await expect(insertProfile(u1, 'admin')).rejects.toThrow(/handle_reserved/);
    await insertProfile(u1, 'player_one');
    await expect(insertProfile(u2, 'player_one')).rejects.toThrow(/profiles_handle_key/);
    await insertProfile(u2, 'player_two');
    await expect(setHandle(u2, 'player_one')).rejects.toThrow(/profiles_handle_key/);
    await expect(setHandle(u1, 'support')).rejects.toThrow(/handle_reserved/);

    // The first change is free; the next waits 30 days.
    await setHandle(u1, 'player_uno');
    const [{ handle_changed_at: changed }] = await db.sql<{ handle_changed_at: Date }>(
      `select handle_changed_at from public.profiles where id = $1`,
      [u1],
    );
    expect(Date.now() - changed.getTime()).toBeLessThan(60_000);
    await expect(setHandle(u1, 'player_eins')).rejects.toThrow(/handle_cooldown/);

    // Saving other columns, or the same handle, is not a change.
    await db.as(user(u1), (q) => q(`update public.profiles set handle = 'player_uno', bio = 'hi' where id = $1`, [u1]));

    await db.sql(`update public.profiles set handle_changed_at = now() - interval '31 days' where id = $1`, [u1]);
    await setHandle(u1, 'player_eins');
    expect(await db.sql(`select handle from public.profiles where id = $1`, [u1])).toEqual([{ handle: 'player_eins' }]);
  });

  it('avatar hosts', async () => {
    // Since 20261204000015_avatars_own.sql the client writes no avatar_url (its insert grant stays
    // until the final step), so the hosts are the server's table: a provider's picture on exactly one
    // of AVATAR_HOSTS is stored as none, anything else is refused, as avatarOk says.
    await insertProfile(u1, 'player_one');
    const serve = (url: string) =>
      db.as(SERVICE, (q) => q<{ avatar_url: string | null }>(`update public.profiles set avatar_url = $1 where id = $2 returning avatar_url`, [url, u1]));
    await expect(serve('https://evil.com/a.png')).rejects.toThrow(/profiles_avatar_url_check/);
    expect(await serve('https://cdn.discordapp.com/avatars/1/a.png')).toEqual([{ avatar_url: null }]);
    // Pre-flight N12: every host of the code passes, and the database agrees with avatarOk.
    const urls = [
      ...AVATAR_HOSTS.map((h) => `https://${h}/a.png`),
      'https://cdn.discordapp.com.evil.com/a.png',
      'https://evil.cdn.discordapp.com/a.png',
      'http://cdn.discordapp.com/a.png',
      'https://u@cdn.discordapp.com/a.png',
      'https://cdn.discordapp.com@evil.com/a.png',
      'https://cdn.discordapp.com:8443/a.png',
      'https://lh3.googleusercontent.com.evil.com/a',
    ];
    for (const url of urls) {
      const ok = await serve(url).then(
        (rows) => {
          // Taken, and stored as none.
          expect([url, rows]).toEqual([url, [{ avatar_url: null }]]);
          return true;
        },
        (e: Error) => {
          expect(e.message).toMatch(/profiles_avatar_url_check/);
          return false;
        },
      );
      expect([url, ok]).toEqual([url, avatarOk(url)]);
    }
    expect(AVATAR_HOSTS.every((h) => avatarOk(`https://${h}/a.png`))).toBe(true);
    // Stricter than avatarOk, which sees no port once URL drops the default one.
    await expect(serve('https://pbs.twimg.com:443/u/1')).rejects.toThrow(/profiles_avatar_url_check/);

    // The client's grants: no update of avatar_url; its insert, until the final step.
    expect(
      await db.sql(
        `select has_column_privilege('authenticated', 'public.profiles', 'avatar_url', 'UPDATE') as update,
                has_column_privilege('authenticated', 'public.profiles', 'avatar_url', 'INSERT') as insert`,
      ),
    ).toEqual([{ update: false, insert: true }]);
    await expect(setAvatar(u1, 'https://cdn.discordapp.com/avatars/1/a.png')).rejects.toMatchObject({ code: '42501' });
  });

  it('banners: a client stores a banner of the list or custom, and never banner_hidden', async () => {
    await insertProfile(u1, 'player_one');
    const setBanner = (v: string | null) =>
      db.as(user(u1), (q) => q<{ banner: string | null }>(`update public.profiles set banner = $1 where id = $2 returning banner`, [v, u1]));
    // Any id may be stored; profile_page decides what shows.
    for (const v of [...BANNERS.map((b) => b.id), CUSTOM_BANNER, null]) expect(await setBanner(v)).toEqual([{ banner: v }]);
    for (const v of ['', 'Grid', 'nope', 'first-', 'first-gridshot ', 'first-nope']) await expect(setBanner(v)).rejects.toThrow(/profiles_banner_check/);
    await expect(db.as(user(u1), (q) => q(`update public.profiles set banner_hidden = true where id = $1`, [u1]))).rejects.toThrow(DENIED);
    await expect(db.as(user(u2), (q) => q(`insert into public.profiles (id, handle, banner) values ($1, 'player_two', 'grid')`, [u2]))).rejects.toThrow(
      DENIED,
    );
    expect(await db.sql(`select banner, banner_hidden from public.profiles where id = $1`, [u1])).toEqual([{ banner: null, banner_hidden: false }]);
    await db.as(SERVICE, (q) => q(`update public.profiles set banner_hidden = true where id = $1`, [u1]));
    expect(await db.sql(`select banner_hidden from public.profiles where id = $1`, [u1])).toEqual([{ banner_hidden: true }]);
  });

  describe('the banners bucket', () => {
    // No `returning`: it would ask the select policy too, and the insert's own refusal is the point.
    const put = async (who: Who, name: string, bucket = 'banners') => {
      await db.as(who, (q) => q(`insert into storage.objects (bucket_id, name) values ($1, $2)`, [bucket, name]));
      return db.sql(`select name from storage.objects where bucket_id = $1 and name = $2`, [bucket, name]);
    };
    const names = async (who: Who) =>
      (await db.as(who, (q) => q<{ name: string }>(`select name from storage.objects where bucket_id = 'banners' order by name`))).map((r) => r.name);

    it('is public, 1 MiB at most, png, jpeg and webp only, whatever a bucket made before held', async () => {
      const row = { id: 'banners', name: 'banners', public: true, file_size_limit: BANNER_BYTES_MAX, allowed_mime_types: Object.values(BANNER_TYPES) };
      const read = () => db.sql(`select id, name, public, file_size_limit, allowed_mime_types from storage.buckets where id = 'banners'`);
      expect(await read()).toEqual([row]);
      expect(row.allowed_mime_types).toEqual(['image/png', 'image/jpeg', 'image/webp']);
      // The migration's insert again, over a bucket made by hand: private, unlimited, any type.
      const migration = readFileSync(new URL('../migrations/20261204000008_banner_bucket.sql', import.meta.url), 'utf8');
      const insert = /insert into storage\.buckets[\s\S]*?;/.exec(migration)![0];
      const limits = readFileSync(new URL('../migrations/20261204000009_banner_limits.sql', import.meta.url), 'utf8');
      const lower = /update storage\.buckets[\s\S]*?;/.exec(limits)![0];
      await db.sql(`update storage.buckets set public = false, file_size_limit = null, allowed_mime_types = array['image/svg+xml', 'image/gif'] where id = 'banners'`);
      await db.sql(insert);
      await db.sql(lower);
      expect(await read()).toEqual([row]);
    });

    it('no client writes, reads or removes an object of it, not even under their own names; the server does', async () => {
      for (const who of [user(u1), ANON]) {
        for (const ext of BANNER_EXTS) await expect(put(who, `${u1}/banner.${ext}`), `${who.role} ${ext}`).rejects.toThrow(RLS);
      }
      for (const ext of BANNER_EXTS) expect(await put(SERVICE, `${u1}/banner.${ext}`)).toEqual([{ name: `${u1}/banner.${ext}` }]);
      await put(SERVICE, `${u2}/banner.png`);
      for (const who of [user(u1), user(u2), ANON]) {
        expect(await names(who)).toEqual([]);
        expect(await db.as(who, (q) => q(`update storage.objects set metadata = null, name = name where bucket_id = 'banners' returning name`))).toEqual([]);
        expect(await db.as(who, (q) => q(`delete from storage.objects where bucket_id = 'banners' returning name`))).toEqual([]);
      }
      expect(await db.sql(`select count(*)::int as n from storage.objects where bucket_id = 'banners'`)).toEqual([{ n: 4 }]);
      const all = (await db.as(SERVICE, (q) => q<{ name: string }>(`delete from storage.objects where bucket_id = 'banners' returning name`))).map((r) => r.name);
      expect(all).toHaveLength(4);
    });

    it('a write stays refused even were a select policy to open the bucket\'s rows', async () => {
      // A delete or an update reaches only rows a select policy shows: opened here for the test, so
      // the missing write policies are what stop the player.
      await db.sql(`create policy test_open on storage.objects for select to authenticated using (true)`);
      try {
        await put(SERVICE, `${u1}/banner.png`);
        expect(await names(user(u1))).toEqual([`${u1}/banner.png`]);
        expect(await db.as(user(u1), (q) => q(`delete from storage.objects where bucket_id = 'banners' returning name`))).toEqual([]);
        expect(await db.as(user(u1), (q) => q(`update storage.objects set metadata = null where bucket_id = 'banners' returning name`))).toEqual([]);
        await expect(put(user(u1), `${u1}/banner.webp`)).rejects.toThrow(RLS);
      } finally {
        await db.sql(`drop policy test_open on storage.objects`);
      }
    });
  });

  it('the banner stamp is the server\'s: no client sets it, both columns go together, a known extension only', async () => {
    await insertProfile(u1, 'player_one');
    const stamp = (who: Who, ext: string | null, at: string | null) =>
      db.as(who, (q) => q(`update public.profiles set banner_ext = $1, banner_at = $2 where id = $3`, [ext, at, u1]));
    await expect(stamp(user(u1), 'png', '2026-12-04T10:00:00Z')).rejects.toThrow(DENIED);
    await expect(db.as(user(u2), (q) => q(`insert into public.profiles (id, handle, banner_ext, banner_at) values ($1, 'player_two', 'png', now())`, [u2]))).rejects.toThrow(DENIED);
    await stamp(SERVICE, 'webp', '2026-12-04T10:00:00.123Z');
    // The owner reads their own stamp.
    expect(await db.as(user(u1), (q) => q(`select banner_ext, banner_at from public.profiles`))).toEqual([{ banner_ext: 'webp', banner_at: new Date('2026-12-04T10:00:00.123Z') }]);
    await stamp(SERVICE, null, null);
    for (const [ext, at] of [
      ['png', null],
      [null, '2026-12-04T10:00:00Z'],
      ['gif', '2026-12-04T10:00:00Z'],
      ['jpeg', '2026-12-04T10:00:00Z'],
    ] as const) {
      await expect(stamp(SERVICE, ext, at), `${ext} ${at}`).rejects.toThrow(/profiles_banner_stamp_check/);
    }
  });

  it('the database\'s banners are BANNERS', async () => {
    // The check's list, read back from the catalog.
    const [{ def }] = await db.sql<{ def: string }>(
      `select pg_get_constraintdef(oid) as def from pg_constraint where conname = 'profiles_banner_check'`,
    );
    const ids = [...def.matchAll(/'([^']*)'::text/g)].map((m) => m[1]);
    expect(ids).toEqual([...BANNERS.map((b) => b.id), CUSTOM_BANNER]);
    // What unlocks each, in the same order.
    const rows = await db.sql(`select * from public.banners()`);
    expect(rows).toEqual(
      BANNERS.map((b) => ({
        id: b.id,
        max_rank: 'unlock' in b ? UNLOCK_RANK[b.unlock.kind] : null,
        drill: 'unlock' in b && 'drill' in b.unlock ? b.unlock.drill : null,
      })),
    );
  });

  it('the database\'s badges are BADGES', async () => {
    const idsOf = async (name: string) => {
      const [{ def }] = await db.sql<{ def: string }>(`select pg_get_constraintdef(oid) as def from pg_constraint where conname = $1`, [name]);
      return [...def.matchAll(/'([^']*)'::text/g)].map((m) => m[1]);
    };
    const ids = BADGES.map((b) => b.id);
    expect(await idsOf('badges_badge_check')).toEqual(ids);
    expect(await idsOf('profiles_badge_check')).toEqual(ids);
    expect(await db.sql(`select * from public.badge_list()`)).toEqual(ids.map((id, i) => ({ id, ord: i + 1 })));
  });

  it('docs keep the newest', async () => {
    await insertDoc(user(u1), u1, 'p1', { v: 1 }, '2026-12-04T10:00:00.000Z');
    // Move updated_at back without the trigger, so a change to it is plain to see.
    await db.sql(`set session_replication_role = replica`);
    await db.sql(`update public.docs set updated_at = '2000-01-01T00:00:00Z'`);
    await db.sql(`reset session_replication_role`);
    const read = () => db.as(user(u1), (q) => q<{ data: unknown; updated_at: Date }>(`select data, updated_at from public.docs`));

    for (const older of ['2026-12-04T09:00:00.000Z', '2026-12-04T10:00:00.000Z']) {
      const updated = await db.as(user(u1), (q) =>
        q(`update public.docs set data = '{"v": 0}', changed_at = $1 where id = 'p1' returning id`, [older]),
      );
      expect(updated).toEqual([]);
    }
    const [kept] = await read();
    expect(kept.data).toEqual({ v: 1 });
    expect(kept.updated_at.toISOString()).toBe('2000-01-01T00:00:00.000Z');

    // An upsert takes the same path.
    await db.as(user(u1), (q) =>
      q(
        `insert into public.docs (user_id, kind, id, data, changed_at) values ($1, 'preset', 'p1', '{"v": 0}', '2026-12-04T08:00:00Z')
         on conflict (user_id, kind, id) do update set data = excluded.data, changed_at = excluded.changed_at`,
        [u1],
      ),
    );
    expect((await read())[0].data).toEqual({ v: 1 });

    await db.as(user(u1), (q) => q(`update public.docs set data = '{"v": 2}', changed_at = '2026-12-04T11:00:00Z' where id = 'p1'`));
    const [replaced] = await read();
    expect(replaced.data).toEqual({ v: 2 });
    expect(Date.now() - replaced.updated_at.getTime()).toBeLessThan(60_000);

    await expect(insertDoc(user(u1), u2, 'p2', {}, '2026-12-04T10:00:00.000Z')).rejects.toThrow(RLS);
    expect(
      await db.as(user(u2), (q) => q(`update public.docs set changed_at = '2030-01-01T00:00:00Z' returning id`)),
    ).toEqual([]);
  });

  it('runs and docs stamp updated_at', async () => {
    await insertRun(user(u1), u1, { updated_at: '2000-01-01T00:00:00Z' });
    await insertDoc(user(u1), u1, 'p1', {}, '2026-12-04T10:00:00.000Z');
    for (const t of ['runs', 'docs']) {
      const [{ updated_at: at }] = await db.sql<{ updated_at: Date }>(`select updated_at from public.${t}`);
      expect(Date.now() - at.getTime()).toBeLessThan(60_000);
    }
  });

  it('sizes', async () => {
    await insertProfile(u1, 'player_one');
    const setBio = (bio: string) => db.as(user(u1), (q) => q(`update public.profiles set bio = $1 where id = $2`, [bio, u1]));
    await setBio('é'.repeat(80));
    await expect(setBio('a'.repeat(81))).rejects.toThrow(/profiles_bio_check/);
    await insertDoc(user(u1), u1, 'max', sized(DOC_BYTES_MAX), '2026-12-04T10:00:00.000Z');
    await expect(insertDoc(user(u1), u1, 'big', sized(DOC_BYTES_MAX + 1), '2026-12-04T10:00:00.000Z')).rejects.toThrow(/docs_data_check/);
    await expect(insertDoc(user(u1), u1, 'big', { s: 'a'.repeat(600_000) }, '2026-12-04T10:00:00.000Z')).rejects.toThrow(/docs_data_check/);
    await insertRun(user(u1), u1, { data: JSON.stringify(sized(RUN_BYTES_MAX)) });
    await expect(insertRun(user(u1), u1, { data: JSON.stringify(sized(RUN_BYTES_MAX + 1)) })).rejects.toThrow(/runs_data_check/);
    await expect(insertRun(user(u1), u1, { data: JSON.stringify({ s: 'a'.repeat(5_000) }) })).rejects.toThrow(/runs_data_check/);
    await expect(insertDoc(user(u1), u1, 'x'.repeat(65), {}, '2026-12-04T10:00:00.000Z')).rejects.toThrow(/docs_id_check/);
    await expect(insertRun(user(u1), u1, { drill: 'nope' })).rejects.toThrow(/runs_drill_check/);

    // data_bytes is the database's own count, which a client cannot set.
    for (const t of ['runs', 'docs']) {
      expect(await db.sql(`select count(*)::int as n from public.${t} where data_bytes <> octet_length(data::text)`)).toEqual([{ n: 0 }]);
    }
    expect(await db.sql(`select data_bytes from public.docs where id = 'max'`)).toEqual([{ data_bytes: DOC_BYTES_MAX }]);
    await expect(insertRun(user(u1), u1, { data_bytes: 1 })).rejects.toThrow(/data_bytes/);
  });

  it('jsonbBytes counts what the database counts', async () => {
    const values = [
      {},
      [],
      sized(100),
      { a: [1, { b: null }], 'k"': true, n: -0.5 },
      1e21,
      1.5e-7,
      -2.5e30,
      5e-324,
      'é🎯\n\u0001\u007f"\\/',
      { drill: 'gridshot', at: '2026-12-04T10:00:00.000Z', score: 1234.5678, raw: false, gameId: null },
    ];
    for (const v of values) {
      const [{ n }] = await db.sql<{ n: number }>(`select octet_length($1::jsonb::text) as n`, [JSON.stringify(v)]);
      expect([v, jsonbBytes(v)]).toEqual([v, n]);
    }
  });

  it('a run is finite and plays no longer than its length', async () => {
    for (const col of ['score', 'accuracy', 'cm360']) {
      for (const bad of ['NaN', 'Infinity', '-Infinity']) {
        await expect(insertRun(user(u1), u1, { [col]: bad })).rejects.toThrow(new RegExp(`runs_${col}_check`));
      }
    }
    await expect(insertRun(user(u1), u1, { played_ms: 60_001 })).rejects.toThrow(/runs_played_check/);
    await expect(insertRun(user(u1), u1, { duration_ms: RUN_MS_MAX + 1, played_ms: 1 })).rejects.toThrow(/runs_duration_ms_check/);
    // Clusters ends at its kill count, inside its 120 s cap.
    await insertRun(user(u1), u1, { drill: 'clusters', duration_ms: 120_000, played_ms: 90_000 });
    await insertRun(user(u1), u1, { played_ms: 0 });
    expect(await db.sql(`select count(*)::int as n from public.runs`)).toEqual([{ n: 2 }]);
  });

  /** `n` runs of `bytes` each for `uid`, loaded without the triggers. */
  const loadRuns = async (uid: string, n: number, bytes = 2) => {
    await db.sql(`set session_replication_role = replica`);
    try {
      await db.sql(
        `insert into public.runs ${RUN_COLS}
         select $1, gen_random_uuid(), now(), 'gridshot', 60000, 60000, 1, 1, 34,
                case when $3::int = 2 then '{}'::jsonb else jsonb_build_object('s', repeat('a', $3::int - 9)) end
         from generate_series(1, $2::int)`,
        [uid, n, bytes],
      );
    } finally {
      await db.sql(`reset session_replication_role`);
    }
  };
  /** One statement of `n` new runs, as the client of `uid` (given a profile first). */
  const pushRuns = async (uid: string, n: number) => {
    await ensureProfile(uid);
    return db.as(user(uid), (q) =>
      q(
        `insert into public.runs ${RUN_COLS}
         select $1, gen_random_uuid(), now(), 'gridshot', 60000, 60000, 1, 1, 34, '{}' from generate_series(1, $2::int)`,
        [uid, n],
      ),
    );
  };
  const runCount = async (uid: string) =>
    (await db.sql<{ n: number }>(`select count(*)::int as n from public.runs where user_id = $1`, [uid]))[0].n;

  it('runs quota: a count', async () => {
    await aged(u1);
    await aged(u2);
    await loadRuns(u1, RUNS_MAX - 1000);
    await expect(pushRuns(u1, 1001)).rejects.toThrow(/quota/);
    expect(await runCount(u1)).toBe(RUNS_MAX - 1000);

    // A 1000-row push that lands on the limit, as a sync would send it.
    const t = performance.now();
    await pushRuns(u1, 1000);
    expect(performance.now() - t).toBeLessThan(5_000);
    expect(await runCount(u1)).toBe(RUNS_MAX);

    await expect(insertRun(user(u1), u1)).rejects.toThrow(/quota/);
    await insertRun(user(u2), u2);
    // Pushing a run that exists again (an upsert that ignores duplicates) is not one more.
    const [{ id }] = await db.sql<{ id: string }>(`select id from public.runs where user_id = $1 limit 1`, [u1]);
    await db.as(user(u1), (q) =>
      q(`insert into public.runs ${RUN_COLS} values ($1, $2, now(), 'gridshot', 60000, 60000, 1, 1, 34, '{}') on conflict (user_id, id) do nothing`, [
        u1,
        id,
      ]),
    );
    expect(await runCount(u1)).toBe(RUNS_MAX);
  }, 30_000);

  it('runs quota: bytes', async () => {
    await aged(u1);
    await aged(u2);
    // Rows of 4000 bytes and one smaller, leaving room for exactly one row of `last` bytes.
    const last = 1000;
    const full = Math.floor((RUNS_BYTES_MAX - last) / 4000);
    const rest = RUNS_BYTES_MAX - last - full * 4000;
    await loadRuns(u1, full, 4000);
    if (rest) {
      expect(rest).toBeGreaterThanOrEqual(9);
      await loadRuns(u1, 1, rest);
    }
    await expect(insertRun(user(u1), u1, { data: JSON.stringify(sized(last + 1)) })).rejects.toThrow(/quota/);
    await insertRun(user(u1), u1, { data: JSON.stringify(sized(last)) });
    expect(await db.sql(`select sum(data_bytes)::int as n from public.runs`)).toEqual([{ n: RUNS_BYTES_MAX }]);
    await expect(insertRun(user(u1), u1, { data: '{}' })).rejects.toThrow(/quota/);
    await insertRun(user(u2), u2);
  }, 30_000);

  it('docs quota: a count', async () => {
    await aged(u1);
    await aged(u2);
    await db.sql(
      `insert into public.docs (user_id, kind, id, data, changed_at) select $1, 'preset', 'd' || n, '{}', now() from generate_series(1, $2::int) n`,
      [u1, DOCS_MAX - 1],
    );
    await insertDoc(user(u1), u1, 'last', {}, '2026-12-04T10:00:00.000Z');
    await expect(insertDoc(user(u1), u1, 'one_more', {}, '2026-12-04T10:00:00.000Z')).rejects.toThrow(/quota/);
    await insertDoc(user(u2), u2, 'p1', {}, '2026-12-04T10:00:00.000Z');
    // An upsert of a doc that exists is an update, not one more.
    await db.as(user(u1), (q) =>
      q(
        `insert into public.docs (user_id, kind, id, data, changed_at) values ($1, 'preset', 'd1', '{"v": 1}', '2030-01-01T00:00:00Z')
         on conflict (user_id, kind, id) do update set data = excluded.data, changed_at = excluded.changed_at`,
        [u1],
      ),
    );
    expect(await db.sql(`select data from public.docs where id = 'd1'`)).toEqual([{ data: { v: 1 } }]);
  });

  it('docs quota: bytes, on insert and on update', async () => {
    await aged(u1);
    const n = DOCS_BYTES_MAX / DOC_BYTES_MAX;
    expect(Number.isInteger(n)).toBe(true);
    for (let i = 1; i <= n; i++) await insertDoc(user(u1), u1, `d${i}`, sized(DOC_BYTES_MAX), '2026-12-04T10:00:00.000Z');
    await expect(insertDoc(user(u1), u1, 'one_more', {}, '2026-12-04T10:00:00.000Z')).rejects.toThrow(/quota/);
    const setDoc = (id: string, data: unknown, changedAt: string) =>
      db.as(user(u1), (q) => q(`update public.docs set data = $1::jsonb, changed_at = $2 where id = $3`, [JSON.stringify(data), changedAt, id]));
    await setDoc(`d${n}`, {}, '2026-12-04T11:00:00.000Z');
    await insertDoc(user(u1), u1, 'small', {}, '2026-12-04T10:00:00.000Z');
    await expect(setDoc(`d${n}`, sized(DOC_BYTES_MAX - 1), '2026-12-04T12:00:00.000Z')).rejects.toThrow(/quota/);
    await setDoc(`d${n}`, sized(DOC_BYTES_MAX - 2), '2026-12-04T12:00:00.000Z');
    expect(await db.sql(`select sum(octet_length(data::text))::int as n from public.docs`)).toEqual([{ n: DOCS_BYTES_MAX }]);
  });

  it('the quotas bind clients only: a run the server verifies always lands', async () => {
    await aged(u1);
    await loadRuns(u1, RUNS_MAX);
    await expect(insertRun(user(u1), u1)).rejects.toThrow(/quota/);
    await insertRun(SERVICE, u1, { verified: true, log_path: 'logs/x.gz' });
    expect(await runCount(u1)).toBe(RUNS_MAX + 1);

    for (let i = 1; i <= DOCS_BYTES_MAX / DOC_BYTES_MAX; i++) await insertDoc(SERVICE, u1, `d${i}`, sized(DOC_BYTES_MAX), '2026-12-04T10:00:00.000Z');
    await insertDoc(SERVICE, u1, 'over', {}, '2026-12-04T10:00:00.000Z');
    await expect(insertDoc(user(u1), u1, 'one_more', {}, '2026-12-04T10:00:00.000Z')).rejects.toThrow(/quota/);
  }, 30_000);

  it('a quota check holds a lock on the player until the write commits', async () => {
    await ensureProfile(u1);
    const locks = await db.as(user(u1), async (q) => {
      await q(`insert into public.runs ${RUN_COLS} values ($1, gen_random_uuid(), now(), 'gridshot', 60000, 60000, 1, 1, 34, '{}')`, [u1]);
      await q(`insert into public.docs (user_id, kind, id, data, changed_at) values ($1, 'preset', 'p1', '{}', now())`, [u1]);
      return q<{ objid: number }>(`select objid::int from pg_locks where locktype = 'advisory' and pid = pg_backend_pid() order by objid`);
    });
    const [{ runs, docs }] = await db.sql<{ runs: number; docs: number }>(
      `select hashtext('runs_quota:' || $1) as runs, hashtext('docs_quota:' || $1) as docs`,
      [u1],
    );
    expect(locks.map((l) => l.objid | 0).sort()).toEqual([runs, docs].map((h) => h >>> 0 | 0).sort());
    expect(await db.sql(`select count(*)::int as n from pg_locks where locktype = 'advisory'`)).toEqual([{ n: 0 }]);
  });

  it('deleting the auth user removes everything', async () => {
    for (const uid of [u1, u2]) {
      await insertProfile(uid, uid === u1 ? 'player_one' : 'player_two');
      await insertRun(user(uid), uid);
      await insertDoc(user(uid), uid, 'p1', {}, '2026-12-04T10:00:00.000Z');
      await db.sql(`insert into public.submissions (ticket_id, user_id, run_id) values ($1, $2, $1)`, [crypto.randomUUID(), uid]);
      await db.sql(
        `insert into public.daily_runs (user_id, run_id, day, at, score, accuracy, cm360) select user_id, id, 1, at, score, accuracy, cm360 from public.runs where user_id = $1`,
        [uid],
      );
    }
    for (const uid of [u1, u2]) {
      const [{ id }] = await db.sql<{ id: string }>(`select id from public.runs where user_id = $1`, [uid]);
      await db.sql(`insert into public.badges (user_id, badge) values ($1, 'first'), ($1, 'beta')`, [uid]);
      await db.sql(`insert into public.badge_runs (user_id, badge, run_id, drill, duration_ms) values ($1, 'first', $2, 'gridshot', 60000)`, [uid, id]);
    }
    // u2 makes a room of its own; u1 makes a room and u2 joins it.
    await db.as(SERVICE, (q) => q(`select public.room_create($1, 'WXYZ', '{}')`, [u2]));
    const room = await db.as(SERVICE, (q) => q<{ v: { id: string } }>(`select public.room_create($1, 'ABCD', '{}') as v`, [u1]));
    await db.as(SERVICE, (q) => q(`select public.room_join($1, 'ABCD')`, [u2]));
    // a closed round of that room with a result of each
    await db.sql(
      `insert into public.room_rounds (room_id, round, match, config, seed, go_at, deadline, roster, closed_at)
       values ($1, 1, 1, '{}', 1, now(), now(), array[$2, $3]::uuid[], now())`,
      [room[0].v.id, u1, u2],
    );
    await db.sql(
      `insert into public.room_results (room_id, round, user_id, status, score, hits, shots, accuracy, place, points)
       select $1, 1, u, 'ok', 1, 1, 1, 1, 1, 1 from unnest(array[$2, $3]::uuid[]) u`,
      [room[0].v.id, u1, u2],
    );
    await db.sql(`delete from auth.users where id = $1`, [u1]);
    expect(await db.sql(`select distinct user_id as uid from public.badges`)).toEqual([{ uid: u2 }]);
    expect(await db.sql(`select user_id as uid from public.badge_runs`)).toEqual([{ uid: u2 }]);
    for (const t of ['profiles', 'runs', 'docs', 'submissions', 'daily_runs', 'daily_bests']) {
      const col = t === 'profiles' ? 'id' : 'user_id';
      expect(await db.sql(`select ${col} as uid from public.${t}`)).toEqual([{ uid: u2 }]);
    }
    for (const t of ['room_members', 'room_limits', 'room_results']) {
      expect(await db.sql(`select distinct user_id as uid from public.${t}`)).toEqual([{ uid: u2 }]);
    }
    expect(await db.sql(`select host from public.rooms where id = $1`, [room[0].v.id])).toEqual([{ host: null }]);
    // the round stays with its room; deleting the room takes its rounds and results
    expect(await db.sql(`select count(*)::int as n from public.room_rounds`)).toEqual([{ n: 1 }]);
    await db.sql(`delete from public.rooms where id = $1`, [room[0].v.id]);
    expect(await db.sql(`select (select count(*)::int from public.room_rounds) as rounds, (select count(*)::int from public.room_results) as results`)).toEqual([
      { rounds: 0, results: 0 },
    ]);
  });

  it('the reserved list matches the code', async () => {
    const rows = await db.sql<{ handle: string }>(`select handle from public.reserved_handles order by handle`);
    expect(rows.map((r) => r.handle).sort()).toEqual([...RESERVED_HANDLES].sort());
  });

  it('every public table has row-level security', async () => {
    const rows = await db.sql(`select relname, relrowsecurity from pg_class where relnamespace = 'public'::regnamespace and relkind = 'r' order by relname`);
    expect(rows).toEqual(
      [
        'badge_runs',
        'badges',
        'banned_identities',
        'capacity',
        'daily_bests',
        'daily_runs',
        'docs',
        'profiles',
        'reserved_handles',
        'room_limits',
        'room_members',
        'room_results',
        'room_rounds',
        'rooms',
        'runs',
        'submissions',
        'ticket_mints',
        'ticket_reuses',
      ].map((relname) => ({ relname, relrowsecurity: true })),
    );
  });
});

describe('a database that ran the first draft of 000008 (clients writing their own banner)', () => {
  let db: Db;
  beforeAll(async () => {
    db = await openDb({ before: { '20261204000008_banner_bucket.sql': ['tests/drafts/20261204000008_banner_bucket.first-draft.sql'] } });
  }, 30_000);
  afterAll(async () => {
    await db.close();
  });

  it('converges: no banner policy or draft function is left, and clients still cannot write the bucket', async () => {
    // The draft did run: its function would be there had the final migration not dropped it.
    const draft = readFileSync(new URL('./drafts/20261204000008_banner_bucket.first-draft.sql', import.meta.url), 'utf8');
    expect(draft).toContain('create policy banners_insert');
    expect(await db.sql(`select policyname from pg_policies where schemaname = 'storage' and tablename = 'objects' order by policyname`)).toEqual([{ policyname: 'logs_read' }]);
    expect(await db.sql(`select proname from pg_proc where pronamespace = 'public'::regnamespace and proname in ('own_banner', 'banner_file')`)).toEqual([]);

    const u = await db.addUser();
    await db.sql(`insert into public.profiles (id, handle, banner) values ($1, 'drafted', 'custom')`, [u]);
    const put = (who: Who, name: string) => db.as(who, (q) => q(`insert into storage.objects (bucket_id, name) values ('banners', $1)`, [name]));
    for (const ext of BANNER_EXTS) {
      await expect(put(user(u), `${u}/banner.${ext}`), ext).rejects.toThrow(RLS);
      await expect(put(ANON, `${u}/banner.${ext}`), ext).rejects.toThrow(RLS);
    }
    await put(SERVICE, `${u}/banner.png`);
    for (const who of [user(u), ANON]) {
      expect(await db.as(who, (q) => q(`select name from storage.objects where bucket_id = 'banners'`))).toEqual([]);
      expect(await db.as(who, (q) => q(`update storage.objects set metadata = null where bucket_id = 'banners' returning name`))).toEqual([]);
      expect(await db.as(who, (q) => q(`delete from storage.objects where bucket_id = 'banners' returning name`))).toEqual([]);
    }
    await expect(db.as(user(u), (q) => q(`update public.profiles set banner_ext = 'png', banner_at = now() where id = $1`, [u]))).rejects.toThrow(DENIED);

    // An object alone shows nothing (the draft would have shown it); the server's stamp does, and banner_shown works for every kind.
    const page = async () => (await db.as(ANON, (q) => q<{ v: Record<string, unknown> }>(`select public.profile_page('drafted') as v`)))[0].v;
    expect(await page()).toMatchObject({ banner: null, banner_file: null });
    await db.as(SERVICE, (q) => q(`update public.profiles set banner_ext = 'png', banner_at = '2026-12-04T10:00:00.123Z' where id = $1`, [u]));
    expect(await page()).toMatchObject({ banner: 'custom', banner_file: { ext: 'png', v: Date.parse('2026-12-04T10:00:00.123Z') } });
    expect(await db.sql(`select public.banner_shown($1, 'custom', false) as a, public.banner_shown($1, 'grid', false) as b`, [u])).toEqual([{ a: null, b: 'grid' }]);
  });
});
