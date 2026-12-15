import { describe, expect, it } from 'vitest';
import { RULES_VERSION } from '../../sim';
import type { RunSummary } from '../../store';
import type { Res } from '../backend';
import { BOARDS, PAGE_SIZE, type Board } from '../boards';
import { FAKE_STATE_KEY } from '../client';
import { COUNTRY_CODES } from '../countries';
import { gunzipCapped } from '../gzip';
import { periodStart } from '../periods';
import { easternDay } from '../../time/eastern';
import { repairSocials } from '../socials';
import { FakeBackend } from './backend';
import { FIXTURE_NOW, fixtureState } from './fixtures';
import { liveBadges } from './badges';
import { counted, ranked, seasonStandings, type FakeRun, type FakeState } from './state';

type Store = Pick<Storage, 'getItem' | 'setItem'>;

function storeOf(state: FakeState): Store {
  const map = new Map([[FAKE_STATE_KEY, JSON.stringify(state)]]);
  return { getItem: (k) => map.get(k) ?? null, setItem: (k, v) => void map.set(k, v) };
}

function fake(over: Partial<FakeState> = {}): FakeBackend {
  return new FakeBackend(storeOf({ ...fixtureState(FIXTURE_NOW), ...over }));
}

function data<T>(r: Res<T, string>): T {
  if (!r.ok) throw new Error(`expected ok, got ${r.error}`);
  return r.data;
}

const GRID30: Board = { drill: 'gridshot', durationMs: 30000 };
const GRID60: Board = { drill: 'gridshot', durationMs: 60000 };
const CLUSTERS = BOARDS[BOARDS.length - 1];
const now = new Date(FIXTURE_NOW);
const WEEK = periodStart('week', now);
const TODAY = periodStart('today', now);

const state = fixtureState(FIXTURE_NOW);
const byHandle = (s: FakeState, h: string) => s.profiles.find((p) => p.handle === h)!;
const demo = byHandle(state, 'demo');
const heldRun = state.runs.find((r) => r.held)!;
const hiddenRun = state.runs.find((r) => r.hidden)!;
const banned = state.profiles.find((p) => p.banned)!;
const bannedTop = state.runs
  .filter((r) => r.userId === banned.id && r.summary.drill === 'gridshot' && r.summary.durationMs === 30000)
  .sort((a, b) => b.summary.score - a.summary.score)[0];

function unverifiedRun(userId: string, over: Partial<RunSummary> = {}): FakeRun {
  return {
    userId,
    summary: {
      id: '0f0f0f0f-0f0f-4f0f-8f0f-0f0f0f0f0f0f',
      at: new Date(FIXTURE_NOW - 1000).toISOString(),
      drill: 'gridshot',
      durationMs: 30000,
      seed: 1,
      score: 99_999,
      hits: 1000,
      shots: 1000,
      accuracy: 1,
      mouseId: 'mouse-1',
      mouseName: 'mouse',
      dpi: 800,
      cm360: 30,
      gameId: null,
      raw: true,
      rules: RULES_VERSION,
      ...over,
    },
    verified: false,
    held: false,
    hidden: false,
    logPath: null,
    updatedAt: new Date(FIXTURE_NOW - 1000).toISOString(),
  };
}

