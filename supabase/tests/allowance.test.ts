// 20261204000017_allowance.sql: a new account holds a small allowance that grows a day at a time to
// today's caps (profiles.quota_from, client_allowance), a verified write is not held to it, and
// client_footprints lists the largest footprints for the service role.

import { readFileSync } from 'node:fs';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { clientAllowance } from '../../src/account/fake/limits';
import { openDb, type Db } from './harness';

type Who = Parameters<Db['as']>[0];
const user = (uid: string): Who => ({ role: 'authenticated', uid });
const SERVICE: Who = { role: 'service_role' };
const ANON: Who = { role: 'anon' };
const DENIED = /permission denied/;

const RUN_COLS = '(user_id, id, at, drill, duration_ms, played_ms, score, accuracy, cm360, data)';

describe('allowance', () => {
  let db: Db;
  let u1: string;
  let u2: string;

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

  const profile = (uid: string) =>
    db.sql(`insert into public.profiles (id, handle) values ($1, $2) on conflict (id) do nothing`, [uid, `p${uid.replace(/-/g, '').slice(0, 15)}`]);
  /** `n` runs of `bytes` of jsonb text each, in one statement as the client of `uid`. */
  const pushRuns = async (uid: string, n: number, bytes = 2) => {
    await profile(uid);
    return db.as(user(uid), (q) =>
      q(
        `insert into public.runs ${RUN_COLS}
         select $1, gen_random_uuid(), now(), 'gridshot', 60000, 60000, 1, 1, 34,
                case when $3::int = 2 then '{}'::jsonb else jsonb_build_object('s', repeat('a', $3::int - 9)) end
         from generate_series(1, $2::int)`,
        [uid, n, bytes],
      ),
    );
  };
  const pushDoc = async (uid: string, id: string, bytes = 2) => {
    await profile(uid);
    return db.as(user(uid), (q) =>
      q(
        `insert into public.docs (user_id, kind, id, data, changed_at)
         values ($1, 'preset', $2, case when $3::int = 2 then '{}'::jsonb else jsonb_build_object('s', repeat('a', $3::int - 9)) end, now())`,
        [uid, id, bytes],
      ),
    );
  };
  const age = (uid: string, interval: string) => db.sql(`update public.profiles set quota_from = now() - $2::interval where id = $1`, [uid, interval]);
  const runCount = async (uid: string) => (await db.sql<{ n: number }>(`select count(*)::int as n from public.runs where user_id = $1`, [uid]))[0].n;

  it('client_allowance equals clientAllowance for days 0 to 16', async () => {
    for (let d = 0; d <= 16; d++) {
      const [row] = await db.sql<{ runs: number; run_bytes: string; docs: number; doc_bytes: string }>(
        `select * from public.client_allowance('2026-01-01', '2026-01-01'::timestamptz + make_interval(days => $1::int, hours => 1))`,
        [d],
      );
      const want = clientAllowance(d * 86_400_000 + 3_600_000);
      expect({ runs: row.runs, runBytes: Number(row.run_bytes), docs: row.docs, docBytes: Number(row.doc_bytes) }, `day ${d}`).toEqual(want);
    }
    // A start in the future is day 0.
    const [future] = await db.sql<{ runs: number }>(`select * from public.client_allowance(now() + interval '3 days', now())`);
    expect(future.runs).toBe(5000);
  });

  it('a day-0 account takes 5000 runs, refuses the 5001st, and a crossing batch lands nothing', async () => {
    await pushRuns(u1, 5000);
    expect(await runCount(u1)).toBe(5000);
    await expect(pushRuns(u1, 2)).rejects.toThrow(/quota/);
    expect(await runCount(u1)).toBe(5000);
    await expect(pushRuns(u1, 1)).rejects.toThrow(/quota/);
    await pushRuns(u2, 1);
  }, 30_000);

  it('run bytes bind at 3 MiB on day 0', async () => {
    // 786 runs of 4000 bytes, then room for exactly 1728 more.
    await pushRuns(u1, 786, 4000);
    await expect(pushRuns(u1, 1, 4000)).rejects.toThrow(/quota/);
    await pushRuns(u1, 1, 1728);
    expect(await db.sql(`select sum(data_bytes)::int as n from public.runs where user_id = $1`, [u1])).toEqual([{ n: 3_145_728 }]);
    await expect(pushRuns(u1, 1)).rejects.toThrow(/quota/);
  }, 30_000);

  it('docs bind at 250 and at 2 MiB on day 0', async () => {
    await profile(u1);
    await db.as(user(u1), (q) =>
      q(`insert into public.docs (user_id, kind, id, data, changed_at) select $1, 'preset', 'd' || n, '{}', now() from generate_series(1, 250) n`, [u1]),
    );
    await expect(pushDoc(u1, 'one_more')).rejects.toThrow(/quota/);
    // 8 docs of 256 KiB fill 2 MiB.
    for (let i = 1; i <= 8; i++) await pushDoc(u2, `big${i}`, 262_144);
    await expect(pushDoc(u2, 'one_more')).rejects.toThrow(/quota/);
  });

  it('a day later 1000 more runs land, and the docs allowance grows', async () => {
    await pushRuns(u1, 5000);
    await expect(pushRuns(u1, 1)).rejects.toThrow(/quota/);
    await age(u1, '1 day');
    await pushRuns(u1, 1000);
    await expect(pushRuns(u1, 1)).rejects.toThrow(/quota/);
    expect(await runCount(u1)).toBe(6000);

    await profile(u2);
    await db.as(user(u2), (q) =>
      q(`insert into public.docs (user_id, kind, id, data, changed_at) select $1, 'preset', 'd' || n, '{}', now() from generate_series(1, 250) n`, [u2]),
    );
    await age(u2, '1 day');
    await pushDoc(u2, 'later');
  }, 30_000);

  it('existing profiles are grandfathered', async () => {
    const old = await openDb({ through: '20261204000016_avatar_cleanup.sql' });
    try {
      const uid = await old.addUser();
      await old.sql(`insert into public.profiles (id, handle) values ($1, 'old_timer')`, [uid]);
      await old.exec(readFileSync(new URL('../migrations/20261204000017_allowance.sql', import.meta.url), 'utf8'));
      expect(await old.sql(`select quota_from from public.profiles where id = $1`, [uid])).toEqual([{ quota_from: new Date('2026-01-01T00:00:00Z') }]);
      await old.as(user(uid), (q) =>
        q(
          `insert into public.runs ${RUN_COLS} select $1, gen_random_uuid(), now(), 'gridshot', 60000, 60000, 1, 1, 34, '{}' from generate_series(1, 6000)`,
          [uid],
        ),
      );
      expect(await old.sql(`select count(*)::int as n from public.runs`)).toEqual([{ n: 6000 }]);
      // A profile made now counts from now.
      const fresh = await old.addUser();
      await old.sql(`insert into public.profiles (id, handle) values ($1, 'new_comer')`, [fresh]);
      const [{ days }] = await old.sql<{ days: number }>(`select extract(epoch from now() - quota_from)::int as days from public.profiles where id = $1`, [fresh]);
      expect(days).toBeLessThan(60);
    } finally {
      await old.close();
    }
  }, 60_000);

  it('quota_from is not the client\'s', async () => {
    await profile(u1);
    await expect(db.as(user(u1), (q) => q(`update public.profiles set quota_from = '2020-01-01' where id = $1`, [u1]))).rejects.toMatchObject({ code: '42501' });
    await expect(
      db.as(user(u2), (q) => q(`insert into public.profiles (id, handle, quota_from) values ($1, 'second_one', '2020-01-01')`, [u2])),
    ).rejects.toMatchObject({ code: '42501' });
  });

  it('the server\'s verified write is not held to the allowance', async () => {
    await pushRuns(u1, 5000);
    await expect(pushRuns(u1, 1)).rejects.toThrow(/quota/);
    const run = { id: crypto.randomUUID(), at: '2026-12-04T10:00:00.000Z', drill: 'gridshot', duration_ms: 30000, played_ms: 30000, score: 500, accuracy: 0.5, cm360: 20, data: {}, verified: true, held: false, log_path: null };
    expect(await db.as(SERVICE, (q) => q<{ v: boolean }>(`select public.server_write_run($1, $2) as v`, [u1, JSON.stringify(run)]))).toEqual([{ v: true }]);
    expect(await runCount(u1)).toBe(5001);
  }, 30_000);

  it('client_footprints lists the largest first and is the service role\'s alone', async () => {
    await pushRuns(u1, 3, 1000);
    await pushRuns(u2, 10, 1000);
    await pushDoc(u1, 'p1', 500);
    const rows = await db.as(SERVICE, (q) => q<Record<string, unknown>>(`select * from public.client_footprints(10)`));
    expect(rows.map((r) => r.user_id)).toEqual([u2, u1]);
    expect(rows[0]).toMatchObject({ runs: 10, unverified: 10, run_bytes: 10000, docs: 0, doc_bytes: 0, banned: false });
    expect(rows[1]).toMatchObject({ runs: 3, run_bytes: 3000, docs: 1, doc_bytes: 500 });
    expect(rows[0].quota_from).toBeInstanceOf(Date);
    expect(await db.as(SERVICE, (q) => q(`select * from public.client_footprints(1)`))).toHaveLength(1);
    for (const who of [ANON, user(u1)]) {
      await expect(db.as(who, (q) => q(`select * from public.client_footprints(10)`))).rejects.toThrow(DENIED);
    }
    await expect(db.as(SERVICE, (q) => q(`select * from public.client_allowance(now(), now())`))).rejects.toThrow(DENIED);
  });
});
