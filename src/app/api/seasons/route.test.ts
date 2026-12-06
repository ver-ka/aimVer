import { beforeEach, describe, expect, it, vi } from 'vitest';

let rows: unknown[] | null = [];
let fails = false;
vi.mock('../../../server/seasons', () => ({
  loadSeasonRows: async () => {
    if (fails) throw new Error('down');
    return rows;
  },
}));
const { GET, SEASONS_CACHE, runtime } = await import('./route');

beforeEach(() => {
  rows = [];
  fails = false;
});

describe('GET /api/seasons', () => {
  it('runs on Node, uncached by Next, and keeps an hour at the CDN', () => {
    expect(runtime).toBe('nodejs');
    expect(SEASONS_CACHE).toBe('public, max-age=0, s-maxage=3600');
  });

  it('answers the rows as JSON, cached an hour at the CDN', async () => {
    rows = [{ month: '2026-12-01', drill: 'gridshot', duration_ms: 30000, rank: 1, user_id: 'u', handle: 'a', avatar_url: null, score: 5 }];
    const res = await GET();
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual(rows);
    expect(res.headers.get('cache-control')).toBe('public, max-age=0, s-maxage=3600');
  });

  it('without keys: 503 unconfigured, never cached', async () => {
    rows = null;
    const res = await GET();
    expect(res.status).toBe(503);
    expect(await res.json()).toEqual({ error: 'unconfigured' });
    expect(res.headers.get('cache-control')).toBe('no-store');
  });

  it('a failed read: 503 failed, never cached', async () => {
    fails = true;
    const res = await GET();
    expect(res.status).toBe(503);
    expect(await res.json()).toEqual({ error: 'failed' });
    expect(res.headers.get('cache-control')).toBe('no-store');
  });
});
