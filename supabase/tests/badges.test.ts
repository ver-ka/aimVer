// 20261204000020_badges.sql: the stored awards (badges, badge_runs), the pick on profiles, the award
// functions (award_badges on a submit, award_ranks and award_sweep in the cron and the backfill), the
// revokes on a hidden run or a ban, and the launch backfill. The SQL rules are held to the TypeScript
// ones (src/account/badgeRules.ts) on the shared cases and on the fixtures.

import { readFileSync } from 'node:fs';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { BADGE_CASES } from '../../src/account/badgeCases';
import { badgesDue, rankAwards, ruleRunOf, type Award, type RuleRun } from '../../src/account/badgeRules';
import { BADGES, RUN_BOUND, type BadgeId } from '../../src/account/badges';
import { BOARDS } from '../../src/account/boards';
import { FIXTURE_NOW, fixtureState } from '../../src/account/fake/fixtures';
import { counted, ranked, type FakeState } from '../../src/account/fake/state';
import { PERIODS, periodStart } from '../../src/account/periods';
import { openDb, type Db } from './harness';
import { loadState } from './load';

type Who = Parameters<Db['as']>[0];
const user = (uid: string): Who => ({ role: 'authenticated', uid });
const ANON: Who = { role: 'anon' };
const DENIED = /permission denied/;
const MIGRATION = readFileSync(new URL('../migrations/20261204000020_badges.sql', import.meta.url), 'utf8');
const BEFORE = '20261204000019_mint_limits.sql';
const AFTER_BETA = '2027-02-01T00:00:00.000Z';
const BETA = '2026-06-01T00:00:00.000Z';
/** The accounts that get dev: the owner (nexus) and ayk, by the ids the live database gave them. */
const DEV_IDS = ['acd8b178-3489-4580-a67f-cc5afaf1a18a', '1f834170-a0c2-4fcb-9a55-190b85a81993'] as const;

/** (user, badge) → the sorted ids of the runs that hold it. */
type Awards = Map<string, string[]>;
const key = (userId: string, badge: string) => `${userId} ${badge}`;

/** Every stored award, with its runs. */
async function awardsOf(db: Db): Promise<Awards> {
  const rows = await db.sql<{ user_id: string; badge: string; runs: string[] }>(
    `select b.user_id, b.badge, coalesce(array_agg(r.run_id) filter (where r.run_id is not null), '{}') as runs
     from public.badges b left join public.badge_runs r on r.user_id = b.user_id and r.badge = b.badge
     group by b.user_id, b.badge`,
  );
  return new Map(rows.map((r) => [key(r.user_id, r.badge), [...r.runs].sort()]));
}

/** What the TypeScript rules award over `state`: badgesDue for each shown player, and rankAwards over each board's all-time top 10. */
function expectedAwards(state: FakeState): Awards {
  const out = new Map<string, Set<string>>();
  const add = (userId: string, a: Award) => {
    const k = key(userId, a.badge);
    const runs = out.get(k) ?? new Set<string>();
    for (const r of a.runs) runs.add(r.runId);
    out.set(k, runs);
  };
  for (const p of state.profiles) {
    if (p.banned) continue;
    for (const a of badgesDue(p.createdAt, state.runs.filter((r) => r.userId === p.id).map(ruleRunOf))) add(p.id, a);
  }
  const live = counted(state);
  for (const b of BOARDS) for (const r of ranked(live, b, null).slice(0, 10)) for (const a of rankAwards(r.rank, b, r.runId)) add(r.userId, a);
  return new Map([...out].map(([k, runs]) => [k, [...runs].sort()]));
}

const withoutPodium = (a: Awards): Awards => new Map([...a].filter(([k]) => !k.endsWith(' podium')));
const sorted = (a: Awards) => [...a].sort(([x], [y]) => (x < y ? -1 : 1));

/** award_sweep from the first player to the last, `limit` at a time; the ids each call returned. */
async function sweep(db: Db, limit = 1000): Promise<string[]> {
  const out: string[] = [];
  for (let cur: string | null = null; ; ) {
    const [{ v }]: { v: string | null }[] = await db.sql(`select public.award_sweep($1, $2) as v`, [cur, limit]);
    if (v === null) return out;
    out.push(v);
    cur = v;
  }
}

