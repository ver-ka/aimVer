import { afterEach, describe, expect, it, vi } from 'vitest';
import { awardAll } from '../account/fake/badges';
import { FIXTURE_NOW, fixtureState } from '../account/fake/fixtures';
import { FakeServerStore } from '../account/fake/server';
import { shown, type FakeState } from '../account/fake/state';
import { awardDaily, BADGES_BUDGET_MS, SWEEP_BATCH } from './badges';
import type { ServerDeps } from './store';

// After the 2026-12 season ended: the fixtures' December runs are on its podiums.
const NOW = Date.parse('2027-01-02T00:00:00.000Z');
const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;

function over(state: { s: FakeState }, now: () => number, uuid = () => id(0)): { deps: ServerDeps; store: FakeServerStore } {
  const store = new FakeServerStore(
    () => state.s,
    (s) => void (state.s = s),
  );
  return { store, deps: { store, key: {} as CryptoKey, daily: null, now, seed: () => 1, uuid } };
}

const fixtures = (): { s: FakeState } => ({ s: { ...fixtureState(FIXTURE_NOW), badges: [] } });

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe('awardDaily', () => {
  it('awards ranks then sweeps every shown player, from a random one round to it', async () => {
    // The fake's sweepBadges stamps its awards on its own clock (Date.now() + skewMs), not deps.now(),
    // so the system time is set to NOW for its awards to match awardAll's.
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(NOW);
    const state = fixtures();
    const start = state.s;
    const players = [...shown(start).keys()].sort();
    // A start inside the list: the sweep goes to the end, then wraps to the first player.
    const from = players[Math.floor(players.length / 2)];
    const { deps, store } = over(state, () => NOW, () => from);
    const sweep = vi.spyOn(store, 'sweepBadges');
    const res = await awardDaily(deps, NOW);
    const want = (awardAll(start, NOW).badges ?? []).map((b) => ({ ...b, backfill: undefined }));
    const got = (state.s.badges ?? []).map((b) => ({ ...b, backfill: undefined }));
    expect(new Set(got.map((b) => JSON.stringify(b)))).toEqual(new Set(want.map((b) => JSON.stringify(b))));
    expect(got).toHaveLength(want.length);
    expect(want.some((b) => b.badge === 'podium')).toBe(true);
    expect(res).toEqual({ awarded: expect.any(Number), swept: 2, done: true, last: null });
    expect(res.awarded).toBeGreaterThan(0);
    expect(sweep.mock.calls).toEqual([
      [from, SWEEP_BATCH],
      [players.at(-1), SWEEP_BATCH],
      [null, SWEEP_BATCH],
    ]);
  });

  it('wraps once and stops at the first batch that reaches its start', async () => {
    const state = fixtures();
    const { deps, store } = over(state, () => NOW, () => id(50));
    const answers = [null, id(20), id(40), id(60)];
    const sweep = vi.spyOn(store, 'sweepBadges').mockImplementation(async () => answers.shift() ?? null);
    expect(await awardDaily(deps, NOW)).toEqual({ awarded: expect.any(Number), swept: 3, done: true, last: null });
    expect(sweep.mock.calls.map(([after]) => after)).toEqual([id(50), null, id(20), id(40)]);
  });

  it('stops starting batches past the budget and logs where it got to', async () => {
    const state = fixtures();
    let clock = NOW;
    const { deps, store } = over(state, () => clock);
    vi.spyOn(store, 'sweepBadges').mockImplementation(async () => {
      clock = NOW + BADGES_BUDGET_MS;
      return id(1);
    });
    const log = vi.spyOn(console, 'log').mockImplementation(() => {});
    expect(await awardDaily(deps, NOW)).toEqual({ awarded: expect.any(Number), swept: 1, done: false, last: id(1) });
    expect(store.sweepBadges).toHaveBeenCalledTimes(1);
    expect(log).toHaveBeenCalledWith('cleanup-logs', 'badges stopped at', id(1));
  });

  it('starts nothing once the cleanup has spent the budget', async () => {
    const state = fixtures();
    const { deps, store } = over(state, () => NOW + BADGES_BUDGET_MS);
    const ranks = vi.spyOn(store, 'awardRanks');
    const sweep = vi.spyOn(store, 'sweepBadges');
    vi.spyOn(console, 'log').mockImplementation(() => {});
    expect(await awardDaily(deps, NOW)).toEqual({ awarded: 0, swept: 0, done: false, last: null });
    expect(ranks).not.toHaveBeenCalled();
    expect(sweep).not.toHaveBeenCalled();
  });

  it('a rank award that never answers is given up at the budget', async () => {
    vi.useFakeTimers();
    const state = fixtures();
    const started = Date.now();
    const { deps, store } = over(state, () => Date.now());
    vi.spyOn(store, 'awardRanks').mockReturnValue(new Promise(() => {}));
    const sweep = vi.spyOn(store, 'sweepBadges');
    vi.spyOn(console, 'log').mockImplementation(() => {});
    const err = vi.spyOn(console, 'error').mockImplementation(() => {});
    let res: unknown = 'pending';
    void awardDaily(deps, started).then((r) => (res = r));
    await vi.advanceTimersByTimeAsync(BADGES_BUDGET_MS - 1);
    expect(res).toBe('pending');
    await vi.advanceTimersByTimeAsync(1);
    expect(res).toEqual({ awarded: 0, swept: 0, done: false, last: null });
    expect(sweep).not.toHaveBeenCalled();
    expect(err).toHaveBeenCalledWith('cleanup-logs', 'badges', 'timeout');
    expect(vi.getTimerCount()).toBe(0);
  });

  it('a batch that never answers is given up at what is left of the budget; one that answers clears its timer', async () => {
    vi.useFakeTimers();
    const state = fixtures();
    const started = Date.now();
    const { deps, store } = over(state, () => Date.now());
    vi.spyOn(store, 'awardRanks').mockResolvedValue(2);
    let calls = 0;
    vi.spyOn(store, 'sweepBadges').mockImplementation(() => (++calls === 1 ? Promise.resolve(id(7)) : new Promise(() => {})));
    vi.spyOn(console, 'log').mockImplementation(() => {});
    vi.spyOn(console, 'error').mockImplementation(() => {});
    await vi.advanceTimersByTimeAsync(10_000);
    let res: unknown = 'pending';
    void awardDaily(deps, started).then((r) => (res = r));
    await vi.advanceTimersByTimeAsync(BADGES_BUDGET_MS - 10_000);
    expect(res).toEqual({ awarded: 2, swept: 1, done: false, last: id(7) });
    expect(vi.getTimerCount()).toBe(0);
  });

  it('a call that throws in time throws; one that throws after its timeout is logged, not unhandled', async () => {
    const state = fixtures();
    const { deps, store } = over(state, () => NOW);
    vi.spyOn(store, 'awardRanks').mockRejectedValue(new Error('down'));
    await expect(awardDaily(deps, NOW)).rejects.toThrow('down');

    vi.useFakeTimers();
    const started = Date.now();
    const late = over(fixtures(), () => Date.now());
    let fail: (e: Error) => void = () => {};
    vi.spyOn(late.store, 'awardRanks').mockReturnValue(new Promise((_, reject) => (fail = reject)));
    vi.spyOn(console, 'log').mockImplementation(() => {});
    const err = vi.spyOn(console, 'error').mockImplementation(() => {});
    const res = awardDaily(late.deps, started);
    await vi.advanceTimersByTimeAsync(BADGES_BUDGET_MS);
    expect(await res).toEqual({ awarded: 0, swept: 0, done: false, last: null });
    fail(new Error('late'));
    await vi.advanceTimersByTimeAsync(0);
    expect(err).toHaveBeenCalledWith('cleanup-logs', 'badges', 'late');
  });
});