describe('fixture world', () => {
  it('is deterministic; only the dates follow now', () => {
    expect(fixtureState(FIXTURE_NOW)).toEqual(state);
    const later = fixtureState(FIXTURE_NOW + 3 * 86_400_000 + 12_345);
    expect(later.profiles.map((p) => [p.id, p.handle, p.country])).toEqual(state.profiles.map((p) => [p.id, p.handle, p.country]));
    const strip = (r: FakeRun) => ({ ...r, summary: { ...r.summary, at: '' }, updatedAt: '' });
    // The board runs; the daily runs (unverified, labelled with their day) follow the days, so their drill and numbers move too (fake/daily.test.ts).
    const boardRuns = (s: FakeState) => s.runs.filter((r) => r.summary.daily === undefined);
    expect(boardRuns(later).map(strip)).toEqual(boardRuns(state).map(strip));
    expect(state.runs.filter((r) => r.summary.daily !== undefined).every((r) => !r.verified)).toBe(true);
    const dailyIds = (s: FakeState) => s.runs.filter((r) => r.summary.daily !== undefined).map((r) => [r.userId, r.summary.id, r.summary.seed]);
    expect(dailyIds(later)).toEqual(dailyIds(state));
  });

  it('has 120 players, UUID ids, handles and countries, no avatars, about 1600 runs and no session', () => {
    const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
    expect(state.profiles).toHaveLength(120);
    expect(new Set(state.profiles.map((p) => p.handle)).size).toBe(120);
    for (const p of state.profiles) {
      expect(p.id).toMatch(uuid);
      expect(p.handle).toMatch(/^[a-z0-9_]{3,16}$/);
      expect(COUNTRY_CODES).toContain(p.country);
      expect(p.avatarUrl).toBeNull();
    }
    expect(state.users.map((u) => u.id)).toEqual(state.profiles.map((p) => p.id));
    expect(state.session).toBeNull();
    for (const r of state.runs) {
      expect(r.summary.id).toMatch(uuid);
      expect(new Date(r.summary.at).toISOString()).toBe(r.summary.at);
      expect(Date.parse(r.summary.at)).toBeLessThanOrEqual(FIXTURE_NOW);
      expect(Date.parse(r.summary.at)).toBeGreaterThanOrEqual(FIXTURE_NOW - 52 * 7 * 86_400_000);
    }
    expect(new Set(state.runs.map((r) => r.summary.id)).size).toBe(state.runs.length);
    expect(state.runs.length).toBeGreaterThan(1300);
    expect(state.runs.length).toBeLessThan(1700);
    expect(new TextEncoder().encode(JSON.stringify(state)).length).toBeLessThan(1_000_000);
  });

  it('demo has every social, a bio, setup, finder, country us and runs on all 13 boards', () => {
    expect(Object.keys(demo.socials).sort()).toEqual(['discord', 'kovaaks', 'tiktok', 'twitch', 'website', 'x', 'youtube']);
    expect(repairSocials(demo.socials)).toEqual(demo.socials);
    expect(demo.country).toBe('us');
    expect(demo.bio).not.toBe('');
    expect(demo.setup).not.toBeNull();
    expect(demo.finder).not.toBeNull();
    for (const b of BOARDS) {
      expect(state.runs.some((r) => r.userId === demo.id && r.summary.drill === b.drill && r.summary.durationMs === b.durationMs)).toBe(true);
    }
    const empty = byHandle(state, 'empty');
    expect(state.runs.some((r) => r.userId === empty.id)).toBe(false);
    const quiet = byHandle(state, 'quiet');
    expect([quiet.showSetup, quiet.showFinder, quiet.setup !== null, quiet.finder !== null]).toEqual([false, false, true, true]);
  });

  // Pre-flight S8: what later tests rely on.
  it('some runs carry a stored log, and page 1 of gridshot 30 s has rows with and without one', async () => {
    const logged = state.runs.filter((r) => r.logPath !== null);
    expect(logged.length).toBeGreaterThan(0);
    for (const r of logged) {
      expect(r.logPath).toBe(`${r.userId}/${r.summary.id}.avl.gz`);
      expect(state.logs[r.logPath!]).toBeTypeOf('string');
    }
    const b = fake();
    const bytes = data(await b.log(logged[0].logPath!));
    expect(bytes).toBeInstanceOf(Uint8Array);
    expect(await gunzipCapped(bytes!, 1024)).toEqual(new Uint8Array(0));
    expect(data(await b.log('nobody/nothing.avl.gz'))).toBeNull();
    const { rows } = data(await b.board(GRID30, null, 1));
    expect(rows.some((r) => r.hasLog)).toBe(true);
    expect(rows.some((r) => !r.hasLog)).toBe(true);
  });

  it('counts at least 106 players on gridshot 30 s all time, so rank 105 exists', async () => {
    const { total } = data(await fake().board(GRID30, null, 1));
    expect(total).toBeGreaterThanOrEqual(106);
  });

  it('clusters has no run today, at any now; gridshot 30 s has some today', () => {
    for (const t of [FIXTURE_NOW, Date.parse('2026-12-07T00:00:01.000Z'), Date.parse('2027-03-03T23:59:59.999Z')]) {
      const s = fixtureState(t);
      const today = Date.parse(periodStart('today', new Date(t))!);
      const on = (b: Board) => s.runs.filter((r) => r.summary.drill === b.drill && r.summary.durationMs === b.durationMs && Date.parse(r.summary.at) >= today);
      expect(on(CLUSTERS)).toEqual([]);
      expect(on(GRID30).length).toBeGreaterThan(0);
    }
  });

  it('every fixture player may change their handle, demo among them', () => {
    expect(demo.handleChangedAt).toBeNull();
    for (const p of state.profiles) expect(p.handleChangedAt).toBeNull();
  });

  it('demo ranks inside the top 3 on gridshot 30 s and past the top 10 on gridshot 60 s', async () => {
    const b = fake();
    const r30 = data(await b.boardRank(GRID30, null, demo.id))!.row.rank;
    const r60 = data(await b.boardRank(GRID60, null, demo.id))!.row.rank;
    expect(r30).toBeLessThanOrEqual(3);
    expect(r60).toBeGreaterThan(10);
  });
});

