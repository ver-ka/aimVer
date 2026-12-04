import { PGlite } from '@electric-sql/pglite';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { RESERVED_HANDLES } from '../../src/account/handle';
import { AVATAR_HOSTS, avatarOk } from '../../src/account/profile';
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
  });
});

const RLS = /row-level security/;
const DENIED = /permission denied/;

type Who = Parameters<Db['as']>[0];
const user = (uid: string): Who => ({ role: 'authenticated', uid });
const ANON: Who = { role: 'anon' };

describe('schema', () => {
  let db: Db;
  let u1: string;
  let u2: string;

  beforeAll(async () => {
    db = await openDb();
  });
  afterAll(async () => {
    await db.close();
  });
  beforeEach(async () => {
    await db.reset();
    u1 = await db.addUser();
    u2 = await db.addUser();
  });

  /** Inserts a run as `who`; `over` replaces columns of a valid row of `uid`. */
  const insertRun = (who: Who, uid: string, over: Record<string, unknown> = {}) => {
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
  const insertDoc = (who: Who, uid: string, id: string, data: unknown, changedAt: string) =>
    db.as(who, (q) =>
      q(`insert into public.docs (user_id, kind, id, data, changed_at) values ($1, 'preset', $2, $3::jsonb, $4)`, [
        uid,
        id,
        JSON.stringify(data),
        changedAt,
      ]),
    );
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
    await expect(db.as(user(u1), (q) => q(`delete from public.docs`))).rejects.toThrow(DENIED);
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
    for (const t of [...tables, 'reserved_handles']) {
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
    for (const set of [`banned = true`, `created_at = now()`, `handle_changed_at = null`, `id = '${u2}'`]) {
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
    await insertProfile(u1, 'player_one');
    await expect(setAvatar(u1, 'https://evil.com/a.png')).rejects.toThrow(/profiles_avatar_url_check/);
    expect(await setAvatar(u1, 'https://cdn.discordapp.com/avatars/1/a.png')).toEqual([{ id: u1 }]);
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
      const ok = await setAvatar(u1, url).then(
        () => true,
        (e: Error) => {
          expect(e.message).toMatch(/profiles_avatar_url_check/);
          return false;
        },
      );
      expect([url, ok]).toEqual([url, avatarOk(url)]);
    }
    expect(AVATAR_HOSTS.every((h) => avatarOk(`https://${h}/a.png`))).toBe(true);
    // Stricter than avatarOk, which sees no port once URL drops the default one.
    await expect(setAvatar(u1, 'https://avatars.githubusercontent.com:443/u/1')).rejects.toThrow(/profiles_avatar_url_check/);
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

  it('sizes and quotas', async () => {
    await insertProfile(u1, 'player_one');
    const setBio = (bio: string) => db.as(user(u1), (q) => q(`update public.profiles set bio = $1 where id = $2`, [bio, u1]));
    await setBio('é'.repeat(80));
    await expect(setBio('a'.repeat(81))).rejects.toThrow(/profiles_bio_check/);
    await expect(insertDoc(user(u1), u1, 'big', { s: 'a'.repeat(600_000) }, '2026-12-04T10:00:00.000Z')).rejects.toThrow(
      /docs_data_check/,
    );
    await expect(insertRun(user(u1), u1, { data: JSON.stringify({ s: 'a'.repeat(5_000) }) })).rejects.toThrow(/runs_data_check/);
    await expect(insertDoc(user(u1), u1, 'x'.repeat(65), {}, '2026-12-04T10:00:00.000Z')).rejects.toThrow(/docs_id_check/);
    await expect(insertRun(user(u1), u1, { drill: 'nope' })).rejects.toThrow(/runs_drill_check/);

    // 2000 docs, then one more.
    await db.sql(
      `insert into public.docs (user_id, kind, id, data, changed_at) select $1, 'preset', 'd' || n, '{}', now() from generate_series(1, 2000) n`,
      [u1],
    );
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

    // 100000 runs (loaded without the triggers, which would count 100000 times), then one more.
    await db.sql(`set session_replication_role = replica`);
    await db.sql(
      `insert into public.runs (user_id, id, at, drill, duration_ms, played_ms, score, accuracy, cm360, data)
       select $1, gen_random_uuid(), now(), 'gridshot', 60000, 60000, 1, 1, 34, '{}' from generate_series(1, 100000)`,
      [u1],
    );
    await db.sql(`reset session_replication_role`);
    await expect(insertRun(user(u1), u1)).rejects.toThrow(/quota/);
    await insertRun(user(u2), u2);
    // Pushing a run that exists again (an upsert that ignores duplicates) is not one more.
    const [{ id }] = await db.sql<{ id: string }>(`select id from public.runs where user_id = $1 limit 1`, [u1]);
    await db.as(user(u1), (q) =>
      q(
        `insert into public.runs (user_id, id, at, drill, duration_ms, played_ms, score, accuracy, cm360, data)
         values ($1, $2, now(), 'gridshot', 60000, 60000, 1, 1, 34, '{}') on conflict (user_id, id) do nothing`,
        [u1, id],
      ),
    );
    expect(await db.sql(`select count(*)::int as n from public.runs where user_id = $1`, [u1])).toEqual([{ n: 100_000 }]);
  }, 60_000);

  it('deleting the auth user removes everything', async () => {
    for (const uid of [u1, u2]) {
      await insertProfile(uid, uid === u1 ? 'player_one' : 'player_two');
      await insertRun(user(uid), uid);
      await insertDoc(user(uid), uid, 'p1', {}, '2026-12-04T10:00:00.000Z');
      await db.sql(`insert into public.submissions (ticket_id, user_id, run_id) values ($1, $2, $1)`, [crypto.randomUUID(), uid]);
    }
    await db.sql(`delete from auth.users where id = $1`, [u1]);
    for (const t of ['profiles', 'runs', 'docs', 'submissions']) {
      const col = t === 'profiles' ? 'id' : 'user_id';
      expect(await db.sql(`select ${col} as uid from public.${t}`)).toEqual([{ uid: u2 }]);
    }
  });

  it('the reserved list matches the code', async () => {
    const rows = await db.sql<{ handle: string }>(`select handle from public.reserved_handles order by handle`);
    expect(rows.map((r) => r.handle).sort()).toEqual([...RESERVED_HANDLES].sort());
  });

  it('every public table has row-level security', async () => {
    const rows = await db.sql(`select relname, relrowsecurity from pg_class where relnamespace = 'public'::regnamespace and relkind = 'r' order by relname`);
    expect(rows).toEqual(
      ['docs', 'profiles', 'reserved_handles', 'runs', 'submissions'].map((relname) => ({ relname, relrowsecurity: true })),
    );
  });
});
