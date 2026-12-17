import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { BestRow, BoardRow, ProfilePage, PublicRun, RecentRow, Res } from '../../src/account/backend';
import { isBadgeId, type BadgeId } from '../../src/account/badges';
import type { NameColourId } from '../../src/account/nameColours';
import type { SupporterTier } from '../../src/account/supporter';
import { BOARDS, PAGE_SIZE, type Board } from '../../src/account/boards';
import { FAKE_STATE_KEY } from '../../src/account/client';
import { awardFor, awardRanksAt, banPlayer, hideRun, liveBadges } from '../../src/account/fake/badges';
import { FakeBackend } from '../../src/account/fake/backend';
import { FIXTURE_NOW, fixtureState } from '../../src/account/fake/fixtures';
import { counted, ranked, shown, FIXTURE_DAILY_EPOCH, type FakeState } from '../../src/account/fake/state';
import { dailyRanked, dailyStreakFor } from '../../src/account/fake/daily';
import { dailyNumber, utcDate } from '../../src/daily/def';
import { MINTS_BOARD_HOUR_MAX, MINTS_DAY_MAX } from '../../src/account/fake/limits';
import { PERIODS, periodStart } from '../../src/account/periods';
import { easternDay } from '../../src/time/eastern';
import type { RunSummary } from '../../src/store';
import { HIDDEN_SETUP } from '../../src/account/summary';
import { openDb, type Db } from './harness';
import { loadState } from './load';

type Who = Parameters<Db['as']>[0];
type Row = Record<string, unknown>;
const user = (uid: string): Who => ({ role: 'authenticated', uid });
const ANON: Who = { role: 'anon' };
const SERVICE: Who = { role: 'service_role' };
const DENIED = /permission denied/;
const RLS = /row-level security/;
const DAY_MS = 86_400_000;

const GRID30: Board = { drill: 'gridshot', durationMs: 30000 };
const GRID60: Board = { drill: 'gridshot', durationMs: 60000 };
const FLICKS60: Board = { drill: 'flicks', durationMs: 60000 };
const CLUSTERS = BOARDS[BOARDS.length - 1];

/** The public reads, called with a valid argument each: what anon and authenticated may execute. */
const PUBLIC_CALLS = [
  [`select public.profile_page('demo')`],
  [`select * from public.board_page('gridshot', 30000, null, 100, 0)`],
  [`select * from public.board_rank('gridshot', 30000, null, $1)`, 'uid'],
  [`select * from public.profile_bests($1)`, 'uid'],
  [`select * from public.profile_activity($1, '2026-01-01')`, 'uid'],
  [`select * from public.profile_recent($1)`, 'uid'],
  [`select * from public.profile_series($1, 'gridshot', 30000)`, 'uid'],
  [`select public.public_run($1, $1)`, 'uid'],
  [`select private.log_readable('x/y.avl.gz')`],
  [`select * from public.season_podiums()`],
  [`select * from public.daily_page(1, 100, 0)`],
  [`select public.daily_me(1, $1)`, 'uid'],
  [`select public.rooms_public(10)`],
] as const;
/** The room member calls (the caller only) and room_peek (limited per caller): authenticated, never anon. */
const MEMBER_CALLS = [
  [`select public.room_seen('ABCD')`],
  [`select public.room_ready('ABCD', true)`],
  [`select public.room_watch('ABCD', true)`],
  [`select public.room_kick('ABCD', $1)`, 'uid'],
  [`select public.room_make_host('ABCD', $1)`, 'uid'],
  [`select public.room_public('ABCD', true)`],
  [`select public.room_lock('ABCD', true)`],
  [`select public.room_leave('ABCD')`],
  [`select public.room_topic_member('room:x')`],
  [`select public.room_peek('ABCD')`],
  [`select public.room_state('ABCD')`],
  [`select public.room_new_match('ABCD')`],
  [`select public.room_attack($1, 1, $1, 1, 'tiny', 1, 0)`, 'uid'],
  [`select public.room_arcade($1, 1)`, 'uid'],
] as const;
const MEMBER_FUNCTIONS = [
  'room_arcade(uuid,integer)',
  'room_attack(uuid,integer,uuid,integer,text,integer,integer)',
  'room_kick(text,uuid)',
  'room_leave(text)',
  'room_lock(text,boolean)',
  'room_make_host(text,uuid)',
  'room_new_match(text)',
  'room_peek(text)',
  'room_public(text,boolean)',
  'room_ready(text,boolean)',
  'room_seen(text)',
  'room_state(text)',
  'room_topic_member(text)',
  'room_watch(text,boolean)',
];

/** The server's functions: the service role only (pre-flight N30). */
const SERVICE_CALLS = [
  [`select public.submit_guard($1, $1, $1)`, 'uid'],
  [`select public.mint_guard($1, 'gridshot', 30000, 1)`, 'uid'],
  [`select public.submit_finish($1, '{}', null)`, 'uid'],
  [`select public.server_write_run($1, '{}')`, 'uid'],
  [`select public.best_score($1, 'gridshot', 30000, null)`, 'uid'],
  [`select public.top_score('gridshot', 30000)`],
  [`select * from public.stale_logs(now(), 10)`],
  [`select public.clear_log_paths('[]')`],
  [`select public.avatar_claim($1, true)`, 'uid'],
  [`select public.banner_claim($1, true)`, 'uid'],
  [`select * from public.banner_lapsed_owners(now(), 10)`],
  [`select public.prune_submissions(10)`],
  [`select * from public.hidden_avatar_owners(10)`],
  [`select * from public.client_footprints(10)`],
  [`select public.keep_ban($1)`, 'uid'],
  [`select public.award_badges($1, null, null)`, 'uid'],
  [`select public.award_ranks(now())`],
  [`select public.award_sweep(null, 10)`],
  [`select public.daily_write($1, '{}')`, 'uid'],
  [`select * from public.daily_top(1)`],
  [`select public.daily_best($1, 1)`, 'uid'],
  [`select * from public.daily_verdict($1, $1)`, 'uid'],
  [`select * from public.daily_rank(1, $1)`, 'uid'],
  [`select public.room_create($1, 'ABCD', '{}')`, 'uid'],
  [`select public.room_join($1, 'ABCD')`, 'uid'],
  [`select public.room_settings($1, 'ABCD', '{}')`, 'uid'],
  [`select public.room_start($1, 'ABCD', 1, false)`, 'uid'],
  [`select public.room_round($1, 'ABCD')`, 'uid'],
  [`select public.room_submit($1, $1, 1, '{}')`, 'uid'],
  [`select public.room_arcade_of($1, 1)`, 'uid'],
  [`select public.rooms_cleanup()`],
  [`select public.supporter_add($1, '1m', 30, 1, null)`, 'uid'],
  [`select public.supporter_revoke($1, 'owner')`, 'uid'],
] as const;
/** Functions nobody calls through the API: the trigger functions (the service role keeps Supabase's default grant on them) and the internal ones. */
const TRIGGER_FUNCTIONS = ['docs_keep_newest()', 'docs_quota()', 'profiles_handle()', 'runs_quota()', 'stamp_updated_at()'];
const INTERNAL_FUNCTIONS = [
  'avatar_shown(uuid,text)',
  'badge_grant(uuid,text,uuid,text,integer)',
  'badge_list()',
  'badge_shown(uuid,text)',
  'badges_due(uuid)',
  'badges_of(uuid)',
  'board_ranked(text,integer,timestamp with time zone)',
  'board_window(text,integer,timestamp with time zone,timestamp with time zone)',
  'boards()',
  'capacity_full()',
  'client_allowance(timestamp with time zone,timestamp with time zone)',
  'counted(runs)',
  'daily_streak(uuid)',
  'daily_window(integer)',
  'on_board(text,integer)',
  'room_after(uuid,boolean,text)',
  'room_close_round(uuid,integer)',
  'room_enter(text,boolean)',
  'room_enter_as(uuid,text,boolean)',
  'room_forfeit(uuid,uuid,text)',
  'room_ms(timestamp with time zone)',
  'room_nudge(uuid)',
  'room_peek_of(uuid)',
  'room_phase(uuid)',
  'room_settle(uuid,integer)',
  'room_sweep(uuid)',
  'room_tidy(uuid)',
  'season_podiums_at(timestamp with time zone)',
  'shown(uuid)',
  'supporter_active(uuid)',
];
const SERVICE_FUNCTIONS = [
  'avatar_claim(uuid,boolean)',
  'award_badges(uuid,uuid,integer)',
  'award_ranks(timestamp with time zone)',
  'award_sweep(uuid,integer)',
  'banner_claim(uuid,boolean)',
  'banner_lapsed_owners(timestamp with time zone,integer)',
  'best_score(uuid,text,integer,timestamp with time zone)',
  'clear_log_paths(jsonb)',
  'client_footprints(integer)',
  'daily_best(uuid,integer)',
  'daily_rank(integer,uuid)',
  'daily_top(integer)',
  'daily_verdict(uuid,uuid)',
  'daily_write(uuid,jsonb)',
  'hidden_avatar_owners(integer)',
  'keep_ban(uuid)',
  'mint_guard(uuid,text,integer,integer)',
  'prune_submissions(integer)',
  'room_arcade_of(uuid,integer)',
  'room_create(uuid,text,jsonb)',
  'room_join(uuid,text)',
  'room_round(uuid,text,integer)',
  'room_settings(uuid,text,jsonb)',
  'room_start(uuid,text,bigint,boolean)',
  'room_submit(uuid,uuid,integer,jsonb)',
  'rooms_cleanup()',
  'server_write_run(uuid,jsonb)',
  'stale_logs(timestamp with time zone,integer)',
  'submit_finish(uuid,jsonb,jsonb)',
  'submit_guard(uuid,uuid,uuid)',
  'supporter_add(uuid,text,integer,integer,text)',
  'supporter_revoke(uuid,text)',
  'top_score(text,integer)',
];