describe('fake boards', () => {
  it('gridshot 30 s all time: 100 rows ranked 1..100, then the rest; the held, hidden and banned tops are absent', async () => {
    const b = fake();
    const p1 = data(await b.board(GRID30, null, 1));
    const p2 = data(await b.board(GRID30, null, 2));
    expect(p1.rows.map((r) => r.rank)).toEqual(Array.from({ length: PAGE_SIZE }, (_, i) => i + 1));
    expect(p2.rows.map((r) => r.rank)).toEqual(Array.from({ length: p1.total - PAGE_SIZE }, (_, i) => i + PAGE_SIZE + 1));
    expect(p2.total).toBe(p1.total);
    const rows = [...p1.rows, ...p2.rows];
    for (let i = 1; i < rows.length; i++) expect(rows[i].score).toBeLessThanOrEqual(rows[i - 1].score);

    const counted = new Set(
      state.runs
        .filter((r) => r.verified && !r.held && !r.hidden && r.summary.drill === 'gridshot' && r.summary.durationMs === 30000)
        .map((r) => r.userId)
        .filter((id) => state.profiles.some((p) => p.id === id && !p.banned)),
    );
    expect(p1.total).toBe(counted.size);
    expect(new Set(rows.map((r) => r.userId))).toEqual(counted);

    for (const top of [heldRun, hiddenRun, bannedTop]) {
      expect(top.summary.drill).toBe('gridshot');
      expect(top.summary.durationMs).toBe(30000);
      expect(top.summary.score).toBeGreaterThan(rows[0].score);
      expect(rows.some((r) => r.runId === top.summary.id)).toBe(false);
    }
    expect(rows.some((r) => r.userId === banned.id)).toBe(false);
    expect(data(await b.board(GRID30, null, 3)).rows).toEqual([]);
  });

  it('a row carries the player and the run', async () => {
    const b = fake();
    const [row] = data(await b.board(GRID30, null, 1)).rows;
    const p = state.profiles.find((x) => x.id === row.userId)!;
    const run = state.runs.find((r) => r.summary.id === row.runId)!;
    expect(row).toEqual({
      rank: 1,
      userId: p.id,
      handle: p.handle,
      avatarUrl: null,
      country: p.country,
      runId: run.summary.id,
      score: run.summary.score,
      accuracy: run.summary.accuracy,
      cm360: run.summary.cm360,
      at: run.summary.at,
      hasLog: run.logPath !== null,
      // #1 holds first by the fixtures' backfill, but picked nothing: a badge is opt-in.
      badge: null,
      // Not a supporter.
      nameColour: null,
      badgeTier: null,
    });
  });

  it('week and today are subsets, each row inside its period', async () => {
    const b = fake();
    const all = data(await b.board(GRID30, null, 1)).total;
    const week = data(await b.board(GRID30, WEEK, 1));
    const today = data(await b.board(GRID30, TODAY, 1));
    expect(today.total).toBeGreaterThan(0);
    expect(today.total).toBeLessThan(week.total);
    expect(week.total).toBeLessThan(all);
    for (const [since, page] of [[WEEK, week], [TODAY, today]] as const) {
      for (const r of page.rows) {
        expect(Date.parse(r.at)).toBeGreaterThanOrEqual(Date.parse(since!));
        expect(Date.parse(r.at)).toBeLessThanOrEqual(FIXTURE_NOW);
      }
    }
    expect(data(await b.board(CLUSTERS, TODAY, 1))).toEqual({ rows: [], total: 0 });
  });

  it('boardRank: rank 105 with the same total; null with no run there', async () => {
    const b = fake();
    const p2 = data(await b.board(GRID30, null, 2));
    const r105 = p2.rows.find((r) => r.rank === 105)!;
    expect(data(await b.boardRank(GRID30, null, r105.userId))).toEqual({ row: r105, total: p2.total });
    const empty = byHandle(state, 'empty');
    expect(data(await b.boardRank(GRID30, null, empty.id))).toBeNull();
    expect(data(await b.boardRank(GRID30, null, banned.id))).toBeNull();
  });

  it('a bad page or since fails; a length that is no board is empty', async () => {
    const b = fake();
    expect(await b.board(GRID30, null, 0)).toEqual({ ok: false, error: 'failed' });
    expect(await b.board(GRID30, null, 1.5)).toEqual({ ok: false, error: 'failed' });
    expect(await b.board(GRID30, 'yesterday', 1)).toEqual({ ok: false, error: 'failed' });
    expect(data(await b.board({ drill: 'gridshot', durationMs: 45000 }, null, 1))).toEqual({ rows: [], total: 0 });
  });

  it('offline answers offline', async () => {
    const b = fake({ offline: true });
    expect(await b.board(GRID30, null, 1)).toEqual({ ok: false, error: 'offline' });
    expect(await b.profile('demo')).toEqual({ ok: false, error: 'offline' });
  });
});

