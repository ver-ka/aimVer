// The fake's daily reads against the shared rules: the streak cases (STREAK_CASES, which the SQL also
// runs), the board rule as supabase/tests/daily.test.ts has it, and the fixtures' dailies.

import { describe, expect, it } from 'vitest';
import { RULES_VERSION } from '../../sim';
import { STREAK_CASES, currentStreak, streakOf } from '../../daily/streak';
import { dailyFor, dailyNumber, utcDate } from '../../daily/def';
import { PAGE_SIZE } from '../boards';
import type { Res } from '../backend';
import { FAKE_STATE_KEY } from '../client';
import { FakeBackend } from './backend';
import { dailyRanked, dailyStreakFor } from './daily';
import { FIXTURE_NOW, fixtureState } from './fixtures';
import { FIXTURE_DAILY_EPOCH, emptyState, type FakeRun, type FakeState } from './state';

function storeOf(s: FakeState) {
  const map = new Map<string, string>([[FAKE_STATE_KEY, JSON.stringify(s)]]);
  return { getItem: (k: string) => map.get(k) ?? null, setItem: (k: string, v: string) => void map.set(k, v) };
}

function data<T>(r: Res<T, string>): T {
  if (!r.ok) throw new Error(`expected ok, got ${r.error}`);
  return r.data;
}

let n = 0;
const uid = () => `00000000-0000-4000-8000-${String(++n).padStart(12, '0')}`;

function profile(id: string, banned = false): FakeState['profiles'][number] {
  return {
    id,
    handle: `dp_${id.slice(-6)}`,
    avatarUrl: null,
    bio: '',
    country: null,
    socials: {},
    setup: null,
    finder: null,
    bannerChoice: null,
    createdAt: '2026-11-01T00:00:00.000Z',
    showSetup: true,
    showFinder: true,
    handleChangedAt: null,
    banned,
  };
}

/** A daily run of `userId` on `day` into `s`, as the server stores one: its unverified runs row (hidden when asked) and its verdict (held when asked); its id. */
function daily(s: FakeState, userId: string, day: number, score: number, o: { at?: string; id?: string; held?: boolean; hidden?: boolean; verified?: boolean } = {}): string {
  const id = o.id ?? uid();
  const at = o.at ?? '2026-12-10T12:00:00.000Z';
  const run: FakeRun = {
    userId,
    summary: { id, at, drill: 'gridshot', durationMs: 30000, seed: 1, score, hits: 1, shots: 1, accuracy: 1, mouseId: 'm', mouseName: 'm', dpi: 800, cm360: 30, gameId: null, raw: true, rules: RULES_VERSION },
    verified: o.verified ?? false,
    held: false,
    hidden: o.hidden ?? false,
    logPath: null,
    updatedAt: at,
  };
  s.runs.push(run);
  s.daily = [...(s.daily ?? []), { userId, runId: id, day, at, score, accuracy: 1, cm360: 30, held: o.held ?? false }];
  return id;
}

