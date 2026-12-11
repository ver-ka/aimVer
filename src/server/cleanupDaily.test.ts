import { afterEach, describe, expect, it, vi } from 'vitest';
import { FakeServerStore } from '../account/fake/server';
import { emptyState, type FakeState } from '../account/fake/state';
import type { ServerDeps } from './store';

let deps: ServerDeps | null = null;
vi.mock('./env', async (load) => ({ ...(await load<typeof import('./env')>()), serverDeps: async () => deps }));
const { runDailyCleanup } = await import('./cleanupDaily');

const NOW = Date.parse('2026-12-02T12:00:00.000Z');
let state: FakeState = emptyState();

const fakeStore = () =>
  new FakeServerStore(
    () => state,
    (s) => void (state = s),
  );

function depsOver(store: FakeServerStore): ServerDeps {
  return { store, key: {} as CryptoKey, daily: null, now: () => NOW, seed: () => 1, uuid: () => crypto.randomUUID() };
}

afterEach(() => {
  vi.restoreAllMocks();
  deps = null;
});

describe('runDailyCleanup', () => {
  it('answers 503 unconfigured without the server keys', async () => {
    deps = null;
    const res = await runDailyCleanup();
    expect([res.status, await res.json()]).toEqual([503, { error: 'unconfigured' }]);
  });

  it('answers the counts and logs one cleanup-logs line when configured', async () => {
    state = emptyState();
    deps = depsOver(fakeStore());
    const log = vi.spyOn(console, 'log').mockImplementation(() => {});
    const res = await runDailyCleanup();
    const counts = { removed: 0, failed: 0, avatars: { removed: 0, failed: 0 }, banners: { removed: 0, failed: 0 }, submissions: 0, rooms: { closed: 0, deleted: 0 }, badges: { awarded: 0, swept: 0, done: true, last: null } };
    expect([res.status, await res.json()]).toEqual([200, counts]);
    // The earlier stages' counts first, so a host kill during badges keeps them, then all of them.
    const earlier = { removed: 0, failed: 0, avatars: counts.avatars, banners: counts.banners, submissions: 0, rooms: counts.rooms };
    expect(log.mock.calls).toEqual([
      ['cleanup-logs', JSON.stringify(earlier)],
      ['cleanup-logs', JSON.stringify(counts)],
    ]);
  });

  it('a stage that throws is reported and logged, the stages after it still run, and the answer is 200', async () => {
    state = emptyState();
    const store = fakeStore();
    vi.spyOn(store, 'staleLogs').mockRejectedValue(new Error('down'));
    vi.spyOn(store, 'hiddenAvatars').mockRejectedValue(new Error('down'));
    vi.spyOn(store, 'lapsedBanners').mockRejectedValue(new Error('down'));
    vi.spyOn(store, 'awardRanks').mockRejectedValue(new Error('down'));
    const prune = vi.spyOn(store, 'pruneSubmissions');
    const rooms = vi.spyOn(store, 'roomsCleanup');
    deps = depsOver(store);
    vi.spyOn(console, 'log').mockImplementation(() => {});
    const err = vi.spyOn(console, 'error').mockImplementation(() => {});
    const res = await runDailyCleanup();
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ logs: 'error', avatars: 'error', banners: 'error', submissions: 0, rooms: { closed: 0, deleted: 0 }, badges: 'error' });
    expect(prune).toHaveBeenCalled();
    expect(rooms).toHaveBeenCalled();
    expect(err).toHaveBeenCalledWith('cleanup-logs', 'logs', 'down');
    expect(err).toHaveBeenCalledWith('cleanup-logs', 'avatars', 'down');
    expect(err).toHaveBeenCalledWith('cleanup-logs', 'banners', 'down');
    expect(err).toHaveBeenCalledWith('cleanup-logs', 'badges', 'down');
  });
});

