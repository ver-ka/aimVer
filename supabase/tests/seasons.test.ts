// 20261204000014_seasons.sql: the board rule over a window (board_window) with board_ranked over it,
// and the podiums of the finished seasons (season_podiums_at, and season_podiums at now()).

import { readFileSync } from 'node:fs';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { BOARDS, type Board } from '../../src/account/boards';
import { FIXTURE_NOW, fixtureState } from '../../src/account/fake/fixtures';
import { seasonStandings, type SeasonStanding } from '../../src/account/fake/state';
import { PERIODS, periodStart } from '../../src/account/periods';
import { openDb, type Db } from './harness';
import { loadState } from './load';

type Row = Record<string, unknown>;
const ANON = { role: 'anon' } as const;
const GRID30: Board = { drill: 'gridshot', durationMs: 30000 };
const GRID60: Board = { drill: 'gridshot', durationMs: 60000 };

/** A season_podiums row with its month as `yyyy-mm` (a `date` reads back as UTC midnight: no zone is involved). */
const podiumOf = (r: Row): Row & { month: string } => ({ ...r, month: (r.month as Date).toISOString().slice(0, 7) });

describe('board_ranked across 000014', () => {
  it('board_ranked answers as it did before 000014, on the fixtures', async () => {
    const db = await openDb({ through: '20261204000013_avatars.sql' });
    try {
      await loadState(db, fixtureState(FIXTURE_NOW));
      const sinces = [null, '2000-01-01T00:00:00.000Z', ...PERIODS.map((p) => periodStart(p, new Date(FIXTURE_NOW)))];
      const read = async () => {
        const out: Row[][] = [];
        for (const b of BOARDS) for (const since of sinces) out.push(await db.sql(`select * from public.board_ranked($1, $2, $3)`, [b.drill, b.durationMs, since]));
        return out;
      };
      const signature = `select p.oid::regprocedure::text as fn, pg_get_function_result(p.oid) as result
        from pg_proc p where p.proname = 'board_ranked' and p.pronamespace = 'public'::regnamespace`;
      const before = await read();
      const beforeSignature = await db.sql(signature);
      expect(await db.sql(`select to_regprocedure('public.board_window(text, integer, timestamptz, timestamptz)') as fn`)).toEqual([{ fn: null }]);

      await db.exec(readFileSync(new URL('../migrations/20261204000014_seasons.sql', import.meta.url), 'utf8'));
      expect(await db.sql(`select to_regprocedure('public.board_window(text, integer, timestamptz, timestamptz)') is not null as made`)).toEqual([{ made: true }]);
      expect(await db.sql(signature)).toEqual(beforeSignature);
      expect(await read()).toEqual(before);
      // Not vacuous: one board per read, every period of gridshot 30 s holds players.
      expect(beforeSignature).toHaveLength(1);
      const grid30 = before.slice(sinces.length, 2 * sinces.length);
      for (const rows of grid30) expect(rows.length).toBeGreaterThan(0);
      expect(before.flat().length).toBeGreaterThan(1000);
    } finally {
      await db.close();
    }
  }, 60_000);
});

