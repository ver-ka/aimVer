// 20261204000021_daily.sql: daily_runs (the verdicts of daily runs), the daily board (daily_window,
// daily_page, daily_me), the streak (daily_streak, against STREAK_CASES of src/daily/streak.ts) and the
// server's functions. Daily runs live in public.runs as unverified, so the drill boards never see them.

import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { STREAK_CASES } from '../../src/daily/streak';
import { openDb, type Db } from './harness';

type Who = Parameters<Db['as']>[0];
type Row = Record<string, unknown>;
const ANON: Who = { role: 'anon' };
const SERVICE: Who = { role: 'service_role' };
const user = (uid: string): Who => ({ role: 'authenticated', uid });
const DENIED = /permission denied/;

describe('daily', () => {
  let db: Db;
  let n = 0;

  beforeAll(async () => {
    db = await openDb();
  }, 30_000);
  afterAll(async () => {
    await db.close();
  });
  beforeEach(async () => {
    await db.reset();
  });

  const as = <T = Row>(who: Who, text: string, params: unknown[] = []) => db.as(who, (q) => q<T>(text, params));

  /** A player with a profile (banned when asked); their id. */
  const player = async (banned = false) => {
    const id = await db.addUser();
    await db.sql(`insert into public.profiles (id, handle, banned) values ($1, $2, $3)`, [id, `dp_${++n}`, banned]);
    return id;
  };
  /**
   * A daily run of `uid` on `day`: its runs row (unverified, as the server stores a daily run; hidden
   * when asked) and its daily_runs row (held when asked), as the superuser; its id.
   */
  const daily = async (
    uid: string,
    day: number,
    score: number,
    o: { at?: string; id?: string; held?: boolean; hidden?: boolean; verified?: boolean } = {},
  ) => {
    const id = o.id ?? crypto.randomUUID();
    const at = o.at ?? '2026-12-10T12:00:00Z';
    await db.sql(
      `insert into public.runs (user_id, id, at, drill, duration_ms, played_ms, score, accuracy, cm360, data, verified, hidden)
       values ($1, $2, $3, 'gridshot', 30000, 30000, $4, 1, 30, '{}', $5, $6)`,
      [uid, id, at, score, o.verified ?? false, o.hidden ?? false],
    );
    await db.sql(
      `insert into public.daily_runs (user_id, run_id, day, at, score, accuracy, cm360, held) values ($1, $2, $3, $4, $5, 1, 30, $6)`,
      [uid, id, day, at, score, o.held ?? false],
    );
    return id;
  };
  const page = (day: number, limit = 100, offset = 0) =>
    as(ANON, `select * from public.daily_page($1, $2, $3)`, [day, limit, offset]);

  it('STREAK_CASES on the SQL rule', async () => {
    for (const c of STREAK_CASES) {
      const uid = await player();
      for (const r of c.runs) await daily(uid, r.day, 1, { held: r.held, hidden: r.hidden });
      if (c.banned) await db.sql(`update public.profiles set banned = true where id = $1`, [uid]);
      const got = await db.sql(`select * from public.daily_streak($1)`, [uid]);
      expect([c.name, got]).toEqual([c.name, [{ best: c.want.best, last_day: c.want.lastDay, last_run: c.want.lastRun }]]);
    }
    // A user without a profile has no streak either.
    const ghost = await db.addUser();
    await daily(ghost, 3, 1);
    expect(await db.sql(`select * from public.daily_streak($1)`, [ghost])).toEqual([{ best: 0, last_day: null, last_run: 0 }]);
  });

  it('the board rule', async () => {
    const [a, b, c, d] = [await player(), await player(), await player(), await player()];
    const banned = await player(true);
    const ghost = await db.addUser();
    const other = await player();
    await daily(a, 5, 100, { at: '2026-12-10T01:00:00Z' });
    const aBest = await daily(a, 5, 200, { at: '2026-12-10T03:00:00Z' });
    await daily(a, 5, 900, { at: '2026-12-10T04:00:00Z', held: true });
    await daily(a, 5, 800, { at: '2026-12-10T05:00:00Z', hidden: true });
    const bBest = await daily(b, 5, 200, { at: '2026-12-10T02:00:00Z' });
    const cRun = await daily(c, 5, 150, { at: '2026-12-10T06:00:00Z', id: '00000000-0000-4000-8000-00000000000a' });
    const dRun = await daily(d, 5, 150, { at: '2026-12-10T06:00:00Z', id: '00000000-0000-4000-8000-00000000000b' });
    await daily(banned, 5, 1000);
    await daily(ghost, 5, 1000);
    await daily(other, 6, 999);
    // A player whose only run of the day is hidden, and one whose only run is held, are off.
    await daily(await player(), 5, 5000, { hidden: true });
    await daily(await player(), 5, 5000, { held: true });

    const rows = await page(5);
    expect(rows.map((r) => [Number(r.rank), Number(r.total), r.user_id, r.run_id, r.score, r.has_log])).toEqual([
      [1, 4, b, bBest, 200, false],
      [2, 4, a, aBest, 200, false],
      [3, 4, c, cRun, 150, false],
      [4, 4, d, dRun, 150, false],
    ]);
    expect(rows[0]).toMatchObject({ handle: expect.stringMatching(/^dp_/), accuracy: 1, cm360: 30, country: null, avatar_url: null });
    expect((await page(6)).map((r) => r.user_id)).toEqual([other]);
    expect(await page(7)).toEqual([]);
    // board_page's limit and offset rule.
    expect((await page(5, 1, 1)).map((r) => r.user_id)).toEqual([a]);
    expect(await page(5, 0, 0)).toHaveLength(1);
    expect(await page(5, null as unknown as number, -3)).toHaveLength(4);
    // The same columns, names and types in order, as board_page, but its badge and badge tier: a daily row shows the name colour (000024), no badge.
    const result = async (fn: string) => (await db.sql<{ r: string }>(`select pg_get_function_result($1::regprocedure) as r`, [fn]))[0].r;
    expect(await result('public.daily_page(integer, integer, integer)')).toEqual(
      (await result('public.board_page(text, integer, timestamptz, integer, integer)')).replace(', badge text, name_colour text, badge_tier integer)', ', name_colour text)'),
    );
  });

  it('daily_me', async () => {
    const [a, b] = [await player(), await player()];
    const heldOnly = await player();
    await daily(a, 4, 10);
    const aRun = await daily(a, 5, 300);
    await daily(b, 5, 400);
    await daily(heldOnly, 5, 999, { held: true });
    // read as that player (the streak is the caller's alone), or as `who`
    const me = async (day: number, uid: string, who: Who = user(uid)) =>
      (await as<{ v: Row }>(who, `select public.daily_me($1, $2) as v`, [day, uid]))[0].v;

    const mine = await me(5, a);
    expect(mine.streak).toEqual({ best: 2, last_day: 5, last_run: 2 });
    expect(Object.keys(mine.row as Row).sort()).toEqual(
      ['rank', 'total', 'user_id', 'handle', 'avatar_url', 'country', 'run_id', 'score', 'accuracy', 'cm360', 'at', 'has_log', 'name_colour'].sort(),
    );
    expect(mine.row).toMatchObject({ rank: 2, total: 2, user_id: a, run_id: aRun, score: 300, has_log: false });
    expect(await me(5, heldOnly)).toEqual({ row: null, streak: { best: 1, last_day: 5, last_run: 1 } });
    expect(await me(5, crypto.randomUUID())).toEqual({ row: null, streak: { best: 0, last_day: null, last_run: 0 } });
    // Another player, anon or the server: the board row stays, the streak reads as none (it would tell
    // the days a player's runs were all held).
    const none = { best: 0, last_day: null, last_run: 0 };
    for (const who of [user(b), ANON, SERVICE]) {
      expect(await me(5, a, who)).toEqual({ row: mine.row, streak: none });
      expect(await me(5, heldOnly, who)).toEqual({ row: null, streak: none });
    }
  });

  it('daily_days: the caller\'s own played days of a span, each with its rank on that board or none (held); no hidden; none banned', async () => {
    const [a, b] = [await player(), await player()];
    const banned = await player(true);
    await daily(a, 3, 100);
    await daily(b, 3, 200);
    await daily(a, 4, 50, { held: true });
    await daily(a, 5, 10, { hidden: true });
    await daily(a, 6, 70);
    await daily(a, 6, 90);
    await daily(a, 9, 1);
    await daily(banned, 3, 999);
    const days = (who: Who, uid: string, from: number, to: number) =>
      as(who, `select * from public.daily_days($1, $2, $3)`, [uid, from, to]).then((rs) =>
        rs.map((r) => [r.day, r.rank === null ? null : Number(r.rank), r.total === null ? null : Number(r.total)]),
      );
    const mine = (uid: string, from: number, to: number) => days(user(uid), uid, from, to);
    expect(await mine(a, 1, 8)).toEqual([
      [3, 2, 2],
      [4, null, null],
      [6, 1, 1],
    ]);
    expect(await mine(a, 4, 9)).toEqual([
      [4, null, null],
      [6, 1, 1],
      [9, 1, 1],
    ]);
    // another player's days answer nothing, held ones included
    expect(await days(user(b), a, 1, 9)).toEqual([]);
    expect(await days(SERVICE, a, 1, 9)).toEqual([]);
    expect(await mine(banned, 1, 8)).toEqual([]);
    expect(await mine(a, 8, 1)).toEqual([]);
    // anon cannot call it at all
    await expect(as(ANON, `select * from public.daily_days($1, 1, 9)`, [a])).rejects.toThrow(DENIED);
    // a span is 42 days at most: the rest is cut
    await daily(a, 60, 5);
    expect((await mine(a, 1, 100)).map((d) => d[0])).toEqual([3, 4, 6, 9]);
    expect((await mine(a, 20, 100)).map((d) => d[0])).toEqual([60]);
  });

  it('daily_days ranks each played day as daily_window does: ties by time then run id, held and hidden rows and banned players passed over', async () => {
    // A daily row's run is never a verified one (the server refuses a verified id as ticket_used), so no
    // verified rows here: daily_days relies on that invariant (the migration's comment).
    const players = [];
    for (let i = 0; i < 12; i++) players.push(await player(i === 11));
    const ids = (k: number) => `00000000-0000-4000-8000-${String(k).padStart(12, '0')}`;
    let k = 0;
    for (const day of [2, 3, 4]) {
      for (const [i, uid] of players.entries()) {
        // scores tie in pairs; within a pair the time ties on day 3, so the run id decides
        const score = 100 - Math.floor(i / 2) * 10;
        const at = day === 3 ? '2026-12-10T05:00:00Z' : `2026-12-10T0${(i % 2) + 1}:00:00Z`;
        await daily(uid, day, score, { at, id: ids(++k) });
        // rows that never rank, over everyone: held, hidden
        if (i % 3 === 0) await daily(uid, day, 999, { held: true });
        if (i % 4 === 1) await daily(uid, day, 998, { hidden: true });
      }
    }
    // a player whose only row on day 4 is held: played, not ranked
    const heldOnly = await player();
    await daily(heldOnly, 4, 1000, { held: true });
    // a player whose rows on day 3 are all hidden, over everyone: off that board, out of its total
    const hiddenAll = await player();
    await daily(hiddenAll, 3, 5000, { hidden: true });
    await daily(hiddenAll, 3, 4000, { hidden: true });
    await daily(hiddenAll, 2, 1);
    for (const uid of [...players, heldOnly, hiddenAll]) {
      const got = await as(user(uid), `select * from public.daily_days($1, 1, 9)`, [uid]);
      for (const day of [2, 3, 4]) {
        const want = await db.sql<{ rank: string; total: string }>(`select rank, total from public.daily_window($1) where user_id = $2`, [day, uid]);
        const row = got.find((r) => r.day === day);
        const banned = uid === players[11];
        if (banned) {
          expect(row).toBeUndefined();
          continue;
        }
        if (uid === heldOnly && day !== 4) continue;
        if (uid === hiddenAll && day !== 2) {
          expect(row).toBeUndefined();
          continue;
        }
        expect([day, row && (row.rank === null ? null : Number(row.rank)), row && (row.total === null ? null : Number(row.total))]).toEqual([
          day,
          want[0] ? Number(want[0].rank) : null,
          want[0] ? Number(want[0].total) : null,
        ]);
      }
    }
    // the hidden player is in no total of day 3, and last on day 2
    const total3 = await db.sql<{ total: string }>(`select total from public.daily_window(3) limit 1`);
    const day3 = (await as(user(players[0]), `select * from public.daily_days($1, 3, 3)`, [players[0]]))[0];
    expect(Number(day3.total)).toBe(Number(total3[0].total));
    expect(Number(day3.total)).toBe(11);
  });

  it('a client reads through the functions only', async () => {
    const uid = await player();
    const run = await daily(uid, 5, 10);
    const me = user(uid);
    await expect(as(me, `select * from public.daily_runs`)).rejects.toThrow(DENIED);
    await expect(as(ANON, `select * from public.daily_runs`)).rejects.toThrow(DENIED);
    await expect(
      as(me, `insert into public.daily_runs (user_id, run_id, day, at, score, accuracy, cm360) values ($1, $2, 6, now(), 1, 1, 1)`, [uid, run]),
    ).rejects.toThrow(DENIED);
    await expect(as(me, `update public.daily_runs set held = false`)).rejects.toThrow(DENIED);
    await expect(as(me, `delete from public.daily_runs`)).rejects.toThrow(DENIED);
    for (const text of [
      `select public.daily_write($1, '{}')`,
      `select * from public.daily_top(5)`,
      `select public.daily_best($1, 5)`,
      `select * from public.daily_verdict($1, $1)`,
      `select * from public.daily_rank(5, $1)`,
      `select * from public.daily_window(5)`,
      `select * from public.daily_streak($1)`,
    ]) {
      const params = text.includes('$1') ? [uid] : [];
      for (const who of [ANON, me]) await expect(as(who, text, params), text).rejects.toThrow(DENIED);
    }
    for (const who of [ANON, me, SERVICE]) {
      expect(await as(who, `select * from public.daily_page(5, 100, 0)`)).toHaveLength(1);
      expect(await as(who, `select public.daily_me(5, $1) as v`, [uid])).toHaveLength(1);
    }
    // daily_days answers the signed-in caller alone
    expect(await as(me, `select * from public.daily_days($1, 1, 9)`, [uid])).toHaveLength(1);
    await expect(as(ANON, `select * from public.daily_days($1, 1, 9)`, [uid])).rejects.toThrow(DENIED);
  });

  it('daily_write is once per run', async () => {
    const [uid, other] = [await player(), await player()];
    const id = crypto.randomUUID();
    await db.sql(
      `insert into public.runs (user_id, id, at, drill, duration_ms, played_ms, score, accuracy, cm360, data)
       values ($1, $2, now(), 'gridshot', 30000, 30000, 50, 1, 30, '{}')`,
      [uid, id],
    );
    const write = (row: Row) => as<{ v: boolean }>(SERVICE, `select public.daily_write($1, $2) as v`, [uid, JSON.stringify(row)]);
    const row = { user_id: other, run_id: id, day: 5, at: '2026-12-10T12:00:00.000Z', score: 50, accuracy: 0.5, cm360: 30 };
    expect(await write(row)).toEqual([{ v: true }]);
    const stored = await db.sql(`select * from public.daily_runs`);
    // user_id comes from p_user, never from the row; held defaults to false.
    expect(stored).toEqual([{ user_id: uid, run_id: id, day: 5, at: new Date(row.at), score: 50, accuracy: 0.5, cm360: 30, held: false }]);
    expect(await write({ ...row, score: 999, held: true, day: 6 })).toEqual([{ v: false }]);
    expect(await db.sql(`select * from public.daily_runs`)).toEqual(stored);
    // A held verdict is stored as held; a run that is not the player's is refused.
    const id2 = crypto.randomUUID();
    await db.sql(
      `insert into public.runs (user_id, id, at, drill, duration_ms, played_ms, score, accuracy, cm360, data)
       values ($1, $2, now(), 'gridshot', 30000, 30000, 50, 1, 30, '{}')`,
      [uid, id2],
    );
    expect(await write({ ...row, run_id: id2, held: true })).toEqual([{ v: true }]);
    expect(await as(SERVICE, `select * from public.daily_verdict($1, $2)`, [uid, id2])).toEqual([{ day: 5, held: true }]);
    await expect(as(SERVICE, `select public.daily_write($1, $2)`, [other, JSON.stringify(row)])).rejects.toThrow(/foreign key/);
  });

  it('the server reads: top, best, verdict and rank', async () => {
    const [a, b] = [await player(), await player()];
    const aRun = await daily(a, 5, 300);
    await daily(a, 5, 900, { held: true });
    await daily(a, 5, 800, { hidden: true });
    await daily(b, 5, 400);
    const s = (text: string, params: unknown[]) => as(SERVICE, text, params);
    expect(await s(`select * from public.daily_top($1)`, [5])).toEqual([{ top: 400, total: 2 }]);
    expect(await s(`select * from public.daily_top($1)`, [9])).toEqual([{ top: null, total: 0 }]);
    expect(await s(`select public.daily_best($1, $2) as v`, [a, 5])).toEqual([{ v: 300 }]);
    expect(await s(`select public.daily_best($1, $2) as v`, [a, 6])).toEqual([{ v: null }]);
    expect(await s(`select * from public.daily_verdict($1, $2)`, [a, aRun])).toEqual([{ day: 5, held: false }]);
    expect(await s(`select * from public.daily_verdict($1, $2)`, [a, crypto.randomUUID()])).toEqual([]);
    expect(await s(`select * from public.daily_rank($1, $2)`, [5, a])).toEqual([{ rank: 2, total: 2 }]);
    expect(await s(`select * from public.daily_rank($1, $2)`, [5, crypto.randomUUID()])).toEqual([]);
  });

  it('a daily row whose run is verified (a drill run of that id) is off the board and the best', async () => {
    const [a, b] = [await player(), await player()];
    await daily(a, 5, 900, { verified: true });
    const aRun = await daily(a, 5, 300);
    await daily(b, 5, 5000, { verified: true });
    const s = (text: string, params: unknown[]) => as(SERVICE, text, params);
    expect((await page(5)).map((r) => [r.user_id, r.run_id, r.score])).toEqual([[a, aRun, 300]]);
    expect(await s(`select * from public.daily_top($1)`, [5])).toEqual([{ top: 300, total: 1 }]);
    expect(await s(`select public.daily_best($1, $2) as v`, [a, 5])).toEqual([{ v: 300 }]);
    expect(await s(`select public.daily_best($1, $2) as v`, [b, 5])).toEqual([{ v: null }]);
    expect(await s(`select * from public.daily_rank($1, $2)`, [5, b])).toEqual([]);
  });

  it("the header's release of a held run returns the one row it changed, and none for a mistyped id", async () => {
    const uid = await player();
    const run = await daily(uid, 5, 700, { held: true });
    const release = (runId: string) =>
      db.sql(`update public.daily_runs set held = false where user_id = $1 and run_id = $2 returning user_id, run_id, day, score, held`, [uid, runId]);
    expect(await release(crypto.randomUUID())).toEqual([]);
    expect(await release(run)).toEqual([{ user_id: uid, run_id: run, day: 5, score: 700, held: false }]);
    expect((await page(5)).map((r) => r.run_id)).toEqual([run]);
  });

  it('deleting the run removes its daily row', async () => {
    const uid = await player();
    const run = await daily(uid, 5, 10);
    const keep = await daily(uid, 6, 10);
    await db.sql(`delete from public.runs where user_id = $1 and id = $2`, [uid, run]);
    expect(await db.sql(`select run_id from public.daily_runs`)).toEqual([{ run_id: keep }]);
  });

  it('daily_bests keeps each player\'s best row of a day that is not held, through writes, releases, holds and deletes', async () => {
    const [a, b] = [await player(), await player()];
    const bests = async () =>
      (await db.sql<Row>(`select day, user_id, run_id, score from public.daily_bests order by day, score desc`)).map((r) => [r.day, r.user_id, r.run_id, r.score]);
    const a1 = await daily(a, 5, 100, { at: '2026-12-10T01:00:00Z' });
    const a2 = await daily(a, 5, 300, { at: '2026-12-10T02:00:00Z' });
    // a tie on score goes to the earlier row, then the lower run id, as the board's order
    await daily(a, 5, 300, { at: '2026-12-10T03:00:00Z' });
    const aHeld = await daily(a, 5, 900, { held: true });
    const a6 = await daily(a, 6, 50);
    const b1 = await daily(b, 5, 200);
    expect(await bests()).toEqual([[5, a, a2, 300], [5, b, b1, 200], [6, a, a6, 50]]);
    // the server's write (daily_write) keeps it too
    const id = crypto.randomUUID();
    await db.sql(
      `insert into public.runs (user_id, id, at, drill, duration_ms, played_ms, score, accuracy, cm360, data)
       values ($1, $2, now(), 'gridshot', 30000, 30000, 400, 1, 30, '{}')`,
      [b, id],
    );
    await as(SERVICE, `select public.daily_write($1, $2)`, [b, JSON.stringify({ run_id: id, day: 5, at: '2026-12-10T09:00:00Z', score: 400, accuracy: 1, cm360: 30 })]);
    expect(await bests()).toEqual([[5, b, id, 400], [5, a, a2, 300], [6, a, a6, 50]]);
    // a release puts the held row in; holding it again takes it out
    await db.sql(`update public.daily_runs set held = false where user_id = $1 and run_id = $2`, [a, aHeld]);
    expect((await bests())[0]).toEqual([5, a, aHeld, 900]);
    await db.sql(`update public.daily_runs set held = true where user_id = $1 and run_id = $2`, [a, aHeld]);
    expect((await bests())[1]).toEqual([5, a, a2, 300]);
    // deleting the best's run (and so its daily row) falls back to the next row, and the last one leaves none
    await db.sql(`delete from public.runs where user_id = $1 and id = $2`, [a, a2]);
    expect((await bests())[1]).toEqual([5, a, expect.any(String), 300]);
    await db.sql(`delete from public.runs where user_id = $1 and id = $2`, [a, a6]);
    expect((await bests()).map((r) => r[0])).toEqual([5, 5]);
    // a hidden best's run leaves daily_bests alone; the board passes over it to the next counted row
    const [bestA] = (await db.sql<Row>(`select run_id from public.daily_bests where user_id = $1 and day = 5`, [a]));
    await db.sql(`update public.runs set hidden = true where user_id = $1 and id = $2`, [a, bestA.run_id]);
    expect((await page(5)).map((r) => [r.user_id, r.run_id])).toEqual([[b, id], [a, a1]]);
    // nobody reads it but the functions
    for (const who of [ANON, user(a)]) await expect(as(who, `select * from public.daily_bests`)).rejects.toThrow(DENIED);
    // rows loaded without triggers (session_replication_role = replica, as the tests' loader) still keep it
    await db.sql('begin');
    await db.sql('set local session_replication_role = replica');
    const c1 = await daily(b, 7, 70);
    await db.sql('commit');
    expect((await bests()).at(-1)).toEqual([7, b, c1, 70]);
  });

  it('drill boards ignore daily runs', async () => {
    const dailyOnly = await player();
    const ranked = await player();
    // The daily run scores far above the ranked one, inside December 2026's season.
    await daily(dailyOnly, 5, 5000, { at: '2026-12-10T12:00:00Z' });
    await db.sql(
      `insert into public.runs (user_id, id, at, drill, duration_ms, played_ms, score, accuracy, cm360, data, verified)
       values ($1, gen_random_uuid(), '2026-12-11T12:00:00Z', 'gridshot', 30000, 30000, 10, 1, 30, '{}', true)`,
      [ranked],
    );
    const users = (rows: Row[]) => rows.map((r) => r.user_id);
    expect(users(await as(ANON, `select * from public.board_page('gridshot', 30000, null, 100, 0)`))).toEqual([ranked]);
    expect(await as(SERVICE, `select public.best_score($1, 'gridshot', 30000, null) as v`, [dailyOnly])).toEqual([{ v: null }]);
    expect(await as(SERVICE, `select public.best_score($1, 'gridshot', 30000, null) as v`, [ranked])).toEqual([{ v: 10 }]);
    expect(await as(ANON, `select * from public.profile_bests($1)`, [dailyOnly])).toEqual([]);
    expect(await as(ANON, `select * from public.profile_bests($1)`, [ranked])).toHaveLength(1);
    expect(users(await db.sql(`select * from public.season_podiums_at('2027-01-15')`))).toEqual([ranked]);
  });
});