describe('badges', () => {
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

  /** A user with a profile made at `createdAt`; returns its id. */
  const player = async (createdAt = AFTER_BETA, handle = `pl_${++n}`) => {
    const id = await db.addUser();
    await db.sql(`insert into public.profiles (id, handle, created_at) values ($1, $2, $3)`, [id, handle, createdAt]);
    return id;
  };

  /** `runs` of `uid` as the superuser (score 100 unless set). */
  const insertRuns = async (uid: string, runs: readonly (RuleRun & { score?: number })[]) => {
    const rows = runs.map((r) => ({
      user_id: uid,
      id: r.id,
      at: r.at,
      drill: r.drill,
      duration_ms: r.durationMs,
      played_ms: r.playedMs,
      score: r.score ?? 100,
      accuracy: r.accuracy,
      verified: r.verified,
      held: r.held,
      hidden: r.hidden,
    }));
    await db.sql(
      `insert into public.runs (user_id, id, at, drill, duration_ms, played_ms, score, accuracy, cm360, data, verified, held, hidden)
       select x.user_id, x.id, x.at, x.drill, x.duration_ms, x.played_ms, x.score, x.accuracy, 30, '{}', x.verified, x.held, x.hidden
       from jsonb_to_recordset($1::jsonb) as x(user_id uuid, id uuid, at timestamptz, drill text, duration_ms integer,
         played_ms integer, score double precision, accuracy double precision, verified boolean, held boolean, hidden boolean)`,
      [JSON.stringify(rows)],
    );
  };

  /** One verified, counted run; returns its id. */
  const run = async (uid: string, over: Partial<RuleRun & { score: number }> = {}) => {
    const r = {
      id: crypto.randomUUID(),
      at: '2026-12-10T10:00:00.000Z',
      drill: 'gridshot' as const,
      durationMs: 30000,
      playedMs: 30000,
      accuracy: 0.5,
      verified: true,
      held: false,
      hidden: false,
      ...over,
    };
    if (over.durationMs !== undefined && over.playedMs === undefined) r.playedMs = over.durationMs;
    await insertRuns(uid, [r]);
    return r.id;
  };

  const awardBadges = async (uid: string, runId: string | null = null, rank: number | null = null) =>
    (await db.sql<{ v: number }>(`select public.award_badges($1, $2, $3) as v`, [uid, runId, rank]))[0].v;
  const awardRanks = async (now: string) => (await db.sql<{ v: number }>(`select public.award_ranks($1) as v`, [now]))[0].v;

  /** `uid`'s badges in badge_list order. */
  const badgesOf = async (uid: string) =>
    (
      await db.sql<{ badge: string }>(
        `select b.badge from public.badges b join public.badge_list() l on l.id = b.badge where b.user_id = $1 order by l.ord`,
        [uid],
      )
    ).map((r) => r.badge);
  /** The runs that hold `uid`'s `badge`, sorted. */
  const runsOf = async (uid: string, badge: string) =>
    (await db.sql<{ run_id: string }>(`select run_id from public.badge_runs where user_id = $1 and badge = $2`, [uid, badge])).map((r) => r.run_id).sort();

  it('the shared cases', async () => {
    expect(BADGE_CASES.length).toBeGreaterThan(20);
    for (const c of BADGE_CASES) {
      const uid = await player(c.createdAt);
      await insertRuns(uid, c.runs);
      const added = await awardBadges(uid);
      expect([c.name, await badgesOf(uid)]).toEqual([c.name, c.want]);
      expect([c.name, added]).toEqual([c.name, c.want.length]);
      // A second award adds nothing.
      expect([c.name, await awardBadges(uid)]).toEqual([c.name, 0]);
    }
  }, 60_000);

  it('the higher tiers hold their thresholds', async () => {
    /** `n` verified runs at one instant (one day, so no streak), playing `ms` in all. */
    const playing = (count: number, ms: number): RuleRun[] =>
      Array.from({ length: count }, (_, i) => {
        const played = Math.min(600000, Math.max(0, ms - i * 600000));
        return { id: crypto.randomUUID(), at: '2027-03-01T10:00:00.000Z', drill: 'gridshot', durationMs: 600000, playedMs: played, accuracy: 0.5, verified: true, held: false, hidden: false };
      });
    const onDays = (days: number): RuleRun[] =>
      Array.from({ length: days }, (_, i) => ({
        id: crypto.randomUUID(),
        at: new Date(Date.parse('2027-03-01T23:59:00.000Z') + i * 86_400_000).toISOString(),
        drill: 'gridshot',
        durationMs: 15000,
        playedMs: 0,
        accuracy: 0.5,
        verified: true,
        held: false,
        hidden: false,
      }));
    const H = 3_600_000;
    const cases: [string, RuleRun[], BadgeId[]][] = [
      ['10 h less 1 ms', playing(60, 10 * H - 1), ['time-1h']],
      ['10 h', playing(60, 10 * H), ['time-10h', 'time-1h']],
      ['50 h less 1 ms', playing(300, 50 * H - 1), ['time-10h', 'runs-100', 'time-1h']],
      ['50 h', playing(300, 50 * H), ['time-50h', 'time-10h', 'runs-100', 'time-1h']],
      ['100 h less 1 ms', playing(600, 100 * H - 1), ['time-50h', 'time-10h', 'runs-100', 'time-1h']],
      ['100 h', playing(600, 100 * H), ['time-100h', 'time-50h', 'time-10h', 'runs-100', 'time-1h']],
      ['999 runs', playing(999, 0), ['runs-100']],
      ['1000 runs', playing(1000, 0), ['runs-1000', 'runs-100']],
      ['9999 runs', playing(9999, 0), ['runs-1000', 'runs-100']],
      ['10000 runs', playing(10000, 0), ['runs-10000', 'runs-1000', 'runs-100']],
      ['29 days', onDays(29), ['streak-7']],
      ['30 days', onDays(30), ['streak-30', 'streak-7']],
    ];
    for (const [name, runs, want] of cases) {
      // The TypeScript rule agrees, so the case pins both.
      expect([name, badgesDue(AFTER_BETA, runs).map((a) => a.badge)]).toEqual([name, want]);
      const uid = await player();
      await insertRuns(uid, runs);
      await awardBadges(uid);
      expect([name, await badgesOf(uid)]).toEqual([name, want]);
    }
  }, 120_000);

  it('the fixtures: sql and TS award the same', async () => {
    const state = fixtureState(FIXTURE_NOW);
    await loadState(db, state);
    await db.sql(`delete from public.badges`);
    await awardRanks(new Date(FIXTURE_NOW).toISOString());
    await sweep(db);
    const want = expectedAwards(state);
    expect(sorted(await awardsOf(db))).toEqual(sorted(want));
    // Not vacuous.
    const kinds = new Set([...want.keys()].map((k) => k.split(' ')[1]));
    for (const b of ['beta', 'first', 'top10', 'runs-100', 'time-1h', 'all-rounder']) expect(kinds).toContain(b);
    // Nothing for the banned player.
    const banned = state.profiles.find((p) => p.banned)!;
    expect(await badgesOf(banned.id)).toEqual([]);
  }, 60_000);

  it('rank on submit: first and top 10 for a counted run of the player ranked 1..10', async () => {
    const [u, v] = [await player(), await player()];
    const r = await run(u);
    expect(await awardBadges(u, r, 1)).toBe(2);
    expect(await badgesOf(u)).toEqual(['first', 'top10']);
    expect(await runsOf(u, 'first')).toEqual([r]);
    expect(await runsOf(u, 'top10')).toEqual([r]);

    const r10 = await run(v);
    expect(await awardBadges(v, r10, 10)).toBe(1);
    expect(await badgesOf(v)).toEqual(['top10']);

    for (const [name, over, rank] of [
      ['rank 11', {}, 11],
      ['rank 0', {}, 0],
      ['held', { held: true }, 1],
      ['hidden', { hidden: true }, 1],
      ['unverified', { verified: false }, 1],
      ['off the boards', { durationMs: 45000 }, 1],
    ] as const) {
      const w = await player();
      const id = await run(w, over);
      expect([name, await awardBadges(w, id, rank)]).toEqual([name, 0]);
      expect([name, await badgesOf(w)]).toEqual([name, []]);
    }
    // Another player's run.
    const w = await player();
    expect(await awardBadges(w, r, 1)).toBe(0);
    expect(await badgesOf(w)).toEqual([]);
    // A run id that does not exist.
    expect(await awardBadges(w, crypto.randomUUID(), 1)).toBe(0);
    expect(await badgesOf(w)).toEqual([]);
  });

  it('podium for closed seasons only: each board\'s top 3 of the month', async () => {
    const ps = [await player(), await player(), await player(), await player(), await player()];
    // December on gridshot 30 s: ps[0..3] score 400, 300, 200, 100. ps[4] beats them all in January.
    const dec = await Promise.all([400, 300, 200, 100].map((score, i) => run(ps[i], { score, at: `2026-12-1${i}T10:00:00.000Z` })));
    await run(ps[4], { score: 900, at: '2027-01-05T10:00:00.000Z' });
    // December on flicks 15 s: ps[3] alone.
    const flicks = await run(ps[3], { drill: 'flicks', durationMs: 15000, score: 5, at: '2026-12-20T10:00:00.000Z' });

    await awardRanks('2026-12-31T23:59:59.000Z');
    expect(await db.sql(`select * from public.badges where badge = 'podium'`)).toEqual([]);

    await awardRanks('2027-01-01T00:00:00.000Z');
    const podium = await db.sql<{ user_id: string; run_id: string }>(`select user_id, run_id from public.badge_runs where badge = 'podium' order by user_id, run_id`);
    const want = [
      { user_id: ps[0], run_id: dec[0] },
      { user_id: ps[1], run_id: dec[1] },
      { user_id: ps[2], run_id: dec[2] },
      { user_id: ps[3], run_id: flicks },
    ].sort((a, b) => (a.user_id + a.run_id < b.user_id + b.run_id ? -1 : 1));
    expect(podium).toEqual(want);
    expect(await badgesOf(ps[4])).toEqual(['first', 'top10']);
  });

  it('kept forever: a #1 who drops to #2 keeps first and its time', async () => {
    const [a, b] = [await player(), await player()];
    const ra = await run(a, { score: 500 });
    await awardRanks('2026-12-10T12:00:00.000Z');
    const [before] = await db.sql<{ at: Date }>(`select at from public.badges where user_id = $1 and badge = 'first'`, [a]);
    await run(b, { score: 600 });
    await awardRanks('2026-12-10T12:00:00.000Z');
    expect(await db.sql(`select at from public.badges where user_id = $1 and badge = 'first'`, [a])).toEqual([before]);
    expect(await runsOf(a, 'first')).toEqual([ra]);
    expect(await badgesOf(b)).toEqual(['first', 'top10']);
  });

  it('award_ranks and the sweep run again without error and add nothing', async () => {
    const a = await player(BETA);
    await run(a, { score: 500 });
    await run(a, { drill: 'gridshot', durationMs: 60000, accuracy: 1, at: '2026-12-05T10:00:00.000Z' });
    // first and top 10 (both boards), podium (December): three badges.
    expect(await awardRanks('2027-01-01T00:00:00.000Z')).toBe(3);
    await sweep(db);
    const once = await awardsOf(db);
    expect([...once.keys()].map((k) => k.split(' ')[1]).sort()).toEqual(['beta', 'first', 'perfect', 'podium', 'top10']);
    expect(await awardRanks('2027-01-01T00:00:00.000Z')).toBe(0);
    await sweep(db);
    expect(await awardBadges(a)).toBe(0);
    expect(await awardsOf(db)).toEqual(once);
  });

  it('hiding the earning run revokes, only once no earning run is left', async () => {
    const [a, b] = [await player(BETA), await player()];
    const grid = await run(a, { score: 500 });
    const flicks = await run(a, { drill: 'flicks', durationMs: 15000, score: 5 });
    await run(b, { score: 400 });
    // An hour off the boards: time-1h, never ranked.
    await insertRuns(
      a,
      Array.from({ length: 6 }, () => ({ id: crypto.randomUUID(), at: '2026-12-01T10:00:00.000Z', drill: 'gridshot' as const, durationMs: 600000, playedMs: 600000, accuracy: 0.5, verified: true, held: false, hidden: false })),
    );
    await awardRanks('2026-12-10T12:00:00.000Z');
    await awardBadges(a);
    expect(await badgesOf(a)).toEqual(['first', 'top10', 'beta', 'time-1h']);
    expect(await runsOf(a, 'first')).toEqual([grid, flicks].sort());

    const hide = (id: string, hidden = true) => db.sql(`update public.runs set hidden = $3 where user_id = $1 and id = $2`, [a, id, hidden]);
    await hide(grid);
    expect(await badgesOf(a)).toEqual(['first', 'top10', 'beta', 'time-1h']);
    expect(await runsOf(a, 'first')).toEqual([flicks]);
    expect(await runsOf(a, 'top10')).toEqual([flicks]);
    // Hiding an already hidden run again, or a run that holds nothing, changes nothing.
    await hide(grid);
    expect(await runsOf(a, 'first')).toEqual([flicks]);

    await hide(flicks);
    expect(await badgesOf(a)).toEqual(['beta', 'time-1h']);
    expect(await db.sql(`select * from public.badge_runs where user_id = $1`, [a])).toEqual([]);
    // b took gridshot 30 s's #1 meanwhile, and keeps nothing of a's.
    await awardRanks('2026-12-10T12:00:00.000Z');
    expect(await badgesOf(b)).toEqual(['first', 'top10']);

    // Unhidden, a holds gridshot 30 s's #1 again: the next award_ranks gives it back.
    await hide(grid, false);
    expect(await badgesOf(a)).toEqual(['beta', 'time-1h']);
    await awardRanks('2026-12-10T12:00:00.000Z');
    expect(await badgesOf(a)).toEqual(['first', 'top10', 'beta', 'time-1h']);
    expect(await runsOf(a, 'first')).toEqual([grid]);
    // b keeps first: kept forever.
    expect(await badgesOf(b)).toEqual(['first', 'top10']);
  });

  it('a ban revokes the run-bound four and keeps the rest; a banned player gets nothing new', async () => {
    const a = await player(BETA);
    const dec = await run(a, { drill: 'gridshot', durationMs: 60000, accuracy: 1, at: '2026-12-05T10:00:00.000Z' });
    await insertRuns(
      a,
      Array.from({ length: 6 }, () => ({ id: crypto.randomUUID(), at: '2026-12-01T10:00:00.000Z', drill: 'gridshot' as const, durationMs: 600000, playedMs: 600000, accuracy: 0.5, verified: true, held: false, hidden: false })),
    );
    await awardRanks('2027-01-01T00:00:00.000Z');
    await awardBadges(a, dec, 1);
    expect(await badgesOf(a)).toEqual(['first', 'perfect', 'podium', 'top10', 'beta', 'time-1h']);

    await db.sql(`update public.profiles set banned = true where id = $1`, [a]);
    expect(await badgesOf(a)).toEqual(['beta', 'time-1h']);
    expect(await db.sql(`select * from public.badge_runs where user_id = $1`, [a])).toEqual([]);

    // 100 more runs, a perfect one on precision among them: nothing comes of them while banned.
    await insertRuns(
      a,
      Array.from({ length: 100 }, (_, i) => ({ id: crypto.randomUUID(), at: '2026-12-06T10:00:00.000Z', drill: i === 0 ? ('precision' as const) : ('gridshot' as const), durationMs: 60000, playedMs: 60000, accuracy: i === 0 ? 1 : 0.5, verified: true, held: false, hidden: false })),
    );
    expect(await awardBadges(a, dec, 1)).toBe(0);
    expect(await sweep(db)).toEqual([]);
    expect(await awardRanks('2027-01-01T00:00:00.000Z')).toBe(0);
    expect(await badgesOf(a)).toEqual(['beta', 'time-1h']);

    // Unbanned, the sweep and award_ranks give back what still holds.
    await db.sql(`update public.profiles set banned = false where id = $1`, [a]);
    await sweep(db);
    await awardRanks('2027-01-01T00:00:00.000Z');
    expect(await badgesOf(a)).toEqual(['first', 'perfect', 'podium', 'top10', 'beta', 'runs-100', 'time-1h']);
  });

  it('a client can read its own badges and write none', async () => {
    const [u1, u2] = [await player(BETA), await player(BETA)];
    const r1 = await run(u1, { score: 500 });
    await run(u2, { score: 400 });
    await awardRanks('2026-12-10T12:00:00.000Z');
    await sweep(db);
    expect((await awardsOf(db)).size).toBe(5);

    const mine = await db.as(user(u1), (q) => q<{ user_id: string; badge: string }>(`select user_id, badge from public.badges order by badge`));
    expect(mine).toEqual(['beta', 'first', 'top10'].map((badge) => ({ user_id: u1, badge })));
    const myRuns = await db.as(user(u1), (q) => q<{ user_id: string }>(`select user_id from public.badge_runs`));
    expect(myRuns.map((r) => r.user_id)).toEqual([u1, u1]);

    const writes: [string, unknown[]][] = [
      [`insert into public.badges (user_id, badge) values ($1, 'dev')`, [u1]],
      [`update public.badges set at = now() where user_id = $1`, [u1]],
      [`update public.badges set badge = 'dev' where user_id = $1 and badge = 'beta'`, [u1]],
      [`delete from public.badges where user_id = $1`, [u1]],
      [`delete from public.badges where user_id = $1`, [u2]],
      [`insert into public.badge_runs (user_id, badge, run_id, drill, duration_ms) values ($1, 'perfect', $2, 'gridshot', 30000)`, [u1, r1]],
      [`update public.badge_runs set drill = 'flicks' where user_id = $1`, [u1]],
      [`delete from public.badge_runs where user_id = $1`, [u1]],
      [`insert into public.badges (user_id, badge) values ($1, 'dev') on conflict (user_id, badge) do update set at = now()`, [u1]],
      [`truncate public.badges`, []],
      [`truncate public.badge_runs`, []],
    ];
    for (const [text, params] of writes) {
      await expect(db.as(user(u1), (q) => q(text, params)), text).rejects.toThrow(DENIED);
      await expect(db.as(ANON, (q) => q(text, params)), text).rejects.toThrow(DENIED);
    }
    expect((await awardsOf(db)).size).toBe(5);
    for (const t of ['badges', 'badge_runs']) await expect(db.as(ANON, (q) => q(`select * from public.${t}`))).rejects.toThrow(DENIED);

    // The pick: any of the 17 or none; nothing else; not another's.
    const pick = (uid: string, badge: string | null) =>
      db.as(user(u1), (q) => q<{ badge: string | null }>(`update public.profiles set badge = $2 where id = $1 returning badge`, [uid, badge]));
    for (const b of [...BADGES.map((x) => x.id), null]) expect(await pick(u1, b)).toEqual([{ badge: b }]);
    await expect(pick(u1, 'nope')).rejects.toThrow(/profiles_badge_check/);
    await expect(pick(u1, 'Dev')).rejects.toThrow(/profiles_badge_check/);
    expect(await pick(u2, 'dev')).toEqual([]);
    expect(await db.sql(`select badge from public.profiles where id = $1`, [u2])).toEqual([{ badge: null }]);
  });

  it('award_sweep pages by id and skips banned players', async () => {
    const ids = [];
    for (let i = 0; i < 5; i++) ids.push(await player(i % 2 === 0 ? BETA : AFTER_BETA));
    const banned = await player(BETA);
    await db.sql(`update public.profiles set banned = true where id = $1`, [banned]);
    for (const [i, uid] of ids.entries()) await run(uid, { drill: 'gridshot', durationMs: 60000, accuracy: i === 1 ? 1 : 0.5 });
    const order = [...ids].sort();

    expect(await sweep(db, 2)).toEqual([order[1], order[3], order[4]]);
    const paged = await awardsOf(db);
    expect(paged.size).toBe(4);
    expect(await badgesOf(banned)).toEqual([]);

    await db.sql(`delete from public.badges`);
    expect(await sweep(db, 1000)).toEqual([order[4]]);
    expect(await awardsOf(db)).toEqual(paged);
    expect(await db.sql(`select public.award_sweep($1, 10) as v`, [order[4]])).toEqual([{ v: null }]);
  });

  it('award_badges stays cheap for a player with 10000 runs', async () => {
    // Runs an hour apart over 417 days on every board, so every rule reads all of them: the sums,
    // the drills, the perfect runs and the streak's days.
    const uid = await player(BETA);
    const runs: RuleRun[] = Array.from({ length: 10000 }, (_, i) => {
      const b = BOARDS[i % BOARDS.length];
      return {
        id: crypto.randomUUID(),
        at: new Date(Date.parse('2026-01-01T00:00:00.000Z') + i * 3_600_000).toISOString(),
        drill: b.drill,
        durationMs: b.durationMs,
        playedMs: b.durationMs,
        accuracy: i % 1000 === 2 ? 1 : 0.5,
        verified: i % 50 !== 0,
        held: false,
        hidden: i % 77 === 0,
      };
    });
    await insertRuns(uid, runs);
    await db.sql('analyze public.runs');
    await awardBadges(uid);
    const want = [...badgesDue(BETA, runs)];
    expect(await badgesOf(uid)).toEqual(want.map((a) => a.badge));
    expect(want.map((a) => a.badge)).toEqual(expect.arrayContaining(['runs-1000', 'time-50h', 'streak-30', 'perfect', 'all-rounder']));
    let ms = Infinity;
    for (let i = 0; i < 3; i++) {
      const t0 = performance.now();
      await awardBadges(uid);
      ms = Math.min(ms, performance.now() - t0);
    }
    if (process.env.BADGE_TIMINGS) console.log(JSON.stringify({ awardBadgesMs: Math.round(ms) }));
    expect(ms).toBeLessThan(500);
  }, 60_000);

  it('the trigger functions are closed to every API role and pin their search_path', async () => {
    const fns = await db.sql(
      `select p.oid::regprocedure::text as fn, proconfig as config, prosecdef as definer,
              has_function_privilege('anon', p.oid, 'execute') as anon,
              has_function_privilege('authenticated', p.oid, 'execute') as auth
       from pg_proc p where p.oid in ('private.badges_run_hidden()'::regprocedure, 'private.badges_banned()'::regprocedure)
       order by 1`,
    );
    expect(fns).toEqual(
      ['private.badges_banned()', 'private.badges_run_hidden()'].map((fn) => ({ fn, config: ['search_path=""'], definer: true, anon: false, auth: false })),
    );
  });

  it('locks: the revokes take the profile first; an award never waits on a run; the sweep reads shown()', async () => {
    // One connection cannot race two transactions, so the lock order is read from the source.
    const src = async (fn: string) => (await db.sql<{ s: string }>(`select prosrc as s from pg_proc where oid = $1::regprocedure`, [fn]))[0].s.replace(/\s+/g, ' ');
    for (const fn of ['private.badges_run_hidden()', 'private.badges_banned()']) {
      const s = await src(fn);
      const lock = s.indexOf('from public.profiles p where p.id = new.');
      expect([fn, lock >= 0 && s.slice(lock).includes('for update')]).toEqual([fn, true]);
      expect([fn, lock < s.indexOf('delete')]).toEqual([fn, true]);
    }
    const grant = await src('public.badge_grant(uuid,text,uuid,text,integer)');
    expect(grant).toMatch(/r\.hidden for share skip locked/);
    expect(await src('public.award_sweep(uuid,integer)')).toMatch(/where public\.shown\(p\.id\)/);
  });

  it('the migration sets a lock timeout before its first statement and resets it after the last', () => {
    const statements = MIGRATION.split('\n').filter((l) => l.trim() !== '' && !l.startsWith('--'));
    expect(statements[0]).toBe(`set lock_timeout = '5s';`);
    expect(statements[statements.length - 1]).toBe('reset lock_timeout;');
  });

  /** A public read as anon. */
  const anon = <T = Record<string, unknown>>(text: string, params: unknown[] = []) => db.as(ANON, (q) => q<T>(text, params));
  /** `uid`'s profile_page as anon. */
  const pageOf = async (handle: string) => (await anon<{ v: Record<string, unknown> | null }>(`select public.profile_page($1) as v`, [handle]))[0].v;
  /** (user, badge) of each row of a board's first page and of each player's board_rank, as anon. */
  const boardBadges = async (board: { drill: string; durationMs: number }, uids: readonly string[]) => {
    const page = await anon<{ user_id: string; badge: string | null }>(`select user_id, badge from public.board_page($1, $2, null, 100, 0)`, [board.drill, board.durationMs]);
    const rank: { user_id: string; badge: string | null }[] = [];
    for (const uid of uids) rank.push(...(await anon<{ user_id: string; badge: string | null }>(`select user_id, badge from public.board_rank($1, $2, null, $3)`, [board.drill, board.durationMs, uid])));
    return { page: page.map((r) => [r.user_id, r.badge]), rank: rank.map((r) => [r.user_id, r.badge]) };
  };
  const GRID30 = { drill: 'gridshot', durationMs: 30000 };

  it('profile_page lists badges in rarity order with their boards; a banned player\'s page is null as before (guard)', async () => {
    const u = await player(BETA, 'reads_one');
    const g60 = await run(u, { durationMs: 60000, accuracy: 1 });
    const p60 = await run(u, { drill: 'precision', durationMs: 60000 });
    const g30 = await run(u);
    const g30b = await run(u, { at: '2026-12-11T10:00:00.000Z', score: 50 });
    // first and top10 through two boards; top10 twice on gridshot 30 s (one board); perfect and beta are due.
    await awardBadges(u, p60, 1);
    await awardBadges(u, g60, 1);
    await awardBadges(u, g30, 4);
    await awardBadges(u, g30b, 2);
    expect(await runsOf(u, 'top10')).toEqual([g60, p60, g30, g30b].sort());
    await db.sql(`update public.badges set at = '2026-12-10T10:00:00Z', backfill = (badge = 'beta') where user_id = $1`, [u]);
    const at = '2026-12-10T10:00:00+00:00';
    const g = (drill: string, duration_ms: number) => ({ drill, duration_ms });
    expect((await pageOf('READS_ONE'))!.badges).toEqual([
      { id: 'first', at, backfill: false, boards: [g('gridshot', 60000), g('precision', 60000)] },
      { id: 'perfect', at, backfill: false, boards: [g('gridshot', 60000)] },
      { id: 'top10', at, backfill: false, boards: [g('gridshot', 30000), g('gridshot', 60000), g('precision', 60000)] },
      { id: 'beta', at, backfill: true, boards: [] },
    ]);
    // None: an empty list.
    await player(AFTER_BETA, 'reads_none');
    expect((await pageOf('reads_none'))!.badges).toEqual([]);
    // The rest of the page is as before.
    const page = (await pageOf('reads_one'))!;
    expect(Object.keys(page).sort()).toEqual(
      ['badges', 'banner', 'banner_file', 'avatar_url', 'bio', 'country', 'created_at', 'drills', 'finder', 'handle', 'id', 'played_ms', 'runs', 'setup', 'socials'].sort(),
    );
    // Banned: no page at all (guard), and effort badges kept do not show anywhere.
    await db.sql(`update public.profiles set banned = true where id = $1`, [u]);
    expect(await pageOf('reads_one')).toBeNull();
    expect(await badgesOf(u)).toEqual(['beta']);
    expect(await boardBadges(GRID30, [u])).toEqual({ page: [], rank: [] });
  });

  it('board rows carry the pick when earned, else the rarest, else null', async () => {
    const [a, b, c] = [await player(), await player(), await player()];
    await run(a, { score: 300 });
    await run(b, { score: 200 });
    await run(c, { score: 100 });
    const give = (uid: string, badges: string[]) =>
      db.sql(`insert into public.badges (user_id, badge) select $1, unnest($2::text[])`, [uid, badges]);
    await give(a, ['top10', 'beta']);
    await give(b, ['top10', 'beta']);
    // a stores dev through the API (unearned): the rarest shows. b picks beta (earned): beta shows. c has none: null.
    await db.as(user(a), (q) => q(`update public.profiles set badge = 'dev' where id = $1`, [a]));
    await db.as(user(b), (q) => q(`update public.profiles set badge = 'beta' where id = $1`, [b]));
    await db.as(user(c), (q) => q(`update public.profiles set badge = 'dev' where id = $1`, [c]));
    const want = [[a, 'top10'], [b, 'beta'], [c, null]];
    expect(await boardBadges(GRID30, [a, b, c])).toEqual({ page: want, rank: want });
    // Auto (no pick): the rarest.
    await db.sql(`update public.profiles set badge = null where id = $1`, [b]);
    expect((await boardBadges(GRID30, [b])).rank).toEqual([[b, 'top10']]);
    // The rows are still in rank order with the 12 columns first, then badge.
    const [row] = await anon(`select * from public.board_page('gridshot', 30000, null, 1, 1)`);
    expect(Object.keys(row)).toEqual(['rank', 'total', 'user_id', 'handle', 'avatar_url', 'country', 'run_id', 'score', 'accuracy', 'cm360', 'at', 'has_log', 'badge']);
    expect([Number(row.rank), row.user_id]).toEqual([2, b]);
  });

  it('a revoked pick falls back: hiding the run of a picked first shows the next rarest', async () => {
    const u = await player(BETA);
    const g60 = await run(u, { durationMs: 60000 });
    const g30 = await run(u);
    await awardBadges(u, g60, 1);
    await awardBadges(u, g30, 3);
    expect(await badgesOf(u)).toEqual(['first', 'top10', 'beta']);
    await db.as(user(u), (q) => q(`update public.profiles set badge = 'first' where id = $1`, [u]));
    expect(await boardBadges(GRID30, [u])).toEqual({ page: [[u, 'first']], rank: [[u, 'first']] });
    await db.sql(`update public.runs set hidden = true where user_id = $1 and id = $2`, [u, g60]);
    expect(await badgesOf(u)).toEqual(['top10', 'beta']);
    expect(await boardBadges(GRID30, [u])).toEqual({ page: [[u, 'top10']], rank: [[u, 'top10']] });
    expect(((await pageOf((await db.sql<{ handle: string }>(`select handle from public.profiles where id = $1`, [u]))[0].handle))!.badges as { id: string }[]).map((x) => x.id)).toEqual(['top10', 'beta']);
  });

  it('the read functions: badge_shown and badges_of are internal and pin their search_path', async () => {
    const fns = await db.sql(
      `select p.oid::regprocedure::text as fn, proconfig as config,
              has_function_privilege('anon', p.oid, 'execute') as anon,
              has_function_privilege('authenticated', p.oid, 'execute') as auth,
              has_function_privilege('service_role', p.oid, 'execute') as service
       from pg_proc p where p.oid in ('public.badge_shown(uuid,text)'::regprocedure, 'public.badges_of(uuid)'::regprocedure)
       order by 1`,
    );
    expect(fns).toEqual(['badge_shown(uuid,text)', 'badges_of(uuid)'].map((fn) => ({ fn, config: ['search_path=""'], anon: false, auth: false, service: false })));
  });

  it('RUN_BOUND is the run-bound list of badge_runs', async () => {
    const [{ def }] = await db.sql<{ def: string }>(
      `select pg_get_constraintdef(c.oid) as def from pg_constraint c
       where c.conrelid = 'public.badge_runs'::regclass and c.contype = 'c'`,
    );
    expect([...def.matchAll(/'([^']*)'::text/g)].map((m) => m[1]).sort()).toEqual([...RUN_BOUND].sort());
  });
});

describe('the launch backfill', () => {
  it('dev goes to the two fixed accounts that have a profile, never to a handle; never supporter', async () => {
    const [NEXUS, AYK] = DEV_IDS;
    for (const setup of [
      // Both accounts, and a squatter on the handle ayk.
      { users: [NEXUS, AYK], profiles: [[NEXUS, 'nexus'], [AYK, 'ayk_real'], [null, 'ayk'], [null, 'someone']], want: [NEXUS, AYK] },
      // Handles nexus and ayk on other ids; AYK a user without a profile.
      { users: [AYK], profiles: [[null, 'nexus'], [null, 'ayk']], want: [] },
    ] as const) {
      const db = await openDb({ through: BEFORE });
      try {
        for (const id of setup.users) await db.sql(`insert into auth.users (id) values ($1)`, [id]);
        for (const [id, handle] of setup.profiles) {
          const uid = id ?? (await db.addUser());
          await db.sql(`insert into public.profiles (id, handle) values ($1, $2)`, [uid, handle]);
        }
        await db.exec(MIGRATION);
        const dev = await db.sql<{ user_id: string; backfill: boolean }>(`select user_id, backfill from public.badges where badge = 'dev' order by user_id`);
        expect(dev).toEqual([...setup.want].sort().map((user_id) => ({ user_id, backfill: true })));
        expect(await db.sql(`select * from public.badges where badge = 'supporter'`)).toEqual([]);
      } finally {
        await db.close();
      }
    }
  }, 60_000);

  it('the backfill awards existing data, marked as backfilled', async () => {
    const db = await openDb({ through: BEFORE });
    try {
      const state = fixtureState(FIXTURE_NOW);
      await loadState(db, state);
      // A fixture player takes the handle ayk: a handle earns no dev.
      const squatter = state.profiles.find((p) => !p.banned && p.handle !== 'demo')!;
      await db.sql(`update public.profiles set handle = 'ayk' where id = $1`, [squatter.id]);
      await db.exec(MIGRATION);
      expect(await db.sql(`select * from public.badges where badge = 'dev'`)).toEqual([]);
      // Podiums depend on the day the migration runs (December's from 2027): left out here, and
      // held to the TS rules in the test above at FIXTURE_NOW.
      const got = withoutPodium(await awardsOf(db));
      expect(sorted(got)).toEqual(sorted(withoutPodium(expectedAwards(state))));
      expect(got.size).toBeGreaterThan(150);
      expect(await db.sql(`select backfill, count(*)::int as n from public.badges group by backfill`)).toEqual([
        { backfill: true, n: (await db.sql<{ n: number }>(`select count(*)::int as n from public.badges`))[0].n },
      ]);
      // Awards after it are not.
      const a = state.profiles.find((p) => !p.banned)!;
      await db.sql(`delete from public.badges where user_id = $1 and badge = 'beta'`, [a.id]);
      await db.sql(`select public.award_badges($1, null, null)`, [a.id]);
      expect(await db.sql(`select backfill from public.badges where user_id = $1 and badge = 'beta'`, [a.id])).toEqual([{ backfill: false }]);
    } finally {
      await db.close();
    }
  }, 120_000);

  it('the backfill over 20000 players stays within a migration\'s time', async () => {
    const db = await openDb({ through: BEFORE });
    try {
      await db.sql('begin');
      await db.sql('set local session_replication_role = replica');
      await db.sql(`insert into auth.users (id) select gen_random_uuid() from generate_series(1, 20000)`);
      await db.sql(`insert into public.profiles (id, handle, created_at) select id, 'pl_' || row_number() over (), '2026-12-01' from auth.users`);
      // 10 runs each over the 13 boards from 2026-12, so December's podiums are in play too.
      await db.sql(
        `insert into public.runs (user_id, id, at, drill, duration_ms, played_ms, score, accuracy, cm360, data, verified)
         select u.id, gen_random_uuid(), timestamptz '2026-12-01 00:00:00+00' + make_interval(secs => random() * 60 * 86400),
           b.drill, b.duration_ms, b.duration_ms, random() * 1000, 0.9, 30, '{}', true
         from (select id, row_number() over () as n from auth.users) u
         cross join generate_series(1, 10) k
         join public.boards() b on b.ord = 1 + ((u.n * 7 + k * 5) % 13)`,
      );
      await db.sql('commit');
      await db.sql('analyze');
      const t0 = performance.now();
      await db.exec(MIGRATION);
      const ms = performance.now() - t0;
      const [{ n }] = await db.sql<{ n: number }>(`select count(*)::int as n from public.badges where badge = 'beta'`);
      expect(n).toBe(20000);
      if (process.env.BADGE_TIMINGS) console.log(JSON.stringify({ backfillMs: Math.round(ms) }));
      expect(ms).toBeLessThan(60_000);
    } finally {
      await db.close();
    }
  }, 300_000);
});

describe('the reads across the migration', () => {
  it('the old columns are unchanged: board_page and board_rank answer as before plus badge; profile_page only gains badges', async () => {
    const db = await openDb({ through: BEFORE });
    try {
      const state = fixtureState(FIXTURE_NOW);
      await loadState(db, state);
      const anon = (text: string, params: unknown[]) => db.as(ANON, (q) => q<Record<string, unknown>>(text, params));
      const sinces = [null, ...PERIODS.map((p) => periodStart(p, new Date(FIXTURE_NOW)))];
      const read = async () => {
        const boards: Record<string, unknown>[][] = [];
        for (const b of BOARDS) {
          for (const since of sinces) {
            boards.push(await anon(`select * from public.board_page($1, $2, $3, 100, 0)`, [b.drill, b.durationMs, since]));
            boards.push(await anon(`select * from public.board_page($1, $2, $3, 5, 3)`, [b.drill, b.durationMs, since]));
          }
          for (const p of state.profiles) boards.push(await anon(`select * from public.board_rank($1, $2, null, $3)`, [b.drill, b.durationMs, p.id]));
        }
        const pages: (Record<string, unknown> | null)[] = [];
        for (const p of state.profiles) pages.push((await anon(`select public.profile_page($1) as v`, [p.handle]))[0].v as Record<string, unknown> | null);
        return { boards, pages };
      };
      const signature = `select p.oid::regprocedure::text as fn, pg_get_function_result(p.oid) as result,
          has_function_privilege('anon', p.oid, 'execute') as anon, has_function_privilege('authenticated', p.oid, 'execute') as auth,
          has_function_privilege('service_role', p.oid, 'execute') as service
        from pg_proc p where p.proname in ('board_page', 'board_rank', 'profile_page') and p.pronamespace = 'public'::regnamespace order by 1`;
      const before = await read();
      const beforeSignature = await db.sql<{ result: string }>(signature);

      await db.exec(MIGRATION);
      const after = await read();
      const afterSignature = await db.sql<{ result: string }>(signature);
      // Same arguments and grants; the results gain a trailing badge.
      expect(afterSignature).toEqual(
        beforeSignature.map((s) => (s.result.startsWith('TABLE(') ? { ...s, result: s.result.replace(/\)$/, ', badge text)') } : s)),
      );
      expect(beforeSignature.map((s) => s.result.startsWith('TABLE('))).toEqual([true, true, false]);

      // The first 12 columns, their values and their order, as before; then badge.
      const without = (v: Record<string, unknown>, key: string) => Object.fromEntries(Object.entries(v).filter(([k]) => k !== key));
      const strip = (rows: Record<string, unknown>[]) => rows.map((r) => without(r, 'badge'));
      expect(after.boards.map(strip)).toEqual(before.boards);
      for (const rows of after.boards) for (const r of rows) expect(Object.keys(r).at(-1)).toBe('badge');
      for (const [i, rows] of before.boards.entries()) for (const [j, r] of rows.entries()) expect(Object.keys(after.boards[i][j]).slice(0, 12)).toEqual(Object.keys(r));
      // profile_page gains badges and nothing else.
      expect(after.pages.map((v) => (v === null ? null : without(v, 'badges')))).toEqual(before.pages);

      // Not vacuous: thousands of rows, and badges on them and on the pages; the banned player's page is null.
      expect(before.boards.flat().length).toBeGreaterThan(1000);
      expect(after.boards.flat().filter((r) => r.badge !== null).length).toBeGreaterThan(100);
      expect(after.pages.filter((v) => v !== null && (v as { badges: unknown[] }).badges.length > 0).length).toBeGreaterThan(10);
      expect(after.pages[state.profiles.findIndex((p) => p.banned)]).toBeNull();
    } finally {
      await db.close();
    }
  }, 300_000);
});