describe('seasons', () => {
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

  /** A player with a profile (banned when asked); their id. */
  const player = async (handle: string, banned = false) => {
    const id = await db.addUser();
    await db.sql(`insert into public.profiles (id, handle, banned) values ($1, $2, $3)`, [id, handle, banned]);
    return id;
  };
  /** A run of `uid` on `board` (gridshot 30 s unless named), verified, not held and not hidden unless `o` says; its id. */
  const run = async (
    uid: string,
    score: number,
    at: string,
    o: { board?: Board; id?: string; verified?: boolean; held?: boolean; hidden?: boolean } = {},
  ) => {
    const id = o.id ?? crypto.randomUUID();
    const { drill, durationMs } = o.board ?? GRID30;
    await db.sql(
      `insert into public.runs (user_id, id, at, drill, duration_ms, played_ms, score, accuracy, cm360, data, verified, held, hidden)
       values ($1, $2, $3, $4, $5, $5, $6, 1, 30, '{}', $7, $8, $9)`,
      [uid, id, at, drill, durationMs, score, o.verified ?? true, o.held ?? false, o.hidden ?? false],
    );
    return id;
  };
  /** The podiums of the seasons finished at `now`, as the superuser: [month, drill, length, rank, handle, score]. */
  const podiums = async (now: string) =>
    (await db.sql(`select * from public.season_podiums_at($1)`, [now])).map(podiumOf).map((r) => [r.month, r.drill, r.duration_ms, r.rank, r.handle, r.score]);

  it('counting: verified, not held, not hidden, a shown player, each player\'s best inside the month', async () => {
    const [a, b, c, d] = [await player('sa_a'), await player('sa_b'), await player('sa_c'), await player('sa_d')];
    const banned = await player('sa_banned', true);
    await run(a, 500, '2026-12-10T00:00:00Z');
    await run(a, 900, '2026-12-14T00:00:00Z', { verified: false });
    await run(b, 400, '2026-12-11T00:00:00Z');
    await run(b, 950, '2026-12-12T00:00:00Z', { held: true });
    await run(c, 300, '2026-12-13T00:00:00Z');
    await run(c, 990, '2026-12-13T01:00:00Z', { hidden: true });
    const dDecember = await run(d, 450, '2026-12-20T00:00:00Z');
    await run(d, 2000, '2027-01-05T00:00:00Z');
    await run(banned, 999, '2026-12-15T00:00:00Z');

    expect(await podiums('2027-01-15')).toEqual([
      ['2026-12', 'gridshot', 30000, 1, 'sa_a', 500],
      ['2026-12', 'gridshot', 30000, 2, 'sa_d', 450],
      ['2026-12', 'gridshot', 30000, 3, 'sa_b', 400],
    ]);
    // The whole December board: c fourth, d by their December run.
    const december = await db.sql<{ rank: number; handle: string; run_id: string; total: number }>(
      `select rank::int, handle, run_id, total::int from public.board_window('gridshot', 30000, '2026-12-01T00:00:00Z', '2027-01-01T00:00:00Z')`,
    );
    expect(december.map((r) => [r.rank, r.handle, r.total])).toEqual([
      [1, 'sa_a', 4],
      [2, 'sa_d', 4],
      [3, 'sa_b', 4],
      [4, 'sa_c', 4],
    ]);
    expect(december[1].run_id).toBe(dDecember);
  });

  it('month bounds', async () => {
    // The months turn at midnight in New York: 05:00Z in winter.
    await run(await player('first_instant'), 10, '2026-12-01T05:00:00Z');
    await run(await player('last_instant'), 20, '2027-01-01T04:59:59.999Z');
    await run(await player('january'), 30, '2027-01-01T05:00:00Z');
    await run(await player('november'), 40, '2026-12-01T04:59:59.999Z');
    expect(await podiums('2027-02-02')).toEqual([
      ['2027-01', 'gridshot', 30000, 1, 'january', 30],
      ['2026-12', 'gridshot', 30000, 1, 'last_instant', 20],
      ['2026-12', 'gridshot', 30000, 2, 'first_instant', 10],
    ]);
  });

  it('ties as the boards break them', async () => {
    // Equal scores: the earlier run first; equal score and time: the lower run id first.
    await run(await player('tie_late_b'), 100, '2026-12-10T00:00:00Z', { id: '00000000-0000-4000-8000-00000000000b' });
    await run(await player('tie_early'), 100, '2026-12-05T00:00:00Z', { id: '00000000-0000-4000-8000-00000000000c' });
    await run(await player('tie_late_a'), 100, '2026-12-10T00:00:00Z', { id: '00000000-0000-4000-8000-00000000000a' });
    expect(await podiums('2027-01-02')).toEqual([
      ['2026-12', 'gridshot', 30000, 1, 'tie_early', 100],
      ['2026-12', 'gridshot', 30000, 2, 'tie_late_a', 100],
      ['2026-12', 'gridshot', 30000, 3, 'tie_late_b', 100],
    ]);
  });

  it('a player banned after the month leaves its podium', async () => {
    const top = await player('ban_top');
    const second = await player('ban_second');
    await run(top, 500, '2026-12-03T00:00:00Z');
    const best = await run(second, 400, '2026-12-04T00:00:00Z');
    await run(second, 300, '2026-12-05T00:00:00Z');
    await run(await player('ban_third'), 350, '2026-12-06T00:00:00Z');
    expect(await podiums('2027-01-15')).toEqual([
      ['2026-12', 'gridshot', 30000, 1, 'ban_top', 500],
      ['2026-12', 'gridshot', 30000, 2, 'ban_second', 400],
      ['2026-12', 'gridshot', 30000, 3, 'ban_third', 350],
    ]);
    await db.sql(`update public.profiles set banned = true where id = $1`, [top]);
    expect(await podiums('2027-01-15')).toEqual([
      ['2026-12', 'gridshot', 30000, 1, 'ban_second', 400],
      ['2026-12', 'gridshot', 30000, 2, 'ban_third', 350],
    ]);
    await db.sql(`update public.runs set hidden = true where id = $1`, [best]);
    expect(await podiums('2027-01-15')).toEqual([
      ['2026-12', 'gridshot', 30000, 1, 'ban_third', 350],
      ['2026-12', 'gridshot', 30000, 2, 'ban_second', 300],
    ]);
  });

  it('the current month is absent', async () => {
    await run(await player('in_december'), 500, '2026-12-10T00:00:00Z');
    await run(await player('in_january'), 600, '2027-01-10T00:00:00Z');
    // A run last month by the wall clock, so season_podiums() has a finished season to show once one has ended.
    await run(await player('last_month'), 700, new Date(Date.now() - 35 * 86_400_000).toISOString(), { board: GRID60 });
    const december = [['2026-12', 'gridshot', 30000, 1, 'in_december', 500]];
    expect(await podiums('2027-01-01T04:59:00Z')).toEqual([]);
    expect(await podiums('2027-01-01T05:00:00Z')).toEqual(december);
    expect(await podiums('2027-01-15')).toEqual(december);
    expect(await podiums('2027-02-02')).toEqual([['2027-01', 'gridshot', 30000, 1, 'in_january', 600], ...december]);

    const asAnon = await db.as(ANON, (q) => q(`select * from public.season_podiums()`));
    expect(asAnon).toEqual(await db.sql(`select * from public.season_podiums_at(now())`));
  });

  it('eastern seasons: a run at 03:00Z on 1 Dec is November there; December ends at 05:00Z on 1 Jan; sql and the fake agree', async () => {
    // Fixture players, with only these runs: a (outside December), b and c (inside), d (January).
    const base = fixtureState(Date.parse('2027-03-02T12:00:00.000Z'));
    const ids = base.profiles.filter((p) => !p.banned).map((p) => p.id);
    const template = base.runs.find((r) => r.verified && !r.held && !r.hidden && r.summary.drill === GRID30.drill && r.summary.durationMs === GRID30.durationMs)!;
    let n = 0;
    const runAt = (userId: string, score: number, at: string) => ({
      ...template,
      userId,
      summary: { ...template.summary, id: `00000000-0000-4000-8000-${String(++n).padStart(12, '0')}`, at, score },
    });
    const state = {
      ...base,
      runs: [
        runAt(ids[0], 900, '2026-12-01T03:00:00.000Z'),
        runAt(ids[1], 500, '2026-12-01T05:00:00.000Z'),
        runAt(ids[2], 400, '2027-01-01T04:59:59.000Z'),
        runAt(ids[3], 300, '2027-01-01T05:00:00.000Z'),
      ],
    };
    await loadState(db, state);
    for (const now of ['2027-01-01T04:59:00.000Z', '2027-01-01T05:00:00.000Z', '2027-02-01T05:00:00.000Z']) {
      const rows = (await db.sql(`select * from public.season_podiums_at($1)`, [now])).map(podiumOf);
      const got = rows.map((r) => [r.month, r.rank, r.user_id, r.score]);
      const want = seasonStandings(state, Date.parse(now)).map((s) => [s.month, s.rank, s.userId, s.score]);
      expect(got).toEqual(want);
    }
    const december = [['2026-12', 1, ids[1], 500], ['2026-12', 2, ids[2], 400]];
    const at = async (now: string) =>
      (await db.sql(`select * from public.season_podiums_at($1)`, [now])).map(podiumOf).map((r) => [r.month, r.rank, r.user_id, r.score]);
    expect(await at('2027-01-01T04:59:00.000Z')).toEqual([]);
    expect(await at('2027-01-01T05:00:00.000Z')).toEqual(december);
    expect(seasonStandings(state, Date.parse('2027-01-01T04:59:00.000Z'))).toEqual([]);
    expect(seasonStandings(state, Date.parse('2027-01-01T05:00:00.000Z')).map((s) => [s.month, s.rank, s.userId, s.score])).toEqual(december);
    // January (a DST-free month, 31 days) ends on 1 Feb at 05:00Z, February 2027 on 1 Mar at 05:00Z.
    expect(await at('2027-02-01T04:59:00.000Z')).toEqual(december);
    expect((await at('2027-02-01T05:00:00.000Z'))[0]).toEqual(['2027-01', 1, ids[3], 300]);
  }, 60_000);

  it('sql and the fake agree', async () => {
    // The fixture's year ends on 2027-02-28: its runs fill December to February, its held, hidden and
    // banned tops lie in February, and the seasons finished on 2027-03-02 are those three.
    const state = fixtureState(Date.parse('2027-02-28T12:00:00.000Z'));
    await loadState(db, state);
    const now = '2027-03-02T00:00:00.000Z';
    const rows = (await db.sql(`select * from public.season_podiums_at($1)`, [now])).map(podiumOf);
    const got: SeasonStanding[] = rows.map((r) => ({
      month: r.month,
      board: { drill: r.drill as Board['drill'], durationMs: r.duration_ms as number },
      rank: r.rank as SeasonStanding['rank'],
      userId: r.user_id as string,
      score: r.score as number,
    }));
    const want = seasonStandings(state, Date.parse(now));
    expect(got).toEqual(want);
    for (const r of rows) {
      const p = state.profiles.find((x) => x.id === r.user_id)!;
      expect([r.handle, r.avatar_url]).toEqual([p.handle, p.avatarUrl]);
    }
    // Not vacuous: three seasons, full podiums, and boards of each drill.
    expect([...new Set(want.map((s) => s.month))]).toEqual(['2027-02', '2027-01', '2026-12']);
    expect(want.filter((s) => s.rank === 3).length).toBeGreaterThanOrEqual(3 * 4);
    expect(new Set(want.map((s) => s.board.drill)).size).toBeGreaterThanOrEqual(4);
  }, 60_000);
});

