import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { openDb, type Db } from './harness';

// The database's reads at full size: 20000 players and up to 7 million rows, each read under a time limit.
// Loading the rows takes minutes and the limits only mean something on an idle machine, so these are not
// part of `npm test`: run `npm run test:scale`, with nothing else running, whenever supabase/ changes and
// before a migration goes live.

type Who = Parameters<Db['as']>[0];
type Row = Record<string, unknown>;
const user = (uid: string): Who => ({ role: 'authenticated', uid });
const ANON: Who = { role: 'anon' };
const SERVICE: Who = { role: 'service_role' };

describe('reads at full size', () => {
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

  /**
   * `read` with every query planned for its own arguments, so its time does not depend on what this session ran
   * before. Left to itself Postgres (18 and later keep plans for SQL functions) settles, after a few all-time board
   * reads, on one general plan for board_window, and season_podiums_at goes from about 450 ms to 2200 ms.
   */
  const ownPlans = async <T>(read: () => Promise<T>): Promise<T> => {
    await db.sql('set plan_cache_mode = force_custom_plan');
    try {
      return await read();
    } finally {
      await db.sql('reset plan_cache_mode');
    }
  };

  const as = <T = Row>(who: Who, text: string, params: unknown[] = []) => db.as(who, (q) => q<T>(text, params));

  it('a board read stays cheap with 20000 players', async () => {
    // Before the fix round the board rule called counted() per run and took about 4 s here.
    // The runs fill the 12 seasons from 2026-12, the 7-day board is their last week and the podiums
    // are read at the 12th season's end (05:00Z, midnight in New York): every instant is named, so the guard measures the same work
    // whatever the day it runs.
    await db.sql('begin');
    await db.sql('set local session_replication_role = replica');
    await db.sql(`insert into auth.users (id) select gen_random_uuid() from generate_series(1, 20000)`);
    await db.sql(`insert into public.profiles (id, handle) select id, 'pl_' || row_number() over () from auth.users`);
    await db.sql(
      `insert into public.runs (user_id, id, at, drill, duration_ms, played_ms, score, accuracy, cm360, data, verified)
       select u.id, gen_random_uuid(), timestamptz '2026-12-01 00:00:00+00' + make_interval(secs => random() * 365 * 86400),
         'gridshot', 30000, 30000, random() * 1000, 1, 30, '{}', true
       from auth.users u, generate_series(1, 3)`,
    );
    // Three badges each, and a pick: half pick one they hold, half one they do not (none shows).
    await db.sql(`insert into public.badges (user_id, badge) select u.id, b from auth.users u, unnest(array['podium', 'supporter', 'beta']) b`);
    await db.sql(`update public.profiles set badge = case when random() < 0.5 then 'beta' else 'dev' end`);
    await db.sql('commit');
    await db.sql('analyze');
    const [{ id: uid }] = await db.sql<{ id: string }>(`select id from auth.users limit 1`);
    const timed = async (text: string, params: unknown[] = []) => {
      const t0 = performance.now();
      const rows = await as(ANON, text, params);
      return { ms: performance.now() - t0, rows: rows.length };
    };
    for (const [text, params, rows] of [
      [`select * from public.board_page('gridshot', 30000, null, 100, 0)`, [], 100],
      [`select * from public.board_page('gridshot', 30000, '2027-11-24 00:00:00+00', 100, 0)`, [], 100],
      [`select * from public.board_rank('gridshot', 30000, null, $1)`, [uid], 1],
      [`select * from public.profile_bests($1)`, [uid], 1],
    ] as const) {
      const t = await timed(text, [...params]);
      expect([text, t.rows]).toEqual([text, rows]);
      expect(t.ms, text).toBeLessThan(1500);
    }
    // Every row carries its badge: the pick where held, else none.
    const badges = await db.sql<{ badge: string; pick: string }>(
      `select b.badge, p.badge as pick from public.board_page('gridshot', 30000, null, 100, 0) b join public.profiles p on p.id = b.user_id`,
    );
    expect(badges.map((b) => b.badge)).toEqual(badges.map((b) => (b.pick === 'dev' ? null : 'beta')));
    expect(new Set(badges.map((b) => b.badge)).size).toBe(2);
    // The podiums of the 12 seasons, as the superuser (season_podiums_at is internal): 12 boards
    // without a run, and gridshot 30 s's 60000 runs a month at a time.
    const t0 = performance.now();
    const podiums = await ownPlans(() => db.sql(`select * from public.season_podiums_at('2027-12-01 05:00:00+00')`));
    const ms = performance.now() - t0;
    expect(podiums).toHaveLength(12 * 3);
    console.log(`season_podiums_at over 12 seasons: ${Math.round(ms)} ms`);
    expect(ms, 'season_podiums_at').toBeLessThan(1500);
  }, 120_000);

  it('a daily board read stays cheap with 20000 players at 10 attempts a day', async () => {
    // Every player has 10 daily runs on day 7 (their runs rows unverified, as the server stores one;
    // plays are unlimited and every attempt is a row), and 10 on day 6, so the read steps past another
    // day's rows. The bound is the board read's above.
    await db.sql('begin');
    await db.sql('set local session_replication_role = replica');
    await db.sql(`insert into auth.users (id) select gen_random_uuid() from generate_series(1, 20000)`);
    await db.sql(`insert into public.profiles (id, handle) select id, 'pl_' || row_number() over () from auth.users`);
    await db.sql(
      `insert into public.runs (user_id, id, at, drill, duration_ms, played_ms, score, accuracy, cm360, data)
       select u.id, gen_random_uuid(), timestamptz '2026-12-07 00:00:00+00' + make_interval(secs => d * 86400 + random() * 86000),
         'gridshot', 30000, 30000, random() * 1000, 1, 30, '{}'
       from auth.users u, generate_series(6, 7) d, generate_series(1, 10) k`,
    );
    await db.sql(
      `insert into public.daily_runs (user_id, run_id, day, at, score, accuracy, cm360)
       select user_id, id, extract(day from at)::integer - 7, at, score, accuracy, cm360 from public.runs`,
    );
    await db.sql('commit');
    await db.sql('analyze');
    expect(await db.sql(`select day, count(*)::int as n from public.daily_runs group by day order by day`)).toEqual([
      { day: 6, n: 200000 },
      { day: 7, n: 200000 },
    ]);
    // the load kept daily_bests (its triggers fire on a bulk load too): one row a player a day
    expect(await db.sql(`select count(*)::int as n from public.daily_bests`)).toEqual([{ n: 40000 }]);
    const [{ id: uid }] = await db.sql<{ id: string }>(`select id from auth.users limit 1`);
    for (const [who, text, params, rows] of [
      [ANON, `select * from public.daily_page(7, 100, 0)`, [], 100],
      [ANON, `select * from public.daily_page(7, 100, 19950)`, [], 50],
      [ANON, `select public.daily_me(7, $1)`, [uid], 1],
      [user(uid), `select public.daily_me(7, $1)`, [uid], 1],
      [SERVICE, `select * from public.daily_top(7)`, [], 1],
      [SERVICE, `select * from public.daily_rank(7, $1)`, [uid], 1],
    ] as const) {
      const t0 = performance.now();
      const got = await as(who, text, [...params]);
      const ms = performance.now() - t0;
      console.log(`${text} (${who.role}) at 10 attempts: ${Math.round(ms)} ms`);
      expect([text, got.length]).toEqual([text, rows]);
      expect(ms, text).toBeLessThan(1500);
    }
  }, 300_000);

  it('the calendar\'s read stays cheap for a player who played every day: 31 boards of 20000 players at 10 attempts a day beside a million drill runs', async () => {
    // Every player has 10 counted daily runs on each of days 1 to 31 (every attempt is a row), and 50
    // verified drill runs; one of them reads their month. A few rows that rank nowhere are mixed in (held,
    // hidden, a banned player's).
    await db.sql('begin');
    await db.sql('set local session_replication_role = replica');
    await db.sql(`insert into auth.users (id) select gen_random_uuid() from generate_series(1, 20000)`);
    await db.sql(`insert into public.profiles (id, handle, banned) select id, 'pl_' || row_number() over (), row_number() over () % 997 = 0 from auth.users`);
    await db.sql(
      `insert into public.runs (user_id, id, at, drill, duration_ms, played_ms, score, accuracy, cm360, data, hidden)
       select u.id, gen_random_uuid(), timestamptz '2026-11-30 00:00:00+00' + make_interval(secs => d * 86400 + random() * 86000),
         'gridshot', 30000, 30000, random() * 1000, 1, 30, '{}', random() < 0.001
       from auth.users u, generate_series(1, 31) d, generate_series(1, 10) k`,
    );
    await db.sql(
      `insert into public.daily_runs (user_id, run_id, day, at, score, accuracy, cm360, held)
       select user_id, id, extract(day from at)::integer, at, score, accuracy, cm360, random() < 0.001 from public.runs`,
    );
    // and the drill boards' runs beside them: 50 verified runs a player, a million, none a daily's
    await db.sql(
      `insert into public.runs (user_id, id, at, drill, duration_ms, played_ms, score, accuracy, cm360, data, verified)
       select u.id, gen_random_uuid(), timestamptz '2026-11-01 00:00:00+00' + make_interval(secs => i * 3600),
         'gridshot', 30000, 30000, random() * 1000, 1, 30, '{}', true
       from auth.users u, generate_series(1, 50) i`,
    );
    await db.sql('commit');
    await db.sql('analyze');
    expect(await db.sql(`select count(distinct day)::int as days, count(*)::int as n from public.daily_runs`)).toEqual([{ days: 31, n: 6200000 }]);
    expect(await db.sql(`select count(*)::int as n from public.runs where verified`)).toEqual([{ n: 1000000 }]);
    const [{ id: uid }] = await db.sql<{ id: string }>(
      `select d.user_id as id from public.daily_runs d join public.profiles p on p.id = d.user_id and not p.banned
       join public.runs r on r.user_id = d.user_id and r.id = d.run_id and not r.hidden
       where not d.held group by d.user_id having count(distinct d.day) = 31 limit 1`,
    );
    const t0 = performance.now();
    const got = await as(user(uid), `select * from public.daily_days($1, 1, 42)`, [uid]);
    const ms = performance.now() - t0;
    expect(got).toHaveLength(31);
    // the same ranks as each day's board
    for (const day of [1, 16, 31]) {
      const [want] = await db.sql<{ rank: string; total: string }>(`select rank, total from public.daily_window($1) where user_id = $2`, [day, uid]);
      const row = got.find((r) => r.day === day)!;
      expect([day, Number(row.rank), Number(row.total)]).toEqual([day, Number(want.rank), Number(want.total)]);
    }
    console.log(`daily_days over 31 boards of 20000 at 10 attempts: ${Math.round(ms)} ms`);
    expect(ms, 'daily_days').toBeLessThan(1500);
  }, 600_000);
});