function data<T>(r: Res<T, string>): T {
  if (!r.ok) throw new Error(`expected ok, got ${r.error}`);
  return r.data;
}

/** An instant from the database (a Date, or a `+00:00` string out of jsonb) as the fake writes it. */
const iso = (v: unknown) => new Date(v as string | Date).toISOString();

/** A fake over `state` whose clock reads FIXTURE_NOW. */
function fakeOf(state: FakeState): FakeBackend {
  const s: FakeState = { ...state, skewMs: FIXTURE_NOW - Date.now() };
  const map = new Map([[FAKE_STATE_KEY, JSON.stringify(s)]]);
  return new FakeBackend({ getItem: (k) => map.get(k) ?? null, setItem: (k, v) => void map.set(k, v) });
}

const boardRowOf = (r: Row): BoardRow => ({
  rank: Number(r.rank),
  userId: r.user_id as string,
  handle: r.handle as string,
  avatarUrl: r.avatar_url as string | null,
  country: r.country as string | null,
  runId: r.run_id as string,
  score: r.score as number,
  accuracy: r.accuracy as number,
  cm360: r.cm360 as number,
  at: iso(r.at),
  hasLog: r.has_log as boolean,
  badge: (r.badge ?? null) as BadgeId | null,
  nameColour: (r.name_colour ?? null) as NameColourId | null,
  badgeTier: (r.badge_tier ?? null) as SupporterTier | null,
});

const bestRowOf = (r: Row): BestRow => ({
  board: { drill: r.drill as Board['drill'], durationMs: r.duration_ms as number },
  rank: Number(r.rank),
  total: Number(r.total),
  runId: r.run_id as string,
  score: r.score as number,
  accuracy: r.accuracy as number,
  cm360: r.cm360 as number,
  at: iso(r.at),
  hasLog: r.has_log as boolean,
});

const recentRowOf = (r: Row): RecentRow => ({
  runId: r.run_id as string,
  board: { drill: r.drill as Board['drill'], durationMs: r.duration_ms as number },
  score: r.score as number,
  accuracy: r.accuracy as number,
  cm360: r.cm360 as number,
  at: iso(r.at),
  hasLog: r.has_log as boolean,
  held: r.held as boolean,
});

function profilePageOf(v: Row | null): ProfilePage | null {
  if (v === null) return null;
  return {
    profile: {
      id: v.id as string,
      handle: v.handle as string,
      avatarUrl: v.avatar_url as string | null,
      bio: v.bio as string,
      country: v.country as string | null,
      socials: v.socials as ProfilePage['profile']['socials'],
      setup: v.setup as ProfilePage['profile']['setup'],
      finder: v.finder as ProfilePage['profile']['finder'],
      createdAt: iso(v.created_at),
      supporter: v.supporter as boolean,
      supporterTier: v.supporter_tier as SupporterTier,
      nameColour: (v.name_colour ?? null) as NameColourId | null,
      banner: (v.banner ?? null) as string | null,
    },
    runs: v.runs as number,
    playedMs: v.played_ms as number,
    drills: v.drills as number,
    badges: ((v.badges ?? []) as Row[]).map((b) => ({
      id: b.id as BadgeId,
      at: iso(b.at),
      backfill: b.backfill as boolean,
      boards: (b.boards as Row[]).map((x) => ({ drill: x.drill as Board['drill'], durationMs: x.duration_ms as number })),
      ...(b.tier === undefined ? {} : { tier: b.tier as SupporterTier }),
    })),
  };
}

/**
 * The fixtures with three badge picks: demo, also given supporter by hand (as only SQL grants it; with
 * no months, so its tier reads as the first), picks an earned badge that is not their rarest (rows show
 * it), and the gridshot 30 s #2 picks dev, which they have not earned (rows show none); the active
 * supporter (7 months) is given the badge too and picks it (rows show it, tier 2).
 */
function withPicks(fixtures: FakeState): FakeState {
  const demo = fixtures.profiles.find((p) => p.handle === 'demo')!;
  const fan = fixtures.profiles.find((p) => p.nameColour === 'teal')!;
  const supporter = (userId: string) => ({ userId, badge: 'supporter' as const, at: new Date(FIXTURE_NOW).toISOString(), runs: [], backfill: false });
  const base: FakeState = { ...fixtures, badges: [...(fixtures.badges ?? []), supporter(demo.id), supporter(fan.id)] };
  const second = ranked(counted(base), GRID30, null)[1].userId;
  const demoPick = liveBadges(base, demo.id).at(-1)!.badge;
  const pickOf = (id: string) => (id === demo.id ? demoPick : id === second ? 'dev' : id === fan.id ? 'supporter' : undefined);
  return {
    ...base,
    profiles: base.profiles.map((p) => (pickOf(p.id) === undefined ? p : { ...p, badgeChoice: pickOf(p.id) })),
  };
}

function publicRunOf(userId: string, v: Row | null): PublicRun | null {
  if (v === null) return null;
  const summary = { ...HIDDEN_SETUP, ...(v.data as RunSummary) };
  return {
    userId,
    handle: v.handle as string,
    avatarUrl: v.avatar_url as string | null,
    country: v.country as string | null,
    summary: { ...summary, at: iso(summary.at) },
    logPath: v.log_path as string | null,
  };
}