describe('privileges across 000026', () => {
  it('create or replace keeps the grants of the four functions', async () => {
    const db = await openDb({ through: '20261204000025_arcade.sql' });
    try {
      const fns = ['public.profile_activity(uuid, date)', 'public.season_podiums_at(timestamptz)', 'public.award_ranks(timestamptz)', 'public.badges_due(uuid)'];
      const read = async () => {
        const out: Record<string, unknown> = {};
        for (const fn of fns) {
          const [{ acl }] = await db.sql<{ acl: string | null }>(`select proacl::text as acl from pg_proc where oid = $1::regprocedure`, [fn]);
          const can: Record<string, boolean> = {};
          for (const role of ['anon', 'authenticated', 'service_role']) {
            const [{ ok }] = await db.sql<{ ok: boolean }>(`select has_function_privilege($1, $2::regprocedure, 'execute') as ok`, [role, fn]);
            can[role] = ok;
          }
          out[fn] = { acl, can };
        }
        return out;
      };
      const before = await read();
      // What 000002, 000014 and 000020 granted: the heatmap to the API roles, the internal ones to nobody and to the service role.
      expect(before['public.profile_activity(uuid, date)']).toMatchObject({ can: { anon: true, authenticated: true, service_role: true } });
      expect(before['public.season_podiums_at(timestamptz)']).toMatchObject({ can: { anon: false, authenticated: false, service_role: false } });
      expect(before['public.award_ranks(timestamptz)']).toMatchObject({ can: { anon: false, authenticated: false, service_role: true } });
      expect(before['public.badges_due(uuid)']).toMatchObject({ can: { anon: false, authenticated: false, service_role: false } });
      await db.exec(readFileSync(new URL('../migrations/20261204000026_eastern.sql', import.meta.url), 'utf8'));
      expect(await read()).toEqual(before);
    } finally {
      await db.close();
    }
  }, 60_000);
});