describe('runDailyCleanup badges stage', () => {
  it('runs last: an earlier stage that throws leaves it answering', async () => {
    state = emptyState();
    const store = fakeStore();
    vi.spyOn(store, 'staleLogs').mockRejectedValue(new Error('down'));
    deps = depsOver(store);
    vi.spyOn(console, 'log').mockImplementation(() => {});
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const ranks = vi.spyOn(store, 'awardRanks');
    const res = await runDailyCleanup();
    expect((await res.json()).badges).toEqual({ awarded: 0, swept: 0, done: true, last: null });
    expect(ranks).toHaveBeenCalledWith(NOW);
  });
});

describe('runDailyCleanup logging', () => {
  it('logs the earlier stages before the badges stage starts', async () => {
    state = emptyState();
    const store = fakeStore();
    deps = depsOver(store);
    const log = vi.spyOn(console, 'log').mockImplementation(() => {});
    let before: unknown[][] = [];
    vi.spyOn(store, 'awardRanks').mockImplementation(async () => {
      before = log.mock.calls.map((c) => [...c]);
      return 0;
    });
    await runDailyCleanup();
    expect(before).toEqual([['cleanup-logs', JSON.stringify({ removed: 0, failed: 0, avatars: { removed: 0, failed: 0 }, banners: { removed: 0, failed: 0 }, submissions: 0, rooms: { closed: 0, deleted: 0 } })]]);
  });

  it('the rooms stage closes idle rooms and deletes old closed ones, after submissions and before badges, and its count is answered and logged', async () => {
    state = emptyState();
    const room = (id: string, touchedAt: number, closedAt: number | null) => ({
      id,
      code: id.slice(0, 4).toUpperCase(),
      host: null,
      public: false,
      locked: false,
      settings: {} as never,
      match: 1,
      createdAt: touchedAt,
      touchedAt,
      closedAt,
      members: [],
      rounds: [],
      results: [],
    });
    const HOUR = 3_600_000;
    state.rooms = [room('aaaa', NOW - 7 * HOUR, null), room('bbbb', NOW - HOUR, null), room('cccc', NOW - 30 * HOUR, NOW - 25 * HOUR)];
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(NOW);
    try {
      const store = fakeStore();
      const order: string[] = [];
      const lapsed = store.lapsedBanners.bind(store);
      vi.spyOn(store, 'lapsedBanners').mockImplementation(async (before, limit) => (order.push('banners'), lapsed(before, limit)));
      vi.spyOn(store, 'pruneSubmissions').mockImplementation(async () => (order.push('submissions'), 0));
      const rooms = store.roomsCleanup.bind(store);
      vi.spyOn(store, 'roomsCleanup').mockImplementation(async () => (order.push('rooms'), rooms()));
      vi.spyOn(store, 'awardRanks').mockImplementation(async () => (order.push('badges'), 0));
      deps = depsOver(store);
      const log = vi.spyOn(console, 'log').mockImplementation(() => {});
      const res = await runDailyCleanup();
      const body = await res.json();
      expect(body.rooms).toEqual({ closed: 1, deleted: 1 });
      expect(order).toEqual(['banners', 'submissions', 'rooms', 'badges']);
      expect(state.rooms.map((r) => [r.id, r.closedAt !== null])).toEqual([
        ['aaaa', true],
        ['bbbb', false],
      ]);
      expect(log).toHaveBeenCalledWith('cleanup-logs', JSON.stringify(body));
    } finally {
      vi.useRealTimers();
    }
  });

  it('a rooms stage that throws is reported as error and logged, the others still answered', async () => {
    state = emptyState();
    const store = fakeStore();
    vi.spyOn(store, 'roomsCleanup').mockRejectedValue(new Error('down'));
    const prune = vi.spyOn(store, 'pruneSubmissions');
    deps = depsOver(store);
    vi.spyOn(console, 'log').mockImplementation(() => {});
    const err = vi.spyOn(console, 'error').mockImplementation(() => {});
    const res = await runDailyCleanup();
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ removed: 0, failed: 0, avatars: { removed: 0, failed: 0 }, banners: { removed: 0, failed: 0 }, submissions: 0, rooms: 'error', badges: { awarded: 0, swept: 0, done: true, last: null } });
    expect(prune).toHaveBeenCalled();
    expect(err).toHaveBeenCalledWith('cleanup-logs', 'rooms', 'down');
  });
});
