import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { dailyFor } from '../../../daily/def';
import { dailyKey, dailySeed } from '../../../daily/seed';
import type { DailyDeps } from '../../../server/store';

let daily: DailyDeps | null = null;
vi.mock('../../../server/env', async (load) => ({ ...(await load<typeof import('../../../server/env')>()), dailyDeps: async () => daily }));
const { GET, dynamic, runtime } = await import('./route');

const EPOCH = '2026-11-01';

beforeEach(async () => {
  vi.useFakeTimers({ toFake: ['Date'] });
  daily = { key: await dailyKey('k'.repeat(32)), epoch: EPOCH };
});

afterEach(() => {
  vi.useRealTimers();
});

const at = async (iso: string) => {
  vi.setSystemTime(Date.parse(iso));
  return GET();
};

describe('GET /api/daily', () => {
  it('runs on Node, never prerendered', () => {
    expect(runtime).toBe('nodejs');
    expect(dynamic).toBe('force-dynamic');
  });

  it("answers today's daily with exactly its keys, cached at the CDN 300 s at noon", async () => {
    const res = await at('2026-12-05T17:00:00.000Z');
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(Object.keys(body).sort()).toEqual(['date', 'drill', 'durationMs', 'number', 'seed', 'twist']);
    expect(body).toEqual({ ...dailyFor('2026-12-05', EPOCH), seed: await dailySeed(daily!.key, '2026-12-05') });
    expect(res.headers.get('cache-control')).toBe('public, max-age=0, s-maxage=300');
  });

  it('the CDN keeps it no later than eastern midnight: 10 s at 23:59:50, 1 s at 23:59:59.5, 60 s at 23:59 (04:59Z)', async () => {
    expect((await at('2026-12-06T04:59:50.000Z')).headers.get('cache-control')).toBe('public, max-age=0, s-maxage=10');
    expect((await at('2026-12-06T04:59:59.500Z')).headers.get('cache-control')).toBe('public, max-age=0, s-maxage=1');
    expect((await at('2026-12-06T04:59:59.999Z')).headers.get('cache-control')).toBe('public, max-age=0, s-maxage=1');
    expect((await at('2026-12-06T04:59:00.000Z')).headers.get('cache-control')).toBe('public, max-age=0, s-maxage=60');
    const next = await at('2026-12-06T05:00:00.000Z');
    expect((await next.json()).number).toBe(36);
    expect(next.headers.get('cache-control')).toBe('public, max-age=0, s-maxage=300');
  });

  it('without the daily secret: 503 unconfigured, never cached', async () => {
    daily = null;
    const res = await at('2026-12-05T17:00:00.000Z');
    expect([res.status, await res.json()]).toEqual([503, { error: 'unconfigured' }]);
    expect(res.headers.get('cache-control')).toBe('no-store');
  });

  it('before day 1: 404 no_daily, never cached', async () => {
    daily = { ...daily!, epoch: '2027-01-01' };
    const res = await at('2026-12-05T17:00:00.000Z');
    expect([res.status, await res.json()]).toEqual([404, { error: 'no_daily' }]);
    expect(res.headers.get('cache-control')).toBe('no-store');
  });
});