describe('fake profile reads', () => {
  it('profile lowercases the handle; an unknown one is null', async () => {
    const b = fake();
    const page = data(await b.profile('DEMO'))!;
    expect(page.profile.handle).toBe('demo');
    expect(page.profile.id).toBe(demo.id);
    expect(Object.keys(page.profile).sort()).toEqual(['avatarUrl', 'bio', 'country', 'createdAt', 'finder', 'handle', 'id', 'setup', 'socials', 'supporter', 'supporterTier', 'nameColour', 'banner'].sort());
    expect(page.profile.setup).toEqual(demo.setup);
    expect(data(await b.profile('nobody'))).toBeNull();
  });

  it('quiet shows no setup and no finder', async () => {
    const page = data(await fake().profile('quiet'))!;
    expect(page.profile.setup).toBeNull();
    expect(page.profile.finder).toBeNull();
  });

  it('counts every run of the player, an unverified one included', async () => {
    const mine = state.runs.filter((r) => r.userId === demo.id);
    const played = mine.reduce((t, r) => t + (r.summary.endedAtMs ?? r.summary.durationMs), 0);
    const drills = new Set(mine.map((r) => r.summary.drill)).size;
    expect(data(await fake().profile('demo'))).toMatchObject({ runs: mine.length, playedMs: played, drills });

    const extra = unverifiedRun(demo.id, { drill: 'tracking', durationMs: 45000, score: 1 });
    const page = data(await fake({ runs: [...state.runs, extra] }).profile('demo'))!;
    expect(page).toMatchObject({ runs: mine.length + 1, playedMs: played + 45000, drills });
    expect(data(await fake().profile('empty'))).toMatchObject({ runs: 0, playedMs: 0, drills: 0 });
  });

  it('bests: 13 rows with ranks, untouched by an unverified higher score', async () => {
    const bests = data(await fake().bests(demo.id));
    expect(bests.map((x) => x.board)).toEqual(BOARDS);
    const b = fake();
    for (const best of bests) {
      const own = data(await b.boardRank(best.board, null, demo.id))!;
      expect(best).toEqual({
        board: best.board,
        rank: own.row.rank,
        total: own.total,
        runId: own.row.runId,
        score: own.row.score,
        accuracy: own.row.accuracy,
        cm360: own.row.cm360,
        at: own.row.at,
        hasLog: own.row.hasLog,
      });
    }
    const after = data(await fake({ runs: [...state.runs, unverifiedRun(demo.id)] }).bests(demo.id));
    expect(after).toEqual(bests);
    expect(data(await fake().bests(byHandle(state, 'empty').id))).toEqual([]);
    expect(data(await fake().bests(banned.id))).toEqual([]);
  });

  it('series: board-counted scores, oldest first, the newest 200', async () => {
    const b = fake();
    const mine = state.runs
      .filter((r) => r.userId === demo.id && r.summary.drill === 'gridshot' && r.summary.durationMs === 30000)
      .sort((x, y) => Date.parse(x.summary.at) - Date.parse(y.summary.at));
    expect(data(await b.series(demo.id, GRID30))).toEqual(mine.map((r) => ({ score: r.summary.score, at: r.summary.at })));

    const many = Array.from({ length: 205 }, (_, i) => ({
      ...unverifiedRun(demo.id, {
        id: `00000000-0000-4000-8000-${String(i).padStart(12, '0')}`,
        at: new Date(FIXTURE_NOW - 1000 * (205 - i)).toISOString(),
        drill: 'precision',
        durationMs: 15000,
        score: i,
      }),
      verified: true,
    }));
    const unverified = unverifiedRun(demo.id, { drill: 'precision', durationMs: 15000, score: 7777 });
    const series = data(await fake({ runs: [...state.runs, ...many, unverified] }).series(demo.id, { drill: 'precision', durationMs: 15000 }));
    expect(series.map((p) => p.score)).toEqual(Array.from({ length: 200 }, (_, i) => i + 5));
  });

  it('activity counts every run per eastern day from the day given', async () => {
    const since = easternDay(FIXTURE_NOW - 30 * 86_400_000);
    const want = new Map<string, number>();
    for (const r of state.runs) {
      if (r.userId !== demo.id) continue;
      const day = easternDay(r.summary.at);
      if (day >= since) want.set(day, (want.get(day) ?? 0) + 1);
    }
    const extra = unverifiedRun(demo.id, { at: new Date(FIXTURE_NOW - 1000).toISOString() });
    const got = data(await fake({ runs: [...state.runs, extra] }).activity(demo.id, since));
    const today = easternDay(FIXTURE_NOW);
    want.set(today, (want.get(today) ?? 0) + 1);
    expect(got).toEqual([...want].sort(([a], [b]) => (a < b ? -1 : 1)).map(([day, runs]) => ({ day, runs })));
    expect(await fake().activity(demo.id, 'soon')).toEqual({ ok: false, error: 'failed' });
  });

  it('activity holds a run\'s time to [2026-01-01, now + 1 day], and a player with no profile has none', async () => {
    const quiet = byHandle(state, 'quiet');
    const at = (iso: string, id: string) => ({ ...unverifiedRun(quiet.id, { at: iso }), summary: { ...unverifiedRun(quiet.id).summary, id, at: iso } });
    const runs = [at('2020-05-05T00:00:00.000Z', 'a'), at('2026-03-02T04:30:00.000Z', 'b'), at('3000-01-01T00:00:00.000Z', 'c')];
    const skewMs = FIXTURE_NOW - Date.now();
    const b = fake({ runs: [...state.runs.filter((r) => r.userId !== quiet.id), ...runs], skewMs });
    expect(data(await b.activity(quiet.id, '2000-01-01'))).toEqual([
      // The clamp's floor, 2026-01-01T00:00Z, is the evening of 31 Dec in Eastern; 04:30Z on 2 Mar is 1 Mar there.
      { day: '2025-12-31', runs: 1 },
      { day: '2026-03-01', runs: 1 },
      { day: easternDay(FIXTURE_NOW + 86_400_000), runs: 1 },
    ]);
    const noProfile = fake({ profiles: state.profiles.filter((p) => p.id !== demo.id) });
    expect(data(await noProfile.activity(demo.id, '2000-01-01'))).toEqual([]);
  });

  it('recent: at most 10, newest first; the held run only for its owner; nothing of a banned player', async () => {
    const owner = heldRun.userId;
    const out = fake();
    const signedOut = data(await out.recent(owner));
    expect(signedOut.length).toBeLessThanOrEqual(10);
    expect(signedOut.some((r) => r.runId === heldRun.summary.id)).toBe(false);
    expect(signedOut.every((r) => !r.held)).toBe(true);

    const mine = data(await fake({ session: owner }).recent(owner));
    expect(mine.length).toBeLessThanOrEqual(10);
    expect(mine.find((r) => r.runId === heldRun.summary.id)).toMatchObject({ held: true, score: heldRun.summary.score });
    const other = data(await fake({ session: demo.id }).recent(owner));
    expect(other.some((r) => r.runId === heldRun.summary.id)).toBe(false);

    const hiddenOwner = data(await fake({ session: hiddenRun.userId }).recent(hiddenRun.userId));
    expect(hiddenOwner.some((r) => r.runId === hiddenRun.summary.id)).toBe(false);

    const recent = data(await fake().recent(demo.id));
    expect(recent).toHaveLength(10);
    for (let i = 1; i < recent.length; i++) expect(Date.parse(recent[i].at)).toBeLessThanOrEqual(Date.parse(recent[i - 1].at));
    const newest = state.runs
      .filter((r) => r.userId === demo.id)
      .sort((x, y) => Date.parse(y.summary.at) - Date.parse(x.summary.at))
      .slice(0, 10)
      .map((r) => r.summary.id);
    expect(recent.map((r) => r.runId)).toEqual(newest);
    const withUnverified = data(await fake({ runs: [...state.runs, unverifiedRun(demo.id)] }).recent(demo.id));
    expect(withUnverified).toEqual(recent);

    // Pre-flight N7: a banned player's runs would open as not found, so recent leaves them out.
    expect(data(await fake().recent(banned.id))).toEqual([]);
  });

  it('run: only a board-counted run', async () => {
    const b = fake();
    const counted = state.runs.find((r) => r.userId === demo.id && r.logPath !== null)!;
    expect(data(await b.run(demo.id, counted.summary.id))).toEqual({
      userId: demo.id,
      handle: 'demo',
      avatarUrl: demo.avatarUrl,
      country: demo.country,
      summary: counted.summary,
      logPath: counted.logPath,
    });
    expect(data(await b.run(heldRun.userId, heldRun.summary.id))).toBeNull();
    expect(data(await b.run(hiddenRun.userId, hiddenRun.summary.id))).toBeNull();
    expect(data(await b.run(banned.id, bannedTop.summary.id))).toBeNull();
    expect(data(await b.run(heldRun.userId, counted.summary.id))).toBeNull();
    const extra = unverifiedRun(demo.id);
    expect(data(await fake({ runs: [...state.runs, extra] }).run(demo.id, extra.summary.id))).toBeNull();
  });

  it('log: only the log of a counted run', async () => {
    const unverified = unverifiedRun(demo.id);
    const owned = [heldRun, hiddenRun, bannedTop, unverified];
    const pathOf = (r: FakeRun) => `${r.userId}/${r.summary.id}.avl.gz`;
    const logs = { ...state.logs };
    for (const r of owned) logs[pathOf(r)] = 'H4sIAAAAAAAAAwMAAAAAAAAAAAA=';
    const runs = [...state.runs, unverified].map((r) => (owned.some((o) => o.summary.id === r.summary.id) ? { ...r, logPath: pathOf(r) } : r));
    const b = fake({ runs, logs });
    for (const r of owned) expect(data(await b.log(pathOf(r)))).toBeNull();
    const counted = state.runs.find((r) => r.userId === demo.id && r.logPath !== null)!;
    expect(data(await b.log(counted.logPath!))).toBeInstanceOf(Uint8Array);
    // A stored object no run points at does not answer either.
    expect(data(await fake({ logs: { ...state.logs, 'x/y.avl.gz': 'H4sIAAAAAAAAAwMAAAAAAAAAAAA=' } }).log('x/y.avl.gz'))).toBeNull();
  });

  it('nothing about a banned player is public', async () => {
    const b = fake({ session: banned.id });
    expect(data(await b.profile(banned.handle))).toBeNull();
    expect(data(await b.profile(banned.handle.toUpperCase()))).toBeNull();
    expect(data(await b.activity(banned.id, easternDay(FIXTURE_NOW - 365 * 86_400_000)))).toEqual([]);
    expect(data(await b.recent(banned.id))).toEqual([]);
    expect(data(await b.bests(banned.id))).toEqual([]);
    expect(data(await b.series(banned.id, GRID30))).toEqual([]);
    expect(state.runs.some((r) => r.userId === banned.id && r.summary.id !== bannedTop.summary.id)).toBe(true);
  });

  it('recent lists only runs on a board', async () => {
    const off = { ...unverifiedRun(demo.id, { durationMs: 45000, at: new Date(FIXTURE_NOW).toISOString() }), verified: true };
    const recent = data(await fake({ runs: [...state.runs, off], session: demo.id }).recent(demo.id));
    expect(recent).toHaveLength(10);
    expect(recent.some((r) => r.runId === off.summary.id)).toBe(false);
    expect(recent).toEqual(data(await fake().recent(demo.id)));
  });

  it('a rename moves the profile and the board row (Review Focus 5)', async () => {
    const b = fake({ session: demo.id });
    data(await b.updateProfile({ handle: 'renamed' }));
    expect(data(await b.profile('demo'))).toBeNull();
    expect(data(await b.profile('renamed'))?.profile.id).toBe(demo.id);
    const own = data(await b.boardRank(GRID30, null, demo.id))!;
    expect(own.row.handle).toBe('renamed');
    const page = data(await b.board(GRID30, null, 1));
    expect(page.rows.find((r) => r.userId === demo.id)?.handle).toBe('renamed');
    expect(data(await b.run(demo.id, own.row.runId))?.handle).toBe('renamed');
  });
});

