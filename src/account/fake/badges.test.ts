import { describe, expect, it } from 'vitest';
import { RULES_VERSION } from '../../sim';
import type { RunSummary } from '../../store';
import type { Res } from '../backend';
import { badgesDue, rankAwards, ruleRunOf } from '../badgeRules';
import { BOARDS, type Board } from '../boards';
import { awardAll, awardFor, awardRanksAt, banPlayer, grantFakeSupporter, hideRun, liveBadges } from './badges';
import { FakeBackend } from './backend';
import { FAKE_STATE_KEY } from '../client';
import { FIXTURE_NOW, fixtureState } from './fixtures';
import { counted, emptyState, ranked, shown, type FakeRun, type FakeState } from './state';

const GRID30: Board = { drill: 'gridshot', durationMs: 30000 };
const GRID60: Board = { drill: 'gridshot', durationMs: 60000 };
const NOW = Date.parse('2026-12-10T12:00:00.000Z');
const BETA = '2026-06-01T00:00:00.000Z';
const AFTER_BETA = '2027-02-01T00:00:00.000Z';

let ids = 0;
const uid = () => `00000000-0000-4000-8000-${String(++ids).padStart(12, '0')}`;

const emptyProfile = (id: string, handle: string): FakeState['profiles'][number] => ({
  id,
  handle,
  avatarUrl: null,
  bio: '',
  country: null,
  socials: {},
  setup: null,
  finder: null,
  createdAt: '2026-11-01T00:00:00.000Z',
  showSetup: true,
  showFinder: true,
  handleChangedAt: null,
  banned: false,
});

function runOf(userId: string, board: Board, over: Partial<RunSummary> = {}, flags: Partial<FakeRun> = {}): FakeRun {
  const summary: RunSummary = {
    id: uid(),
    at: '2026-12-05T10:00:00.000Z',
    drill: board.drill,
    durationMs: board.durationMs,
    seed: 1,
    score: 100,
    hits: 10,
    shots: 12,
    accuracy: 10 / 12,
    mouseId: 'mouse-1',
    mouseName: 'mouse',
    dpi: 800,
    cm360: 30,
    gameId: null,
    raw: true,
    rules: RULES_VERSION,
    ...over,
  };
  return { userId, summary, verified: true, held: false, hidden: false, logPath: null, updatedAt: summary.at, ...flags };
}

/** A state of these players (created at `createdAt`, none banned) and runs. */
function stateOf(players: readonly string[], runs: readonly FakeRun[], createdAt = BETA): FakeState {
  return {
    ...emptyState(),
    users: players.map((id) => ({ id, avatarUrl: null })),
    profiles: players.map((id, i) => ({
      id,
      handle: `p_${i}`,
      avatarUrl: null,
      bio: '',
      country: null,
      socials: {},
      setup: null,
      finder: null,
      createdAt,
      showSetup: true,
      showFinder: true,
      handleChangedAt: null,
      banned: false,
    })),
    runs: [...runs],
  };
}

/** badge → its run ids, sorted, for one player. */
function data<T>(r: Res<T, string>): T {
  if (!r.ok) throw new Error(`expected ok, got ${r.error}`);
  return r.data;
}

const held = (s: FakeState, userId: string) =>
  Object.fromEntries(liveBadges(s, userId).map((b) => [b.badge, b.runs.map((r) => r.runId).sort()]));

