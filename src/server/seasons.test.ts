import { afterEach, describe, expect, it, vi } from 'vitest';
import { loadSeasonRows } from './seasons';

const URL_ = 'https://seasons-test.supabase.co';
const KEY = 'sb_publishable_seasons';
const ROW = { month: '2026-12-01', drill: 'gridshot', duration_ms: 30000, rank: 1, user_id: '11111111-1111-4111-8111-111111111111', handle: 'a', avatar_url: null, score: 5 };

function network(answer: () => { status: number; body: unknown }) {
  const sent: { method: string; path: string; apikey: string | null; auth: string | null }[] = [];
  vi.stubGlobal('fetch', async (input: RequestInfo | URL, init?: RequestInit) => {
    const req = new Request(input, init);
    sent.push({ method: req.method, path: new URL(req.url).pathname, apikey: req.headers.get('apikey'), auth: req.headers.get('authorization') });
    const a = answer();
    return new Response(JSON.stringify(a.body), { status: a.status, headers: { 'content-type': 'application/json' } });
  });
  return sent;
}

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe('loadSeasonRows', () => {
  it('without keys: null, and no request', async () => {
    vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL', '');
    vi.stubEnv('NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY', '');
    const sent = network(() => ({ status: 200, body: [] }));
    expect(await loadSeasonRows()).toBeNull();
    expect(sent).toEqual([]);
  });

  it('with the publishable key: one POST to season_podiums under it, its rows answered', async () => {
    vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL', URL_);
    vi.stubEnv('NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY', KEY);
    const sent = network(() => ({ status: 200, body: [ROW] }));
    expect(await loadSeasonRows()).toEqual([ROW]);
    expect(sent).toHaveLength(1);
    expect(sent[0]).toMatchObject({ method: 'POST', path: '/rest/v1/rpc/season_podiums', apikey: KEY });
    // No session: the key is the only credential.
    expect(sent[0].auth === null || sent[0].auth === `Bearer ${KEY}`).toBe(true);
  });

  it('a failed read throws, never taken as no seasons', async () => {
    vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL', URL_);
    vi.stubEnv('NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY', KEY);
    network(() => ({ status: 500, body: { message: 'down' } }));
    await expect(loadSeasonRows()).rejects.toBeTruthy();
    network(() => ({ status: 200, body: { not: 'a list' } }));
    await expect(loadSeasonRows()).rejects.toThrow('season_podiums');
  });
});