describe('fake badges reads', () => {
  it('a profile lists its live badges, rarest first, with the boards of their runs; a row shows the pick while earned, else none', async () => {
    const top = ranked(counted(state), GRID30, null)[0];
    const holder = state.profiles.find((p) => p.id === top.userId)!;
    const earned = liveBadges(state, holder.id);
    expect(earned.map((b) => b.badge)).toContain('first');
    const page = data(await fake().profile(holder.handle))!;
    expect(page.badges.map((b) => b.id)).toEqual(earned.map((b) => b.badge));
    expect(page.badges.find((b) => b.id === 'first')).toMatchObject({ at: new Date(FIXTURE_NOW).toISOString(), backfill: true });
    expect(page.badges.find((b) => b.id === 'first')!.boards).toContainEqual(GRID30);
    expect(page.badges.find((b) => b.id === 'beta')!.boards).toEqual([]);
    // Boards once each, in BOARDS order.
    for (const b of page.badges) expect(b.boards).toEqual(BOARDS.filter((x) => b.boards.some((y) => y.drill === x.drill && y.durationMs === x.durationMs)));

    const rowOf = async (over: Partial<FakeState>) => data(await fake(over).boardRank(GRID30, null, holder.id))!.row.badge;
    const pick = (badgeChoice: string | null) => ({ profiles: state.profiles.map((p) => (p.id === holder.id ? { ...p, badgeChoice: badgeChoice as never } : p)) });
    expect(await rowOf({})).toBeNull();
    expect(await rowOf(pick('beta'))).toBe('beta');
    expect(await rowOf(pick('dev'))).toBeNull();
    // Its run hidden: the board leaves first (first leaves the profile when it held no other).
    const hidden = { runs: state.runs.map((r) => (r.summary.id === top.runId ? { ...r, hidden: true } : r)) };
    const after = data(await fake(hidden).profile(holder.handle))!.badges.find((b) => b.id === 'first');
    expect(after === undefined || !after.boards.some((b) => b.drill === GRID30.drill && b.durationMs === GRID30.durationMs)).toBe(true);
    // A player with nothing earned shows none.
    const none = { badges: [] };
    expect(data(await fake(none).board(GRID30, null, 1)).rows.every((r) => r.badge === null)).toBe(true);
    expect(data(await fake(none).profile('demo'))!.badges).toEqual([]);
    // The fixtures pick none: no row shows one.
    expect(data(await fake().board(GRID30, null, 1)).rows.every((r) => r.badge === null)).toBe(true);
  });
});

