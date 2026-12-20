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

// 20261204000028_switch_rules.sql: a switching run counts on the boards only when its summary says switchRules 2.
const RULES_FILE = '20261204000028_switch_rules.sql';
const readRules = () => readFileSync(new URL(`../migrations/${RULES_FILE}`, import.meta.url), 'utf8');

describe('boards: switching runs of older rules (000028)', () => {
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

  const OLD = '00000000-0000-4000-8000-0000000000a1';
  const NEW = '00000000-0000-4000-8000-0000000000a2';
  const ONE = '00000000-0000-4000-8000-0000000000a3';
  const GRID = '00000000-0000-4000-8000-0000000000a4';
  const WEEK = '2026-01-01T00:00:00Z';

  async function player(handle: string): Promise<string> {
    const id = await db.addUser();
    await db.sql(`insert into public.profiles (id, handle) values ($1, $2)`, [id, handle]);
    return id;
  }
  /** A verified run of `drill` with `data` as its summary and a stored log. */
  async function verified(uid: string, id: string, drill: string, score: number, data: string, withLog = true): Promise<void> {
    await db.sql(
      `insert into public.runs (user_id, id, at, drill, duration_ms, played_ms, score, accuracy, cm360, data, verified, log_path)
       values ($1, $2, now(), $3, 30000, 30000, $4, 1, 34, $5::jsonb, true, $6)`,
      [uid, id, drill, score, data, withLog ? `${uid}/${id}.avl.gz` : null],
    );
  }

  it('a board read leaves out an old-rules switching run and keeps a new one', async () => {
    const a = await player('aaa');
    const b = await player('bbb');
    const c = await player('ccc');
    await verified(a, OLD, 'switchflick', 4200, '{}');
    await verified(b, NEW, 'switchflick', 31, '{"switchRules": 2}');
    await verified(c, ONE, 'switchflick', 99, '{"switchRules": 1}');
    const page = await db.sql<{ run_id: string; total: number }>(`select run_id, total::integer from public.board_page('switchflick', 30000, null, 100, 0)`);
    expect(page).toEqual([{ run_id: NEW, total: 1 }]);
    // The same rule for the window read, the player's own row and the profile's bests.
    expect((await db.sql(`select 1 from public.board_window('switchflick', 30000, null, null)`)).length).toBe(1);
    expect(await db.sql(`select 1 from public.board_rank('switchflick', 30000, null, $1)`, [a])).toEqual([]);
    expect(await db.sql(`select 1 from public.profile_bests($1)`, [c])).toEqual([]);
    expect((await db.sql(`select 1 from public.profile_bests($1)`, [b])).length).toBe(1);
    expect(await db.sql(`select top_score from (select public.top_score('switchflick', 30000) as top_score) t`)).toEqual([{ top_score: 31 }]);
  });

  it('counted() is true for a stored number 2 only, and false (not null) for 1 or no switchRules', async () => {
    const a = await player('aaa');
    await verified(a, OLD, 'switchtrack', 1, '{}');
    await verified(a, NEW, 'switchtrack', 2, '{"switchRules": 2}');
    await verified(a, ONE, 'switchtrack', 3, '{"switchRules": 1}');
    const rows = await db.sql<{ id: string; ok: boolean }>(`select r.id, public.counted(r) as ok from public.runs r where r.user_id = $1 order by r.id`, [a]);
    expect(rows).toEqual([{ id: OLD, ok: false }, { id: NEW, ok: true }, { id: ONE, ok: false }]);
  });

  it('the series, the run page and the log follow counted()', async () => {
    const a = await player('aaa');
    await verified(a, OLD, 'switchflick', 4200, '{}');
    await verified(a, NEW, 'switchflick', 31, '{"switchRules": 2}');
    expect((await db.sql<{ score: number }>(`select score from public.profile_series($1, 'switchflick', 30000)`, [a])).map((r) => r.score)).toEqual([31]);
    expect(await db.sql(`select public.public_run($1, $2) as r`, [a, OLD])).toEqual([{ r: null }]);
    expect((await db.sql<{ r: unknown }>(`select public.public_run($1, $2) as r`, [a, NEW]))[0].r).not.toBeNull();
    expect(await db.sql<{ ok: boolean }>(`select private.log_readable($1) as ok`, [`${a}/${OLD}.avl.gz`])).toEqual([{ ok: false }]);
    expect(await db.sql<{ ok: boolean }>(`select private.log_readable($1) as ok`, [`${a}/${NEW}.avl.gz`])).toEqual([{ ok: true }]);
  });

  it('a gridshot run is unaffected, whatever its summary says', async () => {
    const a = await player('aaa');
    await verified(a, GRID, 'gridshot', 50, '{}');
    await verified(a, ONE, 'gridshot', 60, '{"switchRules": 1}');
    const [{ n }] = await db.sql<{ n: number }>(`select count(*)::integer as n from public.runs r where public.counted(r)`);
    expect(n).toBe(2);
    expect((await db.sql<{ score: number }>(`select score from public.board_window('gridshot', 30000, null, null)`)).map((r) => r.score)).toEqual([60]);
  });

  it('an old best no longer decides a new run\'s log: best_score and stale_logs skip it, and keep its log', async () => {
    const a = await player('aaa');
    await verified(a, OLD, 'switchflick', 4200, '{}');
    await verified(a, NEW, 'switchflick', 31, '{"switchRules": 2}');
    expect(await db.sql(`select public.best_score($1, 'switchflick', 30000, null) as s`, [a])).toEqual([{ s: 31 }]);
    expect(await db.sql(`select * from public.stale_logs($1, 100)`, [WEEK])).toEqual([]);
  });

  it('the profile\'s recent list leaves out an old-rules switching run, so every listed run opens', async () => {
    const a = await player('aaa');
    await verified(a, OLD, 'switchflick', 4200, '{}');
    await verified(a, NEW, 'switchflick', 31, '{"switchRules": 2}');
    await verified(a, GRID, 'gridshot', 50, '{}');
    const rows = await db.sql<{ run_id: string }>(`select run_id from public.profile_recent($1)`, [a]);
    expect(rows.map((r) => r.run_id).sort()).toEqual([NEW, GRID].sort());
  });

  it('log retention: new switching and gridshot non-bests are still stale; gridshot best_score ignores old switching runs', async () => {
    const a = await player('aaa');
    const LOW = '00000000-0000-4000-8000-0000000000b1';
    const GLOW = '00000000-0000-4000-8000-0000000000b2';
    await verified(a, OLD, 'switchflick', 4200, '{}');
    await verified(a, NEW, 'switchflick', 31, '{"switchRules": 2}');
    await verified(a, LOW, 'switchflick', 5, '{"switchRules": 2}');
    await db.sql(`update public.runs set at = now() - interval '30 days' where id = $1`, [LOW]);
    await verified(a, GRID, 'gridshot', 50, '{}');
    await verified(a, GLOW, 'gridshot', 10, '{}');
    await db.sql(`update public.runs set at = now() - interval '30 days' where id = $1`, [GLOW]);
    const stale = await db.sql<{ run_id: string }>(`select run_id from public.stale_logs(now() - interval '7 days', 100)`);
    expect(stale.map((r) => r.run_id).sort()).toEqual([LOW, GLOW].sort());
    expect(await db.sql(`select public.best_score($1, 'gridshot', 30000, null) as s`, [a])).toEqual([{ s: 50 }]);
  });

  it('the file keeps the privileges of the functions it replaces', async () => {
    const fns = [
      'public.counted(public.runs)',
      'public.board_window(text, integer, timestamptz, timestamptz)',
      'public.best_score(uuid, text, integer, timestamptz)',
      'public.stale_logs(timestamptz, integer)',
      'public.profile_recent(uuid)',
    ];
    const pre = await openDb({ through: '20261204000027_switching.sql' });
    try {
      const read = async () => {
        const out: Record<string, unknown> = {};
        for (const fn of fns) {
          const [{ acl, def }] = await pre.sql<{ acl: string | null; def: string }>(
            `select proacl::text as acl, (prosecdef::text || ' ' || provolatile::text || ' ' || proconfig::text || ' ' || proowner::regrole::text) as def from pg_proc where oid = $1::regprocedure`,
            [fn],
          );
          const can: Record<string, boolean> = {};
          for (const role of ['anon', 'authenticated', 'service_role']) {
            const [{ ok }] = await pre.sql<{ ok: boolean }>(`select has_function_privilege($1, $2::regprocedure, 'execute') as ok`, [role, fn]);
            can[role] = ok;
          }
          out[fn] = { acl, def, can };
        }
        return out;
      };
      const before = await read();
      expect(Object.values(before).map((v) => (v as { def: string }).def.startsWith('true s'))).toEqual(fns.map(() => true));
      await pre.exec(readRules());
      expect(await read()).toEqual(before);
    } finally {
      await pre.close();
    }
  }, 60_000);

  it('the file states the one condition and its lock_timeout', () => {
    const sql = readRules();
    expect(sql).toContain(`set lock_timeout = '5s';`);
    expect(sql).toContain(`(r.drill not in ('switchtrack', 'switchflick') or coalesce((r.data->>'switchRules') = '2', false))`);
    expect(sql).toMatch(/reset lock_timeout;\s*$/);
    // Each replaced function's own body carries a switching condition.
    const bodies = sql.split(/create or replace function /).slice(1);
    expect(bodies.length).toBeGreaterThanOrEqual(5);
    for (const body of bodies) expect(body, body.slice(0, 40)).toMatch(/\(r\.drill not in \('switchtrack', 'switchflick'\) or (coalesce\()?\(r\.data->>'switchRules'\) = '2'/);
  });
});