describe('fake daily', () => {
  it('STREAK_CASES on the fake', () => {
    for (const c of STREAK_CASES) {
      const s = emptyState();
      const me = uid();
      s.profiles.push(profile(me, c.banned === true));
      for (const r of c.runs) daily(s, me, r.day, 1, { held: r.held, hidden: r.hidden });
      expect([c.name, dailyStreakFor(s, me)]).toEqual([c.name, c.want]);
    }
    // A user without a profile has no streak either.
    const s = emptyState();
    const ghost = uid();
    daily(s, ghost, 3, 1);
    expect(dailyStreakFor(s, ghost)).toEqual(streakOf([]));
  });

  it('the fake board equals the rule', () => {
    const s = emptyState();
    const [a, b, c, d, banned, other, hiddenOnly, heldOnly] = Array.from({ length: 8 }, uid);
    const ghost = uid();
    for (const p of [a, b, c, d, other, hiddenOnly, heldOnly]) s.profiles.push(profile(p));
    s.profiles.push(profile(banned, true));
    daily(s, a, 5, 100, { at: '2026-12-10T01:00:00.000Z' });
    const aBest = daily(s, a, 5, 200, { at: '2026-12-10T03:00:00.000Z' });
    daily(s, a, 5, 900, { at: '2026-12-10T04:00:00.000Z', held: true });
    daily(s, a, 5, 800, { at: '2026-12-10T05:00:00.000Z', hidden: true });
    const bBest = daily(s, b, 5, 200, { at: '2026-12-10T02:00:00.000Z' });
    const cRun = daily(s, c, 5, 150, { at: '2026-12-10T06:00:00.000Z', id: '00000000-0000-4000-8000-00000000000a' });
    const dRun = daily(s, d, 5, 150, { at: '2026-12-10T06:00:00.000Z', id: '00000000-0000-4000-8000-00000000000b' });
    daily(s, banned, 5, 1000);
    daily(s, ghost, 5, 1000);
    daily(s, other, 6, 999);
    daily(s, hiddenOnly, 5, 5000, { hidden: true });
    daily(s, heldOnly, 5, 5000, { held: true });
    // A verdict pointing at a verified run (a board run's) never ranks.
    daily(s, other, 5, 7000, { verified: true });

    expect(dailyRanked(s, 5).map((r) => [r.rank, r.userId, r.runId, r.score, r.hasLog])).toEqual([
      [1, b, bBest, 200, false],
      [2, a, aBest, 200, false],
      [3, c, cRun, 150, false],
      [4, d, dRun, 150, false],
    ]);
    expect(dailyRanked(s, 6).map((r) => r.userId)).toEqual([other]);
    expect(dailyRanked(s, 7)).toEqual([]);
  });

  it('the fake reads: dailyBoard pages the rule, dailyMe gives the own row and streak; failing, stalled and reads', async () => {
    const s = emptyState();
    const players = Array.from({ length: PAGE_SIZE + 3 }, uid);
    players.forEach((p, i) => {
      s.profiles.push(profile(p));
      daily(s, p, 9, 1000 - i);
    });
    daily(s, players[0], 8, 1);
    s.reads = {};
    s.session = players[0];
    const b = new FakeBackend(storeOf(s));
    const page2 = data(await b.dailyBoard(9, 2));
    expect(page2.total).toBe(PAGE_SIZE + 3);
    expect(page2.rows.map((r) => r.rank)).toEqual([PAGE_SIZE + 1, PAGE_SIZE + 2, PAGE_SIZE + 3]);
    expect(page2.rows[0]).toMatchObject({ userId: players[PAGE_SIZE], handle: `dp_${players[PAGE_SIZE].slice(-6)}`, avatarUrl: null, country: null, hasLog: false });
    expect(data(await b.dailyBoard(9, 9))).toEqual({ rows: [], total: PAGE_SIZE + 3 });
    expect(await b.dailyBoard(9, 0)).toEqual({ ok: false, error: 'failed' });
    expect(await b.dailyBoard(1.5, 1)).toEqual({ ok: false, error: 'failed' });

    const me = data(await b.dailyMe(9, players[0]));
    expect(me.own).toMatchObject({ row: { rank: 1, userId: players[0], score: 1000 }, total: PAGE_SIZE + 3 });
    expect(me.streak).toEqual({ best: 2, lastDay: 9, lastRun: 2 });
    expect(data(await b.dailyMe(10, players[0]))).toEqual({ own: null, streak: { best: 2, lastDay: 9, lastRun: 2 } });
    expect(data(await b.dailyMe(9, uid()))).toEqual({ own: null, streak: streakOf([]) });
    // the streak is the caller's alone: another player's row stays public, their streak reads as none
    const theirs = data(await b.dailyMe(9, players[1]));
    expect(theirs.own).toMatchObject({ row: { rank: 2, userId: players[1] } });
    expect(theirs.streak).toEqual(streakOf([]));
    s.session = null;
    const out = new FakeBackend(storeOf(s));
    const anon = data(await out.dailyMe(9, players[0]));
    expect(anon.own).toMatchObject({ row: { rank: 1, userId: players[0] } });
    expect(anon.streak).toEqual(streakOf([]));
    expect(b.control.get().reads).toEqual({ dailyBoard: 4, dailyMe: 4 });

    b.control.set({ failing: ['daily', 'dailyBoard', 'dailyMe'] });
    expect(await b.daily()).toEqual({ ok: false, error: 'failed' });
    expect(await b.dailyBoard(9, 1)).toEqual({ ok: false, error: 'failed' });
    expect(await b.dailyMe(9, players[0])).toEqual({ ok: false, error: 'failed' });
    b.control.set({ failing: [], stalled: ['daily', 'dailyBoard', 'dailyMe'] });
    let answered = 0;
    const calls = [b.daily(), b.dailyBoard(9, 1), b.dailyMe(9, players[0])].map((p) => p.then((r) => (answered++, r)));
    await new Promise((r) => setTimeout(r, 80));
    expect(answered).toBe(0);
    b.control.set({ stalled: [] });
    for (const r of await Promise.all(calls)) expect(r.ok).toBe(true);
  });

  it('dailyDays: the signed-in player\'s own played days of a span, each with its rank or none (held); no hidden; none banned; 42 days at most; nothing for another player or signed out', async () => {
    const s = emptyState();
    const [a, b2, banned] = [uid(), uid(), uid()];
    s.profiles.push(profile(a), profile(b2), profile(banned, true));
    daily(s, a, 3, 100);
    daily(s, b2, 3, 200);
    daily(s, a, 4, 50, { held: true });
    daily(s, a, 5, 10, { hidden: true });
    daily(s, a, 6, 70);
    daily(s, a, 6, 90);
    daily(s, a, 9, 1);
    daily(s, a, 60, 5);
    daily(s, banned, 3, 999);
    s.reads = {};
    s.session = a;
    const b = new FakeBackend(storeOf(s));
    expect(data(await b.dailyDays(1, 8, a))).toEqual([
      { day: 3, rank: 2, total: 2 },
      { day: 4, rank: null, total: null },
      { day: 6, rank: 1, total: 1 },
    ]);
    expect(data(await b.dailyDays(1, 100, a)).map((d) => d.day)).toEqual([3, 4, 6, 9]);
    expect(data(await b.dailyDays(20, 100, a)).map((d) => d.day)).toEqual([60]);
    expect(data(await b.dailyDays(8, 1, a))).toEqual([]);
    // another player's days, held ones included, are not the caller's to read
    expect(data(await b.dailyDays(1, 8, b2))).toEqual([]);
    b.control.set({ session: banned });
    expect(data(await b.dailyDays(1, 8, banned))).toEqual([]);
    b.control.set({ session: null });
    expect(data(await b.dailyDays(1, 8, a))).toEqual([]);
    b.control.set({ session: a });
    expect(await b.dailyDays(0, 8, a)).toEqual({ ok: false, error: 'failed' });
    expect(await b.dailyDays(1, 1.5, a)).toEqual({ ok: false, error: 'failed' });
    expect(b.control.get().reads).toEqual({ dailyDays: 9 });
    b.control.set({ failing: ['dailyDays'] });
    expect(await b.dailyDays(1, 8, a)).toEqual({ ok: false, error: 'failed' });
  });

  it('daily answers the fake epoch\'s day, null before day 1, and never depends on DAILY_EPOCH', async () => {
    const now = Date.parse('2026-12-05T12:00:00.000Z');
    const b = new FakeBackend(storeOf({ ...emptyState(), skewMs: now - Date.now() }));
    const today = data(await b.daily())!;
    expect(today).toMatchObject({ ...dailyFor('2026-12-05', FIXTURE_DAILY_EPOCH), number: 35 });
    expect(Number.isInteger(today.seed) && today.seed >= 0 && today.seed < 2 ** 32).toBe(true);
    b.control.set({ dailyEpoch: '2026-12-06' });
    expect(await b.daily()).toEqual({ ok: true, data: null });
    // The fake's numbering is its own epoch's, whatever DAILY_EPOCH says.
    b.control.set({ dailyEpoch: undefined });
    expect(data(await b.daily())!.number).toBe(dailyNumber('2026-12-05', FIXTURE_DAILY_EPOCH));
    b.control.set({ offline: true });
    expect(await b.daily()).toEqual({ ok: false, error: 'offline' });
  });

  it('dailyTickets mint when a held answer is released, as the day is then', async () => {
    const b = new FakeBackend(storeOf(emptyState()));
    await b.signIn('discord');
    data(await b.claimHandle('ticketer'));
    b.control.set({ ticketsHeld: true });
    const pending = b.dailyTickets(2);
    await new Promise((r) => setTimeout(r, 60));
    expect(b.control.get().mints).toEqual([]);
    // The clock moves a day on while the answer is held: the tickets are the new day's.
    b.control.advance(86_400_000);
    const day = dailyNumber(utcDate(Date.now() + b.control.get().skewMs), FIXTURE_DAILY_EPOCH);
    b.control.set({ ticketsHeld: false });
    const tickets = data(await pending);
    expect(tickets).toHaveLength(2);
    for (const t of tickets) expect(t.daily).toBe(day);
    expect(b.control.get().mints).toHaveLength(1);
  });

  it('fixtures have today\'s daily, a streak, a held and a hidden run', async () => {
    const s = fixtureState(FIXTURE_NOW);
    expect(s.dailyEpoch).toBe(FIXTURE_DAILY_EPOCH);
    const today = dailyNumber(utcDate(FIXTURE_NOW), FIXTURE_DAILY_EPOCH);
    const b = new FakeBackend(storeOf({ ...s, skewMs: FIXTURE_NOW - Date.now() }));
    expect(data(await b.daily())?.number).toBe(today);

    const rows = s.daily ?? [];
    const days = new Set(rows.map((d) => d.day));
    expect(Math.min(...days)).toBe(today - 10);
    expect(Math.max(...days)).toBe(today - 1);
    for (let day = today - 10; day < today; day++) expect(dailyRanked(s, day).length).toBeGreaterThan(0);
    // Every verdict's run is stored as a daily run is: unverified, its day's drill, length and twist, played on that day.
    for (const d of rows) {
      const run = s.runs.find((r) => r.userId === d.userId && r.summary.id === d.runId)!;
      const def = dailyFor(utcDate(Date.parse(d.at)), FIXTURE_DAILY_EPOCH)!;
      expect(def.number).toBe(d.day);
      expect(run).toMatchObject({ verified: false, held: false, logPath: null });
      expect(run.summary).toMatchObject({ drill: def.drill, durationMs: def.durationMs, twist: def.twist, daily: d.day, at: d.at, score: d.score, accuracy: d.accuracy, cm360: d.cm360 });
      expect(Date.parse(d.at)).toBeLessThan(FIXTURE_NOW);
    }
    // A 4-day streak ending yesterday; a held verdict; a hidden daily run; a player with two runs on a day.
    const players = [...new Set(rows.map((d) => d.userId))];
    expect(players.some((p) => {
      const st = dailyStreakFor(s, p);
      return st.lastDay === today - 1 && st.lastRun === 4 && currentStreak(st, today) === 4;
    })).toBe(true);
    expect(rows.some((d) => d.held)).toBe(true);
    expect(rows.some((d) => s.runs.some((r) => r.summary.id === d.runId && r.hidden))).toBe(true);
    expect(rows.some((d) => rows.some((e) => e !== d && e.userId === d.userId && e.day === d.day))).toBe(true);
    // None of the named players or the board's special rows' owners plays a daily.
    for (const h of ['demo', 'empty', 'quiet']) expect(players).not.toContain(s.profiles.find((p) => p.handle === h)!.id);
    for (const r of s.runs.filter((x) => x.held || x.hidden || s.profiles.find((p) => p.id === x.userId)!.banned)) {
      if (r.verified) expect(players).not.toContain(r.userId);
    }
    // The fixtures have dailies whatever the clock: a later `now` moves them along.
    const later = fixtureState(FIXTURE_NOW + 3 * 86_400_000);
    expect(Math.max(...(later.daily ?? []).map((d) => d.day))).toBe(today + 2);
  });
});