describe('fake seasons', () => {
  it('seasonStandings: the top 3 of each board in each finished month, by the board rule', () => {
    const [a, b, c, d] = state.profiles.filter((p) => !p.banned).map((p) => p.id);
    let n = 0;
    const runOn = (userId: string, board: Board, score: number, at: string, flags: Partial<FakeRun> = {}): FakeRun => ({
      ...unverifiedRun(userId, { id: `00000000-0000-4000-8000-${String(++n).padStart(12, '0')}`, at, score, drill: board.drill, durationMs: board.durationMs }),
      verified: true,
      ...flags,
    });
    const s: FakeState = {
      ...state,
      runs: [
        // December on gridshot 30 s: a, d, b on the podium and c fourth; the runs that do not count would top it.
        runOn(a, GRID30, 500, '2026-12-10T00:00:00.000Z'),
        runOn(a, GRID30, 900, '2026-12-14T00:00:00.000Z', { verified: false }),
        runOn(b, GRID30, 400, '2026-12-11T00:00:00.000Z'),
        runOn(b, GRID30, 950, '2026-12-12T00:00:00.000Z', { held: true }),
        runOn(c, GRID30, 300, '2026-12-13T00:00:00.000Z'),
        runOn(c, GRID30, 990, '2026-12-13T01:00:00.000Z', { hidden: true }),
        runOn(d, GRID30, 450, '2026-12-20T00:00:00.000Z'),
        runOn(banned.id, GRID30, 999, '2026-12-15T00:00:00.000Z'),
        // January: d's all-time best, and b.
        runOn(d, GRID30, 2000, '2027-01-05T00:00:00.000Z'),
        runOn(b, GRID30, 100, '2027-01-06T00:00:00.000Z'),
        // A board with one player in December.
        runOn(c, GRID60, 70, '2027-01-01T04:59:59.999Z'),
        // Before the first season, and in the month not yet over: in no season.
        runOn(a, GRID30, 5000, '2026-12-01T04:59:59.999Z'),
        runOn(a, GRID30, 3000, '2027-02-01T05:00:00.000Z'),
      ],
    };
    expect(seasonStandings(s, Date.parse('2027-02-02'))).toEqual([
      { month: '2027-01', board: GRID30, rank: 1, userId: d, score: 2000 },
      { month: '2027-01', board: GRID30, rank: 2, userId: b, score: 100 },
      { month: '2026-12', board: GRID30, rank: 1, userId: a, score: 500 },
      { month: '2026-12', board: GRID30, rank: 2, userId: d, score: 450 },
      { month: '2026-12', board: GRID30, rank: 3, userId: b, score: 400 },
      { month: '2026-12', board: GRID60, rank: 1, userId: c, score: 70 },
    ]);
    // A banned player never counts, whenever the ban came.
    const later: FakeState = { ...s, profiles: s.profiles.map((p) => (p.id === a ? { ...p, banned: true } : p)) };
    const dec30 = seasonStandings(later, Date.parse('2027-02-02')).filter((r) => r.month === '2026-12' && r.board.durationMs === GRID30.durationMs);
    expect(dec30.map((r) => [r.rank, r.userId])).toEqual([[1, d], [2, b], [3, c]]);
    expect(seasonStandings(s, Date.parse('2027-01-01T04:59:59.999Z'))).toEqual([]);
  });
});