describe('fake badges', () => {
  it('awardFor equals badgesDue plus rankAwards', () => {
    const base = { ...fixtureState(FIXTURE_NOW), badges: [] };
    const live = counted(base);
    let checked = 0;
    for (const board of [GRID30, GRID60, BOARDS[BOARDS.length - 1]]) {
      for (const r of ranked(live, board, null).slice(0, 12)) {
        const p = shown(base).get(r.userId)!;
        const got = awardFor(base, r.userId, { runId: r.runId, rank: r.rank }, FIXTURE_NOW);
        const want = new Map<string, string[]>();
        for (const a of [...badgesDue(p.createdAt, base.runs.filter((x) => x.userId === r.userId).map(ruleRunOf)), ...rankAwards(r.rank, board, r.runId)]) {
          want.set(a.badge, [...new Set([...(want.get(a.badge) ?? []), ...a.runs.map((x) => x.runId)])].sort());
        }
        expect(held(got, r.userId)).toEqual(Object.fromEntries(want));
        // Only this player's, each at the call's time and not backfilled.
        expect(new Set((got.badges ?? []).map((b) => b.userId))).toEqual(new Set([r.userId]));
        for (const b of got.badges ?? []) expect(b).toMatchObject({ at: new Date(FIXTURE_NOW).toISOString(), backfill: false });
        checked++;
      }
    }
    expect(checked).toBe(36);

    // A place that does not count gives no rank badge: past 1, another player's run, a held, hidden or unverified run, off the boards.
    const [a, b] = [uid(), uid()];
    const mine = runOf(a, GRID30);
    const runs = [mine, runOf(b, GRID30), runOf(a, GRID30, {}, { held: true }), runOf(a, GRID30, {}, { hidden: true }), runOf(a, GRID30, {}, { verified: false }), runOf(a, { drill: 'gridshot', durationMs: 45000 })];
    const s = stateOf([a, b], runs, AFTER_BETA);
    expect(Object.keys(held(awardFor(s, a, { runId: mine.summary.id, rank: 1 }, NOW), a))).toEqual(['first']);
    expect(held(awardFor(s, a, { runId: mine.summary.id, rank: 2 }, NOW), a)).toEqual({});
    for (const r of runs.slice(1)) expect(held(awardFor(s, a, { runId: r.summary.id, rank: 1 }, NOW), a)).toEqual({});
    // Nothing for a banned player, or a user without a profile.
    const banned: FakeState = { ...s, profiles: s.profiles.map((p) => (p.id === a ? { ...p, banned: true } : p)) };
    expect(awardFor(banned, a, { runId: mine.summary.id, rank: 1 }, NOW).badges ?? []).toEqual([]);
    expect(awardFor(s, uid(), null, NOW).badges ?? []).toEqual([]);
  });

  it('kept forever', () => {
    const [a, b] = [uid(), uid()];
    const ra = runOf(a, GRID30, { score: 500 });
    let s = awardRanksAt(stateOf([a, b], [ra]), NOW);
    const first = liveBadges(s, a).find((x) => x.badge === 'first')!;
    expect(first.at).toBe(new Date(NOW).toISOString());
    // b passes a: a keeps first, with its time and its run; b gets first too.
    s = { ...s, runs: [...s.runs, runOf(b, GRID30, { score: 600 })] };
    s = awardRanksAt(s, NOW + 1000);
    s = awardFor(s, a, null, NOW + 2000);
    expect(liveBadges(s, a).find((x) => x.badge === 'first')).toEqual(first);
    expect(Object.keys(held(s, b))).toEqual(['first']);
  });

  it('liveBadges drops run-bound awards whose runs are all hidden, and everything of a banned player', () => {
    const [a, b] = [uid(), uid()];
    // a: #1 on gridshot 30 s (r1) and on gridshot 60 s (r2), and a perfect run (r3) on gridshot 60 s.
    const r1 = runOf(a, GRID30, { score: 900 });
    const r2 = runOf(a, GRID60, { score: 900 });
    const r3 = runOf(a, GRID60, { score: 50, accuracy: 1, hits: 5, shots: 5 }, { consistency: 95 });
    const s0 = stateOf([a, b], [r1, r2, r3, runOf(b, GRID60, { score: 800 })]);
    let s = awardFor(awardRanksAt(s0, NOW), a, null, NOW);
    expect(held(s, a)).toEqual({
      first: [r1.summary.id, r2.summary.id].sort(),
      perfect: [r3.summary.id],
      beta: [],
    });
    // In rarity order.
    expect(liveBadges(s, a).map((x) => x.badge)).toEqual(['first', 'perfect', 'beta']);

    const hide = (st: FakeState, r: FakeRun, hidden = true): FakeState => ({ ...st, runs: st.runs.map((x) => (x.summary.id === r.summary.id ? { ...x, hidden } : x)) });
    // r1 hidden: first keeps r2.
    s = hide(s, r1);
    expect(held(s, a)).toEqual({ first: [r2.summary.id], perfect: [r3.summary.id], beta: [] });
    // r2 and r3 hidden too: no run-bound badge is left; beta stays.
    s = hide(hide(s, r2), r3);
    expect(held(s, a)).toEqual({ beta: [] });

    // An award first prunes what a hide revoked, as the triggers delete it: unhidden, nothing comes back
    // until it is earned again, at the new time.
    s = awardFor(s, b, null, NOW + 1000);
    s = hide(s, r1, false);
    expect(held(s, a)).toEqual({ beta: [] });
    s = awardRanksAt(s, NOW + 2000);
    expect(liveBadges(s, a).find((x) => x.badge === 'first')?.at).toBe(new Date(NOW + 2000).toISOString());

    // Banned: nothing shows; the award prunes the run-bound ones and keeps the rest.
    const ban = (st: FakeState, banned: boolean): FakeState => ({ ...st, profiles: st.profiles.map((p) => (p.id === a ? { ...p, banned } : p)) });
    s = ban(s, true);
    expect(liveBadges(s, a)).toEqual([]);
    s = ban(awardFor(s, b, null, NOW + 3000), false);
    expect(held(s, a)).toEqual({ beta: [] });
  });

  it('a hide or a ban revokes at once, as the triggers do: unhidden or unbanned with no award between, nothing comes back', async () => {
    const [a, b] = [uid(), uid()];
    const r1 = runOf(a, GRID30, { score: 900 });
    const s0 = awardFor(awardRanksAt(stateOf([a, b], [r1, runOf(b, GRID30)]), NOW), a, null, NOW);
    expect(Object.keys(held(s0, a))).toEqual(['first', 'beta']);
    expect(Object.keys(held(hideRun(hideRun(s0, a, r1.summary.id), a, r1.summary.id, false), a))).toEqual(['beta']);
    expect(Object.keys(held(banPlayer(banPlayer(s0, a), a, false), a))).toEqual(['beta']);
    // The fake backend: a hide set through its control, then cleared.
    const map = new Map([[FAKE_STATE_KEY, JSON.stringify(s0)]]);
    const fake = new FakeBackend({ getItem: (k) => map.get(k) ?? null, setItem: (k, v) => void map.set(k, v) });
    const hidden = (h: boolean) => fake.control.get().runs.map((r) => (r.summary.id === r1.summary.id ? { ...r, hidden: h } : r));
    fake.control.set({ runs: hidden(true) });
    fake.control.set({ runs: hidden(false) });
    expect(data(await fake.profile('p_0'))!.badges.map((x) => x.id)).toEqual(['beta']);
    // a badge is opt-in: nobody picked, so the row shows none
    expect(data(await fake.board(GRID30, null, 1)).rows.find((r) => r.userId === a)!.badge).toBeNull();
  });

  it('awardAll on the fixtures gives beta and first to someone', () => {
    const state = fixtureState(FIXTURE_NOW);
    // fixtureState ends with it, as the migration's backfill does.
    expect(awardAll({ ...state, badges: [] }, FIXTURE_NOW).badges).toEqual(state.badges);
    const all = state.badges ?? [];
    const kinds = new Set(all.map((b) => b.badge));
    for (const k of ['beta', 'first']) expect(kinds).toContain(k);
    for (const b of all) expect(b).toMatchObject({ at: new Date(FIXTURE_NOW).toISOString(), backfill: true });
    // Each board's #1 holds first through their best run there, and the banned player holds nothing.
    for (const board of BOARDS) {
      const top = ranked(counted(state), board, null)[0];
      expect(all.some((b) => b.userId === top.userId && b.badge === 'first' && b.runs.some((r) => r.runId === top.runId))).toBe(true);
    }
    const banned = state.profiles.find((p) => p.banned)!;
    expect(all.filter((b) => b.userId === banned.id)).toEqual([]);
    // Equal to an award of the ranks and then of each shown player, in id order.
    let s: FakeState = awardRanksAt({ ...state, badges: [] }, FIXTURE_NOW);
    for (const id of [...shown(s).keys()].sort()) s = awardFor(s, id, null, FIXTURE_NOW);
    expect((s.badges ?? []).map((b) => ({ ...b, backfill: true }))).toEqual(state.badges);
  });

  it('awardRanksAt gives podium only for ended months', () => {
    const ps = [uid(), uid(), uid(), uid(), uid()];
    const dec = [400, 300, 200, 100].map((score, i) => runOf(ps[i], GRID30, { score, at: `2026-12-1${i}T10:00:00.000Z` }));
    const jan = runOf(ps[4], GRID30, { score: 900, at: '2027-01-05T10:00:00.000Z' });
    const s = stateOf(ps, [...dec, jan], AFTER_BETA);
    const podiums = (st: FakeState) =>
      (st.badges ?? [])
        .filter((b) => b.badge === 'podium')
        .map((b) => [b.userId, b.runs.map((r) => r.runId)])
        .sort();
    expect(podiums(awardRanksAt(s, Date.parse('2026-12-31T23:59:59.000Z')))).toEqual([]);
    const after = awardRanksAt(s, Date.parse('2027-01-01T00:00:00.000Z'));
    expect(podiums(after)).toEqual([0, 1, 2].map((i) => [ps[i], [dec[i].summary.id]]).sort());
    // January has not ended: ps[4] holds first, no podium.
    expect(Object.keys(held(after, ps[4]))).toEqual(['first']);
    expect(podiums(awardRanksAt(s, Date.parse('2027-02-01T00:00:00.000Z')))).toEqual([...[0, 1, 2].map((i) => [ps[i], [dec[i].summary.id]]), [ps[4], [jan.summary.id]]].sort());
  });

  it('grantFakeSupporter stacks time from the end or from now, adds months, and gives the badge at 1 month to a player who is not banned', () => {
    const [a, b, ghost] = [uid(), uid(), uid()];
    const profile = (id: string, handle: string, banned = false) => ({ ...emptyProfile(id, handle), banned });
    const base: FakeState = { ...emptyState(), skewMs: NOW - Date.now(), profiles: [profile(a, 'grant_a'), profile(b, 'grant_b', true)] };
    const DAY = 86_400_000;
    const at = (s: FakeState, id: string) => Date.parse(s.profiles.find((p) => p.id === id)!.supporterUntil!);
    const near = (got: number, want: number) => expect(Math.abs(got - want)).toBeLessThan(5000);

    // A 0 month comp: time, no badge.
    let s = grantFakeSupporter(base, a, 7, 0);
    near(at(s, a), NOW + 7 * DAY);
    expect(s.profiles.find((p) => p.id === a)!.supporterMonths).toBe(0);
    expect(s.badges ?? []).toEqual([]);
    // A month more stacks from the end, and gives the badge once.
    s = grantFakeSupporter(grantFakeSupporter(s, a, 30, 1), a, 30, 1);
    near(at(s, a), NOW + 67 * DAY);
    expect(s.profiles.find((p) => p.id === a)!.supporterMonths).toBe(2);
    expect((s.badges ?? []).filter((x) => x.userId === a).map((x) => x.badge)).toEqual(['supporter']);
    // Lapsed: the next grant starts from now.
    s = { ...s, profiles: s.profiles.map((p) => (p.id === a ? { ...p, supporterUntil: new Date(NOW - 5 * DAY).toISOString() } : p)) };
    near(at(grantFakeSupporter(s, a, 30, 1), a), NOW + 30 * DAY);
    // Banned: the time, no badge. No profile: nothing.
    s = grantFakeSupporter(s, b, 30, 1);
    near(at(s, b), NOW + 30 * DAY);
    expect((s.badges ?? []).filter((x) => x.userId === b)).toEqual([]);
    expect(grantFakeSupporter(s, ghost, 30, 1)).toBe(s);
  });
});