describe('functions', () => {
  let db: Db;
  const state = withPicks(fixtureState(FIXTURE_NOW));
  const byHandle = (h: string) => state.profiles.find((p) => p.handle === h)!;
  const heldRun = state.runs.find((r) => r.held)!;
  const hiddenRun = state.runs.find((r) => r.hidden)!;
  const banned = state.profiles.find((p) => p.banned)!;
  const bannedTop = state.runs
    .filter((r) => r.userId === banned.id && r.summary.drill === 'gridshot' && r.summary.durationMs === 30000)
    .sort((a, b) => b.summary.score - a.summary.score)[0];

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
  const one = async <T>(who: Who, text: string, params: unknown[] = []) => (await as<{ v: T }>(who, text, params))[0].v;

  const sqlBoard = async (who: Who, b: Board, since: string | null, limit: number, offset: number) =>
    as(who, `select * from public.board_page($1, $2, $3, $4, $5)`, [b.drill, b.durationMs, since, limit, offset]);
  const sqlRank = async (b: Board, since: string | null, uid: string) =>
    as(ANON, `select * from public.board_rank($1, $2, $3, $4)`, [b.drill, b.durationMs, since, uid]);

  describe('on the fixtures', () => {
    beforeEach(async () => {
      await loadState(db, state);
    });

    it('sql and the fake agree', async () => {
      const fake = fakeOf(state);
      const now = new Date(FIXTURE_NOW);
      const sizes: Record<string, number> = {};
      for (const board of [GRID30, FLICKS60, CLUSTERS]) {
        for (const period of PERIODS) {
          const since = periodStart(period, now);
          const fakeAll: BoardRow[] = [];
          for (const page of [1, 2]) {
            const want = data(await fake.board(board, since, page));
            const got = await sqlBoard(ANON, board, since, PAGE_SIZE, (page - 1) * PAGE_SIZE);
            expect(got.map(boardRowOf)).toEqual(want.rows);
            for (const r of got) expect(Number(r.total)).toBe(want.total);
            fakeAll.push(...want.rows);
          }
          sizes[`${board.drill}${board.durationMs}/${period}`] = fakeAll.length;
          const ids = [1, 100, 105].map((rank) => fakeAll[rank - 1]?.userId).filter((x) => x !== undefined);
          for (const uid of [...ids, byHandle('empty').id]) {
            const want = data(await fake.boardRank(board, since, uid));
            const got = await sqlRank(board, since, uid);
            expect(got.map((r) => ({ row: boardRowOf(r), total: Number(r.total) }))).toEqual(want === null ? [] : [want]);
          }
        }
      }
      // Not vacuous: two pages and rank 105 all time, and an empty board.
      expect(sizes['gridshot30000/all']).toBeGreaterThanOrEqual(106);
      expect(sizes['clusters120000/today']).toBe(0);
      expect(sizes['gridshot30000/today']).toBeGreaterThan(0);

      for (const handle of ['demo', 'empty', 'quiet', banned.handle]) {
        const uid = byHandle(handle).id;
        expect(profilePageOf(await one(ANON, `select public.profile_page($1) as v`, [handle.toUpperCase()]))).toEqual(
          data(await fake.profile(handle.toUpperCase())),
        );
        expect((await as(ANON, `select * from public.profile_bests($1)`, [uid])).map(bestRowOf)).toEqual(data(await fake.bests(uid)));
        expect((await as(ANON, `select * from public.profile_recent($1)`, [uid])).map(recentRowOf)).toEqual(data(await fake.recent(uid)));
        for (const since of [easternDay(FIXTURE_NOW - 30 * DAY_MS), easternDay(FIXTURE_NOW - 364 * DAY_MS)]) {
          const got = await as<{ day: Date; runs: number }>(ANON, `select * from public.profile_activity($1, $2)`, [uid, since]);
          expect(got.map((r) => ({ day: r.day.toISOString().slice(0, 10), runs: r.runs }))).toEqual(data(await fake.activity(uid, since)));
        }
        for (const board of BOARDS) {
          const got = await as<{ score: number; at: Date }>(ANON, `select * from public.profile_series($1, $2, $3)`, [uid, board.drill, board.durationMs]);
          expect(got.map((r) => ({ score: r.score, at: iso(r.at) }))).toEqual(data(await fake.series(uid, board)));
        }
        for (const r of state.runs.filter((x) => x.userId === uid)) {
          const got = await one<Row | null>(ANON, `select public.public_run($1, $2) as v`, [uid, r.summary.id]);
          expect(publicRunOf(uid, got)).toEqual(data(await fake.run(uid, r.summary.id)));
          // A player who hides their setup has it left out of the stored summary, not only blanked.
          if (got !== null && !byHandle(handle).showSetup) {
            for (const k of ['mouseName', 'mouseId', 'dpi', 'gameId']) expect(Object.keys(got.data as Row)).not.toContain(k);
          }
        }
      }
      // Supporters: the pages and rows agree, and only the active supporter's stored colour shows.
      const picked = state.profiles.filter((p) => p.nameColour);
      const shownColours: (string | null)[] = [];
      for (const p of picked) {
        const page = data(await fake.profile(p.handle));
        expect(profilePageOf(await one(ANON, `select public.profile_page($1) as v`, [p.handle]))).toEqual(page);
        const want = data(await fake.boardRank(GRID30, null, p.id));
        expect((await sqlRank(GRID30, null, p.id)).map((r) => ({ row: boardRowOf(r), total: Number(r.total) }))).toEqual(want === null ? [] : [want]);
        shownColours.push(page!.profile.nameColour, want!.row.nameColour);
      }
      expect(shownColours).toEqual(['teal', 'teal', null, null, null, null]);
      // The supporter badge's tier: on the active supporter's row (picked, 7 months) and page; demo's (no months) the first.
      const fan = state.profiles.find((p) => p.nameColour === 'teal')!;
      expect((await sqlRank(GRID30, null, fan.id)).map((r) => [r.badge, r.badge_tier])).toEqual([['supporter', 2]]);
      expect(data(await fake.boardRank(GRID30, null, fan.id))!.row).toMatchObject({ badge: 'supporter', badgeTier: 2 });
      expect(data(await fake.profile(fan.handle))!.badges.find((b) => b.id === 'supporter')?.tier).toBe(2);
      expect(profilePageOf(await one(ANON, `select public.profile_page($1) as v`, ['demo']))!.badges.find((b) => b.id === 'supporter')?.tier).toBe(1);
      expect(data(await fake.profile('demo'))!.badges.find((b) => b.id === 'supporter')?.tier).toBe(1);
      // Not vacuous: demo has a page, a best on every board, ten recent runs and a series.
      const demo = byHandle('demo').id;
      // Badges: demo's rows show the earned pick, not their rarest; the dev pick (not earned) shows none.
      const demoEarned = liveBadges(state, demo).map((b) => b.badge);
      expect(demoEarned.length).toBeGreaterThan(1);
      expect(data(await fake.boardRank(GRID30, null, demo))!.row.badge).toBe(byHandle('demo').badgeChoice);
      expect(byHandle('demo').badgeChoice).not.toBe(demoEarned[0]);
      const second = state.profiles.find((p) => p.badgeChoice === 'dev')!;
      const secondRow = (await sqlRank(GRID30, null, second.id))[0];
      expect(secondRow.badge).toBeNull();
      expect(data(await fake.profile('demo'))!.badges.map((b) => b.id)).toEqual(demoEarned);
      const rows = await sqlBoard(ANON, GRID30, null, 100, 0);
      // Only a held pick shows: the fixtures give a few players one.
      expect(rows.filter((r) => isBadgeId(r.badge)).length).toBeGreaterThan(0);
      expect(data(await fake.bests(demo))).toHaveLength(BOARDS.length);
      expect(data(await fake.recent(demo))).toHaveLength(10);
      expect(data(await fake.profile('quiet'))!.profile.setup).toBeNull();
    }, 120_000);

    it('badges: a hide and a ban revoke in sql (its triggers) as in the fake, unhidden and unbanned too; then the awards agree', async () => {
      // The gridshot 30 s #1's run, and another board's #1 who is not that player.
      const top = ranked(counted(state), GRID30, null)[0];
      const banTarget = BOARDS.map((b) => ranked(counted(state), b, null)[0]).find((r) => r !== undefined && r.userId !== top.userId)!;
      const topHandle = state.profiles.find((p) => p.id === top.userId)!.handle;
      const banHandle = state.profiles.find((p) => p.id === banTarget.userId)!.handle;
      const compare = async (s: FakeState) => {
        const fake = fakeOf(s);
        for (const p of s.profiles) {
          expect([p.handle, profilePageOf(await one(ANON, `select public.profile_page($1) as v`, [p.handle]))]).toEqual([p.handle, data(await fake.profile(p.handle))]);
        }
        for (const board of [GRID30, GRID60]) {
          for (const page of [1, 2]) {
            expect((await sqlBoard(ANON, board, null, PAGE_SIZE, (page - 1) * PAGE_SIZE)).map(boardRowOf)).toEqual(data(await fake.board(board, null, page)).rows);
          }
        }
      };
      const onGrid30 = (page: ProfilePage | null) => page?.badges.find((b) => b.id === 'first')?.boards.some((b) => b.drill === GRID30.drill && b.durationMs === GRID30.durationMs) ?? false;
      expect(onGrid30(data(await fakeOf(state).profile(topHandle)))).toBe(true);

      // Hidden and banned, in sql through the triggers.
      await db.sql(`update public.runs set hidden = true where user_id = $1 and id = $2`, [top.userId, top.runId]);
      await db.sql(`update public.profiles set banned = true where id = $1`, [banTarget.userId]);
      let s = banPlayer(hideRun(state, top.userId, top.runId), banTarget.userId);
      await compare(s);
      expect(onGrid30(data(await fakeOf(s).profile(topHandle)))).toBe(false);

      // Unhidden and unbanned, no award between: nothing comes back in either.
      await db.sql(`update public.runs set hidden = false where user_id = $1 and id = $2`, [top.userId, top.runId]);
      await db.sql(`update public.profiles set banned = false where id = $1`, [banTarget.userId]);
      s = banPlayer(hideRun(s, top.userId, top.runId, false), banTarget.userId, false);
      await compare(s);
      expect(onGrid30(data(await fakeOf(s).profile(topHandle)))).toBe(false);
      const banPage = data(await fakeOf(s).profile(banHandle))!;
      expect(banPage.badges.map((b) => b.id)).not.toContain('first');
      expect(banPage.badges.length).toBeGreaterThan(0);

      // The daily awards give it back in both: award_ranks and the sweep.
      await db.sql(`select public.award_ranks($1)`, [new Date(FIXTURE_NOW).toISOString()]);
      for (let cur: string | null = null; ; ) {
        const [{ v }]: { v: string | null }[] = await db.sql(`select public.award_sweep($1, 50) as v`, [cur]);
        if (v === null) break;
        cur = v;
      }
      s = awardRanksAt(s, FIXTURE_NOW);
      for (const id of [...shown(s).keys()].sort()) s = awardFor(s, id, null, FIXTURE_NOW);
      const sqlAwards = await db.sql<{ k: string; runs: string[] }>(
        `select b.user_id || ' ' || b.badge as k, coalesce(array_agg(r.run_id::text order by r.run_id) filter (where r.run_id is not null), '{}') as runs
         from public.badges b left join public.badge_runs r on r.user_id = b.user_id and r.badge = b.badge group by b.user_id, b.badge`,
      );
      sqlAwards.sort((x, y) => (x.k < y.k ? -1 : 1));
      const fakeAwards = (s.badges ?? [])
        .map((b) => ({ k: `${b.userId} ${b.badge}`, runs: b.runs.map((r) => r.runId).sort() }))
        .sort((x, y) => (x.k < y.k ? -1 : 1));
      expect(sqlAwards.map((x) => ({ k: x.k, runs: [...x.runs].sort() }))).toEqual(fakeAwards);
      expect(onGrid30(data(await fakeOf(s).profile(topHandle)))).toBe(true);
      expect(data(await fakeOf(s).profile(banHandle))!.badges.map((b) => b.id)).toContain('first');
    }, 120_000);

    it('the fake and SQL agree on the daily', async () => {
      // Boards and streak facts only: fixture daily runs carry drawn seeds, which neither side reads here.
      const fake = fakeOf(state);
      const today = dailyNumber(utcDate(FIXTURE_NOW), state.dailyEpoch ?? FIXTURE_DAILY_EPOCH);
      const days = Array.from({ length: 11 }, (_, i) => today - 10 + i);
      const sizes: number[] = [];
      for (const day of days) {
        const ranked = dailyRanked(state, day);
        const want = data(await fake.dailyBoard(day, 1));
        expect(want.rows.map((r) => r.runId)).toEqual(ranked.slice(0, PAGE_SIZE).map((r) => r.runId));
        const got = await as(ANON, `select * from public.daily_page($1, $2, $3)`, [day, PAGE_SIZE, 0]);
        expect(got.map(boardRowOf)).toEqual(want.rows);
        for (const r of got) expect(Number(r.total)).toBe(ranked.length);
        sizes.push(ranked.length);
      }
      let owns = 0;
      let heldDays = 0;
      for (const p of state.profiles) {
        const want = dailyStreakFor(state, p.id);
        for (const day of [today - 1, today - 5]) {
          // the streak is the caller's alone: read as the player; anon gets the row and no streak
          const got = await one<{ row: Row | null; streak: Row }>(user(p.id), `select public.daily_me($1, $2) as v`, [day, p.id]);
          expect({ best: got.streak.best, lastDay: got.streak.last_day, lastRun: got.streak.last_run }).toEqual(want);
          expect(data(await fakeOf({ ...state, session: p.id }).dailyMe(day, p.id)).streak).toEqual(want);
          const anon = await one<{ row: Row | null; streak: Row }>(ANON, `select public.daily_me($1, $2) as v`, [day, p.id]);
          expect(anon).toEqual({ row: got.row, streak: { best: 0, last_day: null, last_run: 0 } });
          expect(data(await fakeOf({ ...state, session: null }).dailyMe(day, p.id)).streak).toEqual({ best: 0, lastDay: null, lastRun: 0 });
          const own = data(await fake.dailyMe(day, p.id)).own;
          expect(got.row === null ? null : { row: boardRowOf(got.row), total: Number(got.row.total) }).toEqual(own);
          if (own !== null) owns++;
        }
        const got = await as(user(p.id), `select * from public.daily_days($1, $2, $3)`, [p.id, today - 10, today]);
        const mine = data(await fakeOf({ ...state, session: p.id }).dailyDays(today - 10, today, p.id));
        expect(got.map((r) => ({ day: r.day, rank: r.rank === null ? null : Number(r.rank), total: r.total === null ? null : Number(r.total) }))).toEqual(mine);
        if (mine.some((d) => d.rank === null)) heldDays++;
      }
      // Not vacuous: every past day has a board, a streak of 4 ends yesterday, a held and a hidden daily run.
      expect(sizes.slice(0, 10).every((n) => n > 0)).toBe(true);
      expect(owns).toBeGreaterThan(1);
      expect(heldDays).toBeGreaterThan(0);
      const streaks = state.profiles.map((p) => dailyStreakFor(state, p.id));
      expect(streaks.some((x) => x.lastRun === 4 && x.lastDay === today - 1)).toBe(true);
      const daily = (state.daily ?? []).filter((d) => days.includes(d.day));
      expect(daily.some((d) => d.held)).toBe(true);
      expect(daily.some((d) => state.runs.some((r) => r.userId === d.userId && r.summary.id === d.runId && r.hidden))).toBe(true);
    }, 120_000);

    it('hidden, held and banned never show', async () => {
      const special = [heldRun, hiddenRun, bannedTop];
      for (const period of PERIODS) {
        const rows = await sqlBoard(ANON, GRID30, periodStart(period, new Date(FIXTURE_NOW)), 100, 0);
        expect(rows.length).toBeGreaterThan(0);
        for (const r of special) expect(rows.some((x) => x.run_id === r.summary.id)).toBe(false);
      }
      for (const r of special) {
        const bests = await as(ANON, `select * from public.profile_bests($1)`, [r.userId]);
        expect(bests.some((x) => x.run_id === r.summary.id)).toBe(false);
        expect(await one(ANON, `select public.public_run($1, $2) as v`, [r.userId, r.summary.id])).toBeNull();
      }
      expect(await one(ANON, `select public.profile_page($1) as v`, [banned.handle])).toBeNull();
      expect(await as(ANON, `select * from public.profile_activity($1, '2025-01-01')`, [banned.id])).toEqual([]);
      expect(await as(user(banned.id), `select * from public.profile_recent($1)`, [banned.id])).toEqual([]);

      await db.sql(`update public.runs set held = false where user_id = $1 and id = $2`, [heldRun.userId, heldRun.summary.id]);
      const [top] = await sqlBoard(ANON, GRID30, null, 1, 0);
      expect([top.rank, top.run_id]).toEqual([1, heldRun.summary.id]);
      expect(await one(SERVICE, `select public.top_score('gridshot', 30000) as v`)).toBe(heldRun.summary.score);
      // The server's boardTop (src/server/supabase.ts): board_page's first row, as the service role, is
      // top_score's #1 with the board's size.
      const [first] = await sqlBoard(SERVICE, GRID30, null, 1, 0);
      const players = (await sqlBoard(SERVICE, GRID30, null, 100, 0)).length + (await sqlBoard(SERVICE, GRID30, null, 100, 100)).length;
      expect(players).toBeGreaterThan(100);
      expect(players).toBeLessThan(200);
      expect([first.score, first.total]).toEqual([heldRun.summary.score, players]);
    });

    it('profile_recent shows a held run only to its owner', async () => {
      const owner = heldRun.userId;
      const held = (rows: Row[]) => rows.filter((r) => r.run_id === heldRun.summary.id).map((r) => r.held);
      expect(held(await as(user(owner), `select * from public.profile_recent($1)`, [owner]))).toEqual([true]);
      expect(held(await as(user(byHandle('demo').id), `select * from public.profile_recent($1)`, [owner]))).toEqual([]);
      expect(held(await as(ANON, `select * from public.profile_recent($1)`, [owner]))).toEqual([]);
      const mine = await as(user(owner), `select * from public.profile_recent($1)`, [owner]);
      const fake = fakeOf({ ...state, session: owner });
      expect(mine.map(recentRowOf)).toEqual(data(await fake.recent(owner)));
    });

    it('activity: runs either side of an eastern midnight land on the same days in sql and the fake', async () => {
      // Every instant is before the fixture's clock, so neither side clamps. 2026-03-08 is a 23 hour day in New York
      // (04:59Z is still 7 Mar, 05:00Z the 8th, 2026-03-09T03:59Z still the 8th); 2026-11-01 is a 25 hour one
      // (03:59Z is still 31 Oct, 04:00Z the 1st, 2026-11-02T04:59Z still the 1st); 2026-12-01T04:59Z is 30 Nov.
      const quiet = byHandle('quiet');
      const ats = ['2026-03-08T04:59:00.000Z', '2026-03-08T05:00:00.000Z', '2026-03-09T03:59:00.000Z', '2026-03-09T04:00:00.000Z', '2026-11-01T03:59:00.000Z', '2026-11-01T04:00:00.000Z', '2026-11-02T04:59:00.000Z', '2026-11-02T05:00:00.000Z', '2026-12-01T04:59:00.000Z', '2026-12-01T05:00:00.000Z'];
      const template = state.runs[0];
      const extra = ats.map((at, i) => {
        const id = `00000000-0000-4000-8000-0000000e00${String(i).padStart(2, '0')}`;
        return { ...template, userId: quiet.id, summary: { ...template.summary, id, at } };
      });
      for (const r of extra) {
        await db.sql(
          `insert into public.runs (user_id, id, at, drill, duration_ms, played_ms, score, accuracy, cm360, data)
           values ($1, $2, $3, 'gridshot', 30000, 30000, 1, 1, 30, '{}')`,
          [quiet.id, r.summary.id, r.summary.at],
        );
      }
      const fake = fakeOf({ ...state, runs: [...state.runs, ...extra] });
      const got = await as<{ day: Date; runs: number }>(ANON, `select * from public.profile_activity($1, '2026-03-01')`, [quiet.id]);
      const days = got.map((r) => ({ day: r.day.toISOString().slice(0, 10), runs: r.runs }));
      expect(days).toEqual(data(await fake.activity(quiet.id, '2026-03-01')));
      // Not vacuous: each boundary day holds its run.
      const on = (d: string) => days.find((x) => x.day === d)?.runs ?? 0;
      const base = (d: string) => state.runs.filter((r) => r.userId === quiet.id && easternDay(r.summary.at) === d).length;
      for (const [d, n] of [['2026-03-07', 1], ['2026-03-08', 2], ['2026-03-09', 1], ['2026-10-31', 1], ['2026-11-01', 2], ['2026-11-02', 1], ['2026-11-30', 1], ['2026-12-01', 1]] as const) {
        expect(on(d) - base(d), d).toBe(n);
      }
    });

    it('logs open only for counted runs, to anyone, and clients write none', async () => {
      const fake = fakeOf(state);
      const paths = Object.keys(state.logs);
      const open: string[] = [];
      for (const p of paths) if (data(await fake.log(p)) !== null) open.push(p);
      expect(open.length).toBeGreaterThan(100);

      // Logs of the held, hidden and banned runs, of an unverified run, and an object no run points at.
      const unverified = crypto.randomUUID();
      await db.sql(
        `insert into public.runs (user_id, id, at, drill, duration_ms, played_ms, score, accuracy, cm360, data)
         values ($1, $2, now(), 'gridshot', 30000, 30000, 1, 1, 30, '{}')`,
        [byHandle('demo').id, unverified],
      );
      const closed = [...[heldRun, hiddenRun, bannedTop].map((r) => [r.userId, r.summary.id]), [byHandle('demo').id, unverified]];
      for (const [uid, rid] of closed) {
        await db.sql(`update public.runs set log_path = $1 where user_id = $2 and id = $3`, [`${uid}/${rid}.avl.gz`, uid, rid]);
      }
      const extra = [...closed.map(([uid, rid]) => `${uid}/${rid}.avl.gz`), `${byHandle('demo').id}/nothing.avl.gz`, 'not-a-uuid/x.avl.gz'];
      await db.sql(`insert into storage.objects (bucket_id, name) select 'logs', unnest($1::text[])`, [extra]);

      const visible = async (who: Who) =>
        (await as<{ name: string }>(who, `select name from storage.objects where bucket_id = 'logs'`)).map((r) => r.name).sort();
      expect(await visible(ANON)).toEqual([...open].sort());
      expect(await visible(user(heldRun.userId))).toEqual([...open].sort());

      await db.sql(`update public.runs set held = false where user_id = $1 and id = $2`, [heldRun.userId, heldRun.summary.id]);
      expect(await visible(ANON)).toEqual([...open, `${heldRun.userId}/${heldRun.summary.id}.avl.gz`].sort());

      const owner = byHandle('demo').id;
      await expect(as(user(owner), `insert into storage.objects (bucket_id, name) values ('logs', $1)`, [`${owner}/new.avl.gz`])).rejects.toThrow(RLS);
      await expect(as(ANON, `insert into storage.objects (bucket_id, name) values ('logs', 'x/new.avl.gz')`)).rejects.toThrow(RLS);
      for (const who of [ANON, user(owner)]) {
        expect(await as(who, `update storage.objects set name = name || '.x' returning name`)).toEqual([]);
        expect(await as(who, `delete from storage.objects returning name`)).toEqual([]);
      }
      expect(await db.sql(`select count(*)::int as n from storage.objects`)).toEqual([{ n: paths.length + extra.length }]);
    }, 60_000);
  });

  it('activity buckets by eastern day and clamps a run\'s time to [2026-01-01, now + 1 day]', async () => {
    const u = await db.addUser();
    await db.sql(`insert into public.profiles (id, handle) values ($1, 'clock_test')`, [u]);
    const ats = ['2020-05-05T00:00:00Z', '2026-03-01T23:30:00-05:00', '2026-03-01T00:30:00+02:00', '2026-12-15T03:00:00Z', '3000-01-01T00:00:00Z'];
    for (const at of ats) {
      await db.sql(
        `insert into public.runs (user_id, id, at, drill, duration_ms, played_ms, score, accuracy, cm360, data)
         values ($1, gen_random_uuid(), $2, 'gridshot', 30000, 30000, 1, 1, 30, '{}')`,
        [u, at],
      );
    }
    const [{ tomorrow }] = await db.sql<{ tomorrow: Date }>(`select ((now() + interval '24 hours') at time zone 'America/New_York')::date as tomorrow`);
    const got = await as<{ day: Date; runs: number }>(ANON, `select * from public.profile_activity($1, '2000-01-01')`, [u]);
    expect(got.map((r) => [r.day.toISOString().slice(0, 10), r.runs])).toEqual([
      // The clamp's floor, 2026-01-01T00:00Z, is the evening of 31 Dec in New York.
      ['2025-12-31', 1],
      ['2026-02-28', 1],
      // 23:30 in New York on 1 Mar is already 2 Mar in UTC.
      ['2026-03-01', 1],
      // 03:00Z on 15 Dec is 22:00 on the 14th in New York.
      ['2026-12-14', 1],
      [tomorrow.toISOString().slice(0, 10), 1],
    ]);
    // A player with no profile shows no activity.
    await db.sql(`delete from public.profiles where id = $1`, [u]);
    expect(await as(ANON, `select * from public.profile_activity($1, '2000-01-01')`, [u])).toEqual([]);
  });

  it('board_page holds its limit to 1..100', async () => {
    const ids: string[] = [];
    for (let i = 0; i < 102; i++) ids.push(await db.addUser());
    await db.sql(
      `insert into public.profiles (id, handle) select id, 'p_' || n from unnest($1::uuid[]) with ordinality as x(id, n)`,
      [ids],
    );
    await db.sql(
      `insert into public.runs (user_id, id, at, drill, duration_ms, played_ms, score, accuracy, cm360, data, verified)
       select id, gen_random_uuid(), now(), 'gridshot', 30000, 30000, n, 1, 30, '{}', true from unnest($1::uuid[]) with ordinality as x(id, n)`,
      [ids],
    );
    const count = async (limit: number | null, offset: number | null) => (await sqlBoard(ANON, GRID30, null, limit as number, offset as number)).length;
    expect(await count(1000, 0)).toBe(100);
    expect(await count(0, 0)).toBe(1);
    expect(await count(-5, 0)).toBe(1);
    expect(await count(null, null)).toBe(100);
    expect(await count(100, 100)).toBe(2);
    expect(await count(10, -3)).toBe(10);
    const [first] = await sqlBoard(ANON, GRID30, null, 1, 101);
    expect([first.rank, first.total, first.score]).toEqual([102, 102, 1]);
    // A length that is no board has no board.
    await db.sql(`update public.runs set duration_ms = 45000`);
    expect(await count(100, 0)).toBe(0);
  });

  it('anon can read the public functions and no table', async () => {
    const uid = await db.addUser();
    for (const [text, arg] of PUBLIC_CALLS) await as(ANON, text, arg ? [uid] : []);
    for (const t of ['profiles', 'runs', 'docs', 'submissions', 'reserved_handles', 'ticket_reuses', 'ticket_mints', 'badges', 'badge_runs', 'daily_runs', 'rooms',
      'room_members', 'room_limits', 'room_rounds', 'room_results', 'room_attacks', 'supporter_grants']) {
      await expect(as(ANON, `select * from public.${t}`)).rejects.toThrow(DENIED);
    }
  });

  it('the room member calls are authenticated only', async () => {
    const uid = await db.addUser();
    for (const [text, arg] of MEMBER_CALLS) {
      await expect(as(ANON, text, arg ? [uid] : [])).rejects.toThrow(DENIED);
      await as(user(uid), text, arg ? [uid] : []);
    }
    const fns = await db.sql<{ fn: string; anon: boolean; auth: boolean }>(
      `select p.oid::regprocedure::text as fn,
              has_function_privilege('anon', p.oid, 'execute') as anon,
              has_function_privilege('authenticated', p.oid, 'execute') as auth
       from pg_proc p where p.pronamespace = 'public'::regnamespace and p.proname in ('room_seen', 'room_ready', 'room_watch', 'room_kick',
         'room_make_host', 'room_public', 'room_lock', 'room_leave', 'room_topic_member', 'room_peek', 'room_state', 'room_new_match', 'room_attack', 'room_arcade') order by 1`,
    );
    expect(fns).toEqual(MEMBER_FUNCTIONS.map((fn) => ({ fn, anon: false, auth: true })));
  });

  it('clients cannot call the server functions', async () => {
    const uid = await db.addUser();
    for (const [text, arg] of SERVICE_CALLS) {
      for (const who of [ANON, user(uid)]) await expect(as(who, text, arg ? [uid] : [])).rejects.toThrow(DENIED);
    }
    const fns = await db.sql<{ fn: string; anon: boolean; auth: boolean; service: boolean }>(
      `select p.oid::regprocedure::text as fn,
              has_function_privilege('anon', p.oid, 'execute') as anon,
              has_function_privilege('authenticated', p.oid, 'execute') as auth,
              has_function_privilege('service_role', p.oid, 'execute') as service
       from pg_proc p where p.pronamespace = 'public'::regnamespace`,
    );
    const serviceOnly = fns.filter((f) => f.service && !f.anon && !f.auth && !TRIGGER_FUNCTIONS.includes(f.fn)).map((f) => f.fn).sort();
    expect(serviceOnly).toEqual(SERVICE_FUNCTIONS);
    // The internal functions are closed to every API role; the names above all exist.
    for (const name of [...INTERNAL_FUNCTIONS, ...TRIGGER_FUNCTIONS]) expect(fns.map((f) => f.fn)).toContain(name);
    expect(fns.filter((f) => INTERNAL_FUNCTIONS.includes(f.fn) && (f.anon || f.auth || f.service))).toEqual([]);
    // The server can.
    for (const [text, arg] of SERVICE_CALLS) {
      await as(SERVICE, text, arg ? [uid] : []).catch((e: Error) => expect(e.message).not.toMatch(DENIED));
    }
  });

  describe('submit_guard', () => {
    let u1: string;
    let u2: string;
    beforeEach(async () => {
      u1 = await db.addUser();
      u2 = await db.addUser();
    });
    const guard = (uid: string, ticket: string, run: string) => one<string>(SERVICE, `select public.submit_guard($1, $2, $3) as v`, [uid, ticket, run]);
    const finish = (ticket: string) => as(SERVICE, `select public.submit_finish($1, $2, $3)`, [ticket, '{"status":"verified"}', '{"ua":"x"}']);
    /** Moves every submission, its claim and every recorded reuse `interval` into the past. */
    const age = async (interval: string) => {
      await db.sql(`update public.submissions set at = at - $1::interval, claimed_at = claimed_at - $1::interval`, [interval]);
      await db.sql(`update public.ticket_reuses set at = at - $1::interval`, [interval]);
    };
    const pending = (uid: string, n: number, interval: string) =>
      db.sql(
        `insert into public.submissions (ticket_id, user_id, run_id, at) select gen_random_uuid(), $1, gen_random_uuid(), now() - $3::interval from generate_series(1, $2)`,
        [uid, n, interval],
      );

    it('records a ticket once and answers a retry of the same run', async () => {
      const [t1, r1, r2] = [crypto.randomUUID(), crypto.randomUUID(), crypto.randomUUID()];
      expect(await guard(u1, t1, r1)).toBe('ok');
      await finish(t1);
      expect(await guard(u1, t1, r1)).toBe('done');
      expect(await db.sql(`select outcome, detail from public.submissions`)).toEqual([{ outcome: { status: 'verified' }, detail: { ua: 'x' } }]);
      // The first outcome stays.
      await as(SERVICE, `select public.submit_finish($1, '{"status":"held"}', null)`, [t1]);
      expect(await db.sql(`select outcome from public.submissions`)).toEqual([{ outcome: { status: 'verified' } }]);
      await age('3 seconds');
      expect(await guard(u1, t1, r2)).toBe('ticket_used');
      expect(await guard(u2, t1, r1)).toBe('ticket_used');
      expect(await db.sql(`select count(*)::int as n from public.submissions`)).toEqual([{ n: 1 }]);
    });

    it('a run already submitted under another ticket is refused as a reuse; another player may use the same id', async () => {
      const [t1, t2, r1] = [crypto.randomUUID(), crypto.randomUUID(), crypto.randomUUID()];
      expect(await guard(u1, t1, r1)).toBe('ok');
      await finish(t1);
      await age('3 seconds');
      expect(await guard(u1, t2, r1)).toBe('ticket_used');
      expect(await db.sql(`select count(*)::int as n from public.ticket_reuses where user_id = $1`, [u1])).toEqual([{ n: 1 }]);
      expect(await db.sql(`select count(*)::int as n from public.submissions`)).toEqual([{ n: 1 }]);
      // The first ticket's own retry is unaffected.
      expect(await guard(u1, t1, r1)).toBe('done');
      expect(await guard(u2, t2, r1)).toBe('ok');
    });

    it('a retry of a pending submission goes ahead only once the last claim is 60 seconds old', async () => {
      const [t1, r1] = [crypto.randomUUID(), crypto.randomUUID()];
      expect(await guard(u1, t1, r1)).toBe('ok');
      expect(await guard(u1, t1, r1)).toBe('pending');
      await age('59 seconds');
      expect(await guard(u1, t1, r1)).toBe('pending');
      await age('1 second');
      expect(await guard(u1, t1, r1)).toBe('ok');
      // That retry renewed the claim.
      expect(await guard(u1, t1, r1)).toBe('pending');
      expect(await db.sql(`select count(*)::int as n from public.submissions where claimed_at > now() - interval '5 seconds'`)).toEqual([{ n: 1 }]);
      await finish(t1);
      expect(await guard(u1, t1, r1)).toBe('done');
    });

    it('two retries at once: one goes ahead, the other is told pending', async () => {
      const [t1, r1] = [crypto.randomUUID(), crypto.randomUUID()];
      expect(await guard(u1, t1, r1)).toBe('ok');
      await age('2 minutes');
      const both = await Promise.all([guard(u1, t1, r1), guard(u1, t1, r1)]);
      expect(both.sort()).toEqual(['ok', 'pending']);
    });

    it('holds a player to one submission per 2 seconds, a reused ticket too (pre-flight N17)', async () => {
      const t1 = crypto.randomUUID();
      expect(await guard(u1, t1, crypto.randomUUID())).toBe('ok');
      await age('1 second');
      expect(await guard(u1, crypto.randomUUID(), crypto.randomUUID())).toBe('too_fast');
      expect(await guard(u1, t1, crypto.randomUUID())).toBe('too_fast');
      expect(await guard(u2, crypto.randomUUID(), crypto.randomUUID())).toBe('ok');
      await db.sql(`update public.submissions set at = now() - interval '3 seconds' where user_id = $1`, [u1]);
      expect(await guard(u1, crypto.randomUUID(), crypto.randomUUID())).toBe('ok');
    });

    it('a refused reuse counts toward the rate limits, however spaced', async () => {
      const t1 = crypto.randomUUID();
      expect(await guard(u1, t1, crypto.randomUUID())).toBe('ok');
      await age('1 hour');
      expect(await guard(u1, t1, crypto.randomUUID())).toBe('ticket_used');
      expect(await guard(u1, t1, crypto.randomUUID())).toBe('too_fast');
      expect(await guard(u1, crypto.randomUUID(), crypto.randomUUID())).toBe('too_fast');
      await age('3 seconds');
      expect(await guard(u1, t1, crypto.randomUUID())).toBe('ticket_used');
      expect(await db.sql(`select count(*)::int as n from public.ticket_reuses where user_id = $1`, [u1])).toEqual([{ n: 2 }]);
      // 997 more reuses an hour ago: with the submission and the two above, 1000 in the day.
      await db.sql(`insert into public.ticket_reuses (user_id, at) select $1, now() - interval '1 hour' from generate_series(1, 997)`, [u1]);
      await age('3 seconds');
      expect(await guard(u1, t1, crypto.randomUUID())).toBe('daily_cap');
      expect(await guard(u1, crypto.randomUUID(), crypto.randomUUID())).toBe('daily_cap');
      // Past 24 hours they no longer count, and are pruned.
      await age('24 hours');
      expect(await guard(u1, t1, crypto.randomUUID())).toBe('ticket_used');
      expect(await db.sql(`select count(*)::int as n from public.ticket_reuses where user_id = $1`, [u1])).toEqual([{ n: 1 }]);
    });

    it('holds a player to 1000 submissions a day', async () => {
      await pending(u1, 999, '1 hour');
      expect(await guard(u1, crypto.randomUUID(), crypto.randomUUID())).toBe('ok');
      await age('1 hour');
      expect(await guard(u1, crypto.randomUUID(), crypto.randomUUID())).toBe('daily_cap');
      const [{ ticket_id }] = await db.sql<{ ticket_id: string }>(`select ticket_id from public.submissions limit 1`);
      expect(await guard(u1, ticket_id, crypto.randomUUID())).toBe('daily_cap');
      await age('24 hours');
      expect(await guard(u1, crypto.randomUUID(), crypto.randomUUID())).toBe('ok');
    });

    it('takes a lock on the player for the rest of the transaction', async () => {
      const locks = await db.as(SERVICE, async (q) => {
        await q(`select public.submit_guard($1, $2, $3)`, [u1, crypto.randomUUID(), crypto.randomUUID()]);
        return q<{ n: number }>(`select count(*)::int as n from pg_locks where locktype = 'advisory' and pid = pg_backend_pid()`);
      });
      expect(locks).toEqual([{ n: 1 }]);
    });
  });

  describe('mint_guard', () => {
    let u1: string;
    let u2: string;
    beforeEach(async () => {
      u1 = await db.addUser();
      u2 = await db.addUser();
    });
    const mint = (uid: string, board: Board, count: number) =>
      one<string>(SERVICE, `select public.mint_guard($1, $2, $3, $4) as v`, [uid, board.drill, board.durationMs, count]);
    /** Moves every recorded mint `interval` into the past. */
    const age = (interval: string) => db.sql(`update public.ticket_mints set at = at - $1::interval`, [interval]);
    const minted = async (uid: string) =>
      (await db.sql<{ n: number }>(`select coalesce(sum(count), 0)::int as n from public.ticket_mints where user_id = $1`, [uid]))[0].n;

    it(`grants ${MINTS_BOARD_HOUR_MAX} tickets a board in a rolling hour, other boards and players apart`, async () => {
      // Granted in bulk but a last request through the guard.
      await db.sql(`insert into public.ticket_mints (user_id, drill, duration_ms, count) select $1, 'gridshot', 30000, 1 from generate_series(1, $2::int - 3)`, [u1, MINTS_BOARD_HOUR_MAX]);
      expect(await mint(u1, GRID30, 3)).toBe('ok');
      expect(await mint(u1, GRID30, 1)).toBe('too_fast');
      // A refusal records nothing.
      expect(await minted(u1)).toBe(MINTS_BOARD_HOUR_MAX);
      expect(await mint(u1, GRID60, 3)).toBe('ok');
      expect(await mint(u2, GRID30, 3)).toBe('ok');
      await age('59 minutes');
      expect(await mint(u1, GRID30, 1)).toBe('too_fast');
      await age('1 minute');
      expect(await mint(u1, GRID30, 3)).toBe('ok');
    });

    it('counts the request: one short of the limit leaves room for 1, not 2', async () => {
      await db.sql(`insert into public.ticket_mints (user_id, drill, duration_ms, count) select $1, 'gridshot', 30000, 1 from generate_series(1, $2::int - 1)`, [u1, MINTS_BOARD_HOUR_MAX]);
      expect(await mint(u1, GRID30, 2)).toBe('too_fast');
      expect(await mint(u1, GRID30, 1)).toBe('ok');
    });

    it(`grants ${MINTS_DAY_MAX} tickets a day over every board, and prunes rows past 24 hours`, async () => {
      // Three short of the day's limit in the last day, one every 17 s, so no board's hour is full; and one past the day.
      await db.sql(
        `insert into public.ticket_mints (user_id, drill, duration_ms, count, at)
         select $1::uuid, 'gridshot', 30000, 1, now() - (i * 17 || ' seconds')::interval from generate_series(1, $2::int - 3) i
         union all select $1, 'flicks', 30000, 3, now() - interval '24 hours 1 second'`,
        [u1, MINTS_DAY_MAX],
      );
      expect(await mint(u1, FLICKS60, 3)).toBe('ok');
      expect(await mint(u1, CLUSTERS, 1)).toBe('too_fast');
      expect(await minted(u1)).toBe(MINTS_DAY_MAX);
      await age('22 hours');
      // The rows now past 24 hours are gone, and room is made.
      expect(await mint(u1, CLUSTERS, 3)).toBe('ok');
      expect(await db.sql(`select count(*)::int as n from public.ticket_mints where user_id = $1 and at <= now() - interval '24 hours'`, [u1])).toEqual([
        { n: 0 },
      ]);
    });

    it('takes a lock on the player for the rest of the transaction', async () => {
      const locks = await db.as(SERVICE, async (q) => {
        await q(`select public.mint_guard($1, 'gridshot', 30000, 1)`, [u1]);
        return q<{ n: number }>(`select count(*)::int as n from pg_locks where locktype = 'advisory' and pid = pg_backend_pid()`);
      });
      expect(locks).toEqual([{ n: 1 }]);
    });

    it('refuses a count outside 1..3', async () => {
      await expect(mint(u1, GRID30, 0)).rejects.toThrow(/check constraint/);
      await expect(mint(u1, GRID30, 4)).rejects.toThrow(/check constraint/);
    });
  });

  describe('server_write_run', () => {
    const write = (uid: string, run: Row) => one<boolean>(SERVICE, `select public.server_write_run($1, $2) as v`, [uid, JSON.stringify(run)]);
    const runOf = (id: string, over: Row = {}): Row => ({
      id,
      at: '2026-12-04T10:00:00.000Z',
      drill: 'gridshot',
      duration_ms: 30000,
      played_ms: 30000,
      score: 500,
      accuracy: 0.5,
      cm360: 20,
      data: { score: 500 },
      verified: false,
      held: false,
      log_path: null,
      ...over,
    });
    const stored = (uid: string) =>
      db.sql(`select at, played_ms, score, accuracy, cm360, data, verified, held, hidden, log_path from public.runs where user_id = $1`, [uid]);

    it('never changes a verified row', async () => {
      const uid = await db.addUser();
      const id = crypto.randomUUID();
      expect(await write(uid, runOf(id))).toBe(true);
      const verified = runOf(id, {
        at: '2026-12-04T10:00:05.000Z',
        played_ms: 29000,
        score: 1000,
        accuracy: 0.9,
        cm360: 30,
        data: { score: 1000 },
        verified: true,
        held: true,
        hidden: true,
        log_path: `${uid}/${id}.avl.gz`,
      });
      expect(await write(uid, verified)).toBe(true);
      const want = [
        {
          at: new Date('2026-12-04T10:00:05.000Z'),
          played_ms: 29000,
          score: 1000,
          accuracy: 0.9,
          cm360: 30,
          data: { score: 1000 },
          verified: true,
          held: true,
          hidden: false,
          log_path: `${uid}/${id}.avl.gz`,
        },
      ];
      expect(await stored(uid)).toEqual(want);
      expect(await write(uid, runOf(id, { score: 99999 }))).toBe(false);
      expect(await write(uid, { ...verified, score: 2000 })).toBe(false);
      expect(await stored(uid)).toEqual(want);
    });

    it('writes past the client quotas', async () => {
      const uid = await db.addUser();
      await db.sql(
        `insert into public.runs (user_id, id, at, drill, duration_ms, played_ms, score, accuracy, cm360, data)
         select $1, gen_random_uuid(), now(), 'gridshot', 30000, 30000, 1, 1, 30, '{}' from generate_series(1, 20000)`,
        [uid],
      );
      expect(await write(uid, runOf(crypto.randomUUID(), { verified: true }))).toBe(true);
    });
  });

  it('best_score leaves out held, hidden and unverified runs', async () => {
    const uid = await db.addUser();
    const add = (score: number, at: string, flags: string) =>
      db.sql(
        `insert into public.runs (user_id, id, at, drill, duration_ms, played_ms, score, accuracy, cm360, data, verified, held, hidden)
         values ($1, gen_random_uuid(), $2, 'gridshot', 30000, 30000, $3, 1, 30, '{}', ${flags})`,
        [uid, at, score],
      );
    const best = (since: string | null, drill = 'gridshot') =>
      one<number | null>(SERVICE, `select public.best_score($1, $2, 30000, $3) as v`, [uid, drill, since]);
    expect(await best(null)).toBeNull();
    await add(100, '2026-11-01T00:00:00Z', 'true, false, false');
    await add(200, '2026-12-02T00:00:00Z', 'true, true, false');
    await add(900, '2026-12-02T00:00:00Z', 'true, false, true');
    await add(800, '2026-12-03T00:00:00Z', 'false, false, false');
    // The held 200 counts for nothing: the counted best is 100, and this week has none.
    expect(await best(null)).toBe(100);
    expect(await best('2026-12-02T00:00:00Z')).toBeNull();
    await add(150, '2026-12-02T00:00:00Z', 'true, false, false');
    expect(await best(null)).toBe(150);
    expect(await best('2026-12-02T00:00:00Z')).toBe(150);
    expect(await best('2026-12-02T00:00:01Z')).toBeNull();
    expect(await best(null, 'flicks')).toBeNull();
  });

  describe('prune_submissions', () => {
    it('forgets submissions after 7 days, and those with a detail after 30, a batch at a time', async () => {
      const uid = await db.addUser();
      const add = (daysAgo: number, detail: unknown) =>
        db.sql(`insert into public.submissions (ticket_id, user_id, run_id, at, outcome, detail) values ($1, $2, $1, now() - make_interval(days => $3), '{}', $4)`, [
          crypto.randomUUID(),
          uid,
          daysAgo,
          detail === null ? null : JSON.stringify(detail),
        ]);
      for (const d of [1, 6, 8, 9, 10]) await add(d, null);
      for (const d of [8, 29, 31, 40]) await add(d, { submitted: [1], replayed: [2] });
      const left = async () => (await db.sql<{ d: number; detail: boolean }>(
        `select round(extract(epoch from now() - at) / 86400)::int as d, detail is not null as detail from public.submissions order by at desc`,
      )).map((r) => `${r.d}${r.detail ? 'd' : ''}`);
      expect(await one(SERVICE, `select public.prune_submissions(2) as v`)).toBe(2);
      expect(await one(SERVICE, `select public.prune_submissions(100) as v`)).toBe(3);
      expect(await one(SERVICE, `select public.prune_submissions(100) as v`)).toBe(0);
      expect(await left()).toEqual(['1', '6', '8d', '29d']);
    });
  });

  describe('stale_logs', () => {
    let u1: string;
    let u2: string;
    const T = Date.parse('2026-11-30T00:00:00Z');
    const at = (ms: number) => new Date(ms).toISOString();
    beforeEach(async () => {
      u1 = await db.addUser();
      u2 = await db.addUser();
    });
    /** A run with a stored log; returns its id. */
    const add = async (uid: string, board: Board, score: number, when: number, flags: Partial<Record<'verified' | 'held' | 'hidden', boolean>> = {}) => {
      const id = crypto.randomUUID();
      await db.sql(
        `insert into public.runs (user_id, id, at, drill, duration_ms, played_ms, score, accuracy, cm360, data, verified, held, hidden, log_path)
         values ($1, $2, $3, $4, $5, $5, $6, 1, 30, '{}', $7, $8, $9, $10)`,
        [uid, id, at(when), board.drill, board.durationMs, score, flags.verified ?? true, flags.held ?? false, flags.hidden ?? false, `${uid}/${id}.avl.gz`],
      );
      return id;
    };
    const stale = async (weekStart: number, limit = 100) =>
      (await as<{ user_id: string; run_id: string; log_path: string }>(SERVICE, `select * from public.stale_logs($1, $2)`, [at(weekStart), limit]))
        .map((r) => {
          expect(r.log_path).toBe(`${r.user_id}/${r.run_id}.avl.gz`);
          return r.run_id;
        })
        .sort();

    it('lists the logs of runs that are no best of their player', async () => {
      const allTime = await add(u1, GRID30, 1000, T - 3 * DAY_MS);
      const weekly = await add(u1, GRID30, 900, T + DAY_MS);
      const neither = await add(u1, GRID30, 800, T - DAY_MS);
      const tie = await add(u1, GRID30, 1000, T - 2 * DAY_MS);
      await add(u2, GRID30, 5000, T - 3 * DAY_MS);
      // A held run is no best, and its own log is never stale.
      const held = await add(u1, GRID60, 100, T - 3 * DAY_MS, { held: true });
      const heldBelow = await add(u1, GRID60, 10, T - 5 * DAY_MS, { held: true });
      const belowHeld = await add(u1, GRID60, 50, T - 4 * DAY_MS);
      const heldThisWeek = await add(u1, GRID30, 2000, T + DAY_MS, { held: true });
      const hidden = await add(u1, GRID60, 5000, T - 4 * DAY_MS, { hidden: true });
      const unverified = await add(u1, GRID60, 6000, T - 4 * DAY_MS, { verified: false });
      await db.sql(`insert into public.runs (user_id, id, at, drill, duration_ms, played_ms, score, accuracy, cm360, data, verified)
        values ($1, gen_random_uuid(), now(), 'gridshot', 30000, 30000, 1, 1, 30, '{}', true)`, [u1]);

      const always = [neither, tie, hidden, unverified];
      expect(await stale(T)).toEqual([...always].sort());
      expect(await stale(T + 1.5 * DAY_MS)).toEqual([...always, weekly].sort());
      expect(await stale(T + 3 * DAY_MS)).toEqual([...always, weekly].sort());
      for (const kept of [allTime, belowHeld, held, heldBelow, heldThisWeek]) expect(always.concat(weekly)).not.toContain(kept);
      expect(await stale(T, 2)).toHaveLength(2);
      expect(await stale(T, 0)).toEqual([]);
    });

    it('clear_log_paths clears the listed logs', async () => {
      const a = await add(u1, GRID30, 1, T);
      const b = await add(u1, GRID30, 2, T);
      const c = await add(u2, GRID30, 3, T);
      const refs = [{ user_id: u1, run_id: a }, { user_id: u2, run_id: b }, { user_id: u2, run_id: c }];
      expect(await one(SERVICE, `select public.clear_log_paths($1) as v`, [JSON.stringify(refs)])).toBe(2);
      expect(await db.sql(`select id, log_path is null as cleared from public.runs order by score`)).toEqual([
        { id: a, cleared: true },
        { id: b, cleared: false },
        { id: c, cleared: true },
      ]);
    });
  });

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
    const podiums = await db.sql(`select * from public.season_podiums_at('2027-12-01 05:00:00+00')`);
    const ms = performance.now() - t0;
    expect(podiums).toHaveLength(12 * 3);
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

  it('the logs bucket exists and is private; the avatars bucket is public; the banners bucket is public, 000024 sets it (migration 000023 runs no storage statement)', async () => {
    expect(await db.sql(`select id, name, public, file_size_limit from storage.buckets order by id`)).toEqual([
      { id: 'avatars', name: 'avatars', public: true, file_size_limit: 65536 },
      { id: 'banners', name: 'banners', public: true, file_size_limit: 524288 },
      { id: 'logs', name: 'logs', public: false, file_size_limit: 4194304 },
    ]);
  });
});
