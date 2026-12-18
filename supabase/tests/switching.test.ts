// 20261204000027_switching.sql: the runs table takes the switching drills, and boards() lists their six boards.

import { readFileSync } from 'node:fs';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { BOARDS } from '../../src/account/boards';
import { DRILL_IDS } from '../../src/sim';
import { openDb, type Db } from './harness';

const FILE = '20261204000027_switching.sql';
const MIGRATION = readFileSync(new URL(`../migrations/${FILE}`, import.meta.url), 'utf8');
const CHECK = /violates check constraint/;

/** One run row of `drill`, owned by `uid`, as the superuser (triggers and row security aside). */
async function insertRun(db: Db, uid: string, drill: string, durationMs = 30000): Promise<void> {
  await db.sql(
    `insert into public.runs (user_id, id, at, drill, duration_ms, played_ms, score, accuracy, cm360, data)
     values ($1, gen_random_uuid(), now(), $2, $3, $3, 10, 1, 34, '{}')`,
    [uid, drill, durationMs],
  );
}

describe('switching', () => {
  let db: Db;
  beforeAll(async () => {
    db = await openDb();
  }, 30_000);
  afterAll(async () => {
    await db.close();
  });
  beforeEach(async () => {
    await db.reset();
  });

  it('the constraint is named runs_drill_check', async () => {
    const rows = await db.sql<{ conname: string }>(`select conname from pg_constraint where conrelid = 'public.runs'::regclass and contype = 'c' and pg_get_constraintdef(oid) like '%switchtrack%'`);
    expect(rows.map((r) => r.conname)).toEqual(['runs_drill_check']);
  });

  it('a switchtrack run inserts, and so does a switchflick one', async () => {
    const uid = await db.addUser();
    await insertRun(db, uid, 'switchtrack');
    await insertRun(db, uid, 'switchflick', 60000);
    expect((await db.sql(`select 1 from public.runs where user_id = $1`, [uid])).length).toBe(2);
  });

  it('an unknown drill is still refused', async () => {
    const uid = await db.addUser();
    await expect(insertRun(db, uid, 'switchhold')).rejects.toThrow(CHECK);
    await expect(insertRun(db, uid, 'Switchtrack')).rejects.toThrow(CHECK);
  });

  it('boards() has 19 rows matching BOARDS in order', async () => {
    const rows = await db.sql<{ ord: number; drill: string; duration_ms: number }>(`select * from public.boards() order by ord`);
    expect(rows).toHaveLength(19);
    expect(rows.map((r) => ({ drill: r.drill, durationMs: r.duration_ms }))).toEqual([...BOARDS]);
    expect(rows.map((r) => r.ord)).toEqual(BOARDS.map((_, i) => i + 1));
  });

  it('on_board takes the new boards and nothing between', async () => {
    const [{ a, b, c }] = await db.sql<{ a: boolean; b: boolean; c: boolean }>(
      `select public.on_board('switchtrack', 15000) as a, public.on_board('switchflick', 60000) as b, public.on_board('switchflick', 45000) as c`,
    );
    expect([a, b, c]).toEqual([true, true, false]);
  });

  it('the migration lists the same drills and boards as DRILL_IDS and BOARDS', () => {
    const check = /check \(drill in \(([^)]*)\)\)/.exec(MIGRATION);
    expect(check).not.toBeNull();
    const ids = [...check![1].matchAll(/'([^']+)'/g)].map((m) => m[1]);
    expect(ids).toEqual([...DRILL_IDS]);
    const fn = /create or replace function public\.boards\(\)[\s\S]*?\) as b \(ord, drill, duration_ms\)/.exec(MIGRATION);
    expect(fn).not.toBeNull();
    const rows = [...fn![0].matchAll(/\((\d+), '([^']+)', (\d+)\)/g)].map((m) => ({ ord: Number(m[1]), drill: m[2], durationMs: Number(m[3]) }));
    expect(rows.map((r) => r.ord)).toEqual(BOARDS.map((_, i) => i + 1));
    expect(rows.map(({ drill, durationMs }) => ({ drill, durationMs }))).toEqual([...BOARDS]);
  });

  it('badge ids are untouched: no first-switchtrack or first-switchflick', async () => {
    const rows = await db.sql<{ n: number }>(`select count(*)::integer as n from public.badge_list() where id like 'first-switch%'`);
    expect(rows[0].n).toBe(0);
  });
});

describe('privileges across 000027', () => {
  it('create or replace keeps the grants of boards()', async () => {
    const pre = await openDb({ through: '20261204000026_eastern.sql' });
    try {
      const fn = 'public.boards()';
      const read = async () => {
        const [{ acl }] = await pre.sql<{ acl: string | null }>(`select proacl::text as acl from pg_proc where oid = $1::regprocedure`, [fn]);
        const can: Record<string, boolean> = {};
        for (const role of ['anon', 'authenticated', 'service_role']) {
          const [{ ok }] = await pre.sql<{ ok: boolean }>(`select has_function_privilege($1, $2::regprocedure, 'execute') as ok`, [role, fn]);
          can[role] = ok;
        }
        return { acl, can };
      };
      const before = await read();
      expect(before.can).toEqual({ anon: false, authenticated: false, service_role: false });
      await pre.exec(MIGRATION);
      expect(await read()).toEqual(before);
      // 19 rows now, 13 before.
      expect((await pre.sql(`select 1 from public.boards()`)).length).toBe(19);
    } finally {
      await pre.close();
    }
  }, 60_000);
});
