import { afterEach, describe, expect, it, vi } from 'vitest';
import { awardAll } from '../account/fake/badges';
import { FIXTURE_NOW, fixtureState } from '../account/fake/fixtures';
import { FakeServerStore } from '../account/fake/server';
import type { FakeState } from '../account/fake/state';
import { awardDaily, BADGES_BUDGET_MS, SWEEP_BATCH } from './badges';
import type { ServerDeps } from './store';

// After the 2026-12 season ended: the fixtures' December runs are on its podiums.
const NOW = Date.parse('2027-01-02T00:00:00.000Z');

function over(state: { s: FakeState }, now: () => number): { deps: ServerDeps; store: FakeServerStore } {
  const store = new FakeServerStore(
    () => state.s,
    (s) => void (state.s = s),
  );
  return { store, deps: { store, key: {} as CryptoKey, now, seed: () => 1, uuid: () => crypto.randomUUID() } };
}

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe('awardDaily', () => {
  it('awards ranks then sweeps every shown player', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(NOW);
    const start: FakeState = { ...fixtureState(FIXTURE_NOW), badges: [] };
    const state = { s: start };
    const { deps, store } = over(state, () => NOW);
    const sweep = vi.spyOn(store, 'sweepBadges');
    const res = await awardDaily(deps, NOW);
    const want = (awardAll(start, NOW).badges ?? []).map((b) => ({ ...b, backfill: undefined }));
    expect((state.s.badges ?? []).map((b) => ({ ...b, backfill: undefined }))).toEqual(want);
    expect(want.some((b) => b.badge === 'podium')).toBe(true);
    expect(res).toEqual({ awarded: expect.any(Number), swept: 1, done: true });
    expect(res.awarded).toBeGreaterThan(0);
    expect(sweep.mock.calls).toEqual([
      [null, SWEEP_BATCH],
      [expect.any(String), SWEEP_BATCH],
    ]);
  });

  it('stops starting batches past the budget', async () => {
    const state = { s: { ...fixtureState(FIXTURE_NOW), badges: [] } as FakeState };
    let clock = NOW;
    const { deps, store } = over(state, () => clock);
    vi.spyOn(store, 'sweepBadges').mockImplementation(async () => {
      clock = NOW + BADGES_BUDGET_MS;
      return '00000000-0000-4000-8000-000000000001';
    });
    expect(await awardDaily(deps, NOW)).toEqual({ awarded: expect.any(Number), swept: 1, done: false });
    expect(store.sweepBadges).toHaveBeenCalledTimes(1);
  });

  it('starts nothing once the cleanup has spent the budget, so the run fits the host limit', async () => {
    const state = { s: { ...fixtureState(FIXTURE_NOW), badges: [] } as FakeState };
    const { deps, store } = over(state, () => NOW + BADGES_BUDGET_MS);
    const ranks = vi.spyOn(store, 'awardRanks');
    const sweep = vi.spyOn(store, 'sweepBadges');
    expect(await awardDaily(deps, NOW)).toEqual({ awarded: 0, swept: 0, done: false });
    expect(ranks).not.toHaveBeenCalled();
    expect(sweep).not.toHaveBeenCalled();
  });

  it('runs no batch when the rank award spent the budget', async () => {
    const state = { s: { ...fixtureState(FIXTURE_NOW), badges: [] } as FakeState };
    let clock = NOW;
    const { deps, store } = over(state, () => clock);
    vi.spyOn(store, 'awardRanks').mockImplementation(async () => {
      clock = NOW + BADGES_BUDGET_MS;
      return 3;
    });
    const sweep = vi.spyOn(store, 'sweepBadges');
    expect(await awardDaily(deps, NOW)).toEqual({ awarded: 3, swept: 0, done: false });
    expect(sweep).not.toHaveBeenCalled();
  });

  it('a budget under the hosts\' limits: Netlify\'s 30 s scheduled function and the route\'s 60 s', () => {
    expect(BADGES_BUDGET_MS).toBe(25_000);
    expect(SWEEP_BATCH).toBe(500);
  });
});
