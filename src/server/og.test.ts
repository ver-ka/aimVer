import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { FIXTURE_NOW, fixtureState } from '../account/fake/fixtures';
import { loadOgData, memoized } from './og';

// Keyless, outside production: the share card reads the fake's fixture (pre-flight N14).

const state = fixtureState(FIXTURE_NOW);
const handleOf = (id: string) => state.profiles.find((p) => p.id === id)!.handle;

describe('loadOgData without keys', () => {
  beforeEach(() => {
    vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL', '');
    vi.stubEnv('NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY', '');
  });
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it("demo: handle, flag, setup cm/360 and every board's verified best with its rank", async () => {
    const d = await loadOgData('demo');
    const demo = state.profiles.find((p) => p.handle === 'demo')!;
    expect(d).not.toBeNull();
    expect(d!.handle).toBe('demo');
    expect(d!.country).toBe('us');
    expect(d!.cm360).toBe(demo.setup!.cm360);
    expect(d!.bests).toHaveLength(13);
    const grid30 = d!.bests.find((b) => b.board.drill === 'gridshot' && b.board.durationMs === 30_000)!;
    expect(grid30.rank).toBeLessThanOrEqual(3);
    // demo holds a podium place, so the podium banner shows.
    expect(d!.banner).toBe('podium');
  });

  it('a hidden setup card gives no cm/360', async () => {
    const d = await loadOgData('quiet');
    expect(d).not.toBeNull();
    expect(d!.cm360).toBeNull();
    expect(d!.banner).toBe('dusk');
  });

  it('held and hidden runs never count; a banned player, an unknown or malformed handle is null', async () => {
    const held = state.runs.find((r) => r.held)!;
    const hidden = state.runs.find((r) => r.hidden)!;
    for (const run of [held, hidden]) {
      const d = await loadOgData(handleOf(run.userId));
      const best = d!.bests.find((b) => b.board.drill === run.summary.drill && b.board.durationMs === run.summary.durationMs)!;
      // Either run would be #1 with a score above every other.
      expect(best.score).toBeLessThan(run.summary.score);
      // Their owners' banners (an unearned #1, a custom one) do not show.
      expect(d!.banner).toBeNull();
    }
    const banned = state.profiles.find((p) => p.banned)!.handle;
    for (const h of [banned, 'nobody', 'DEMO', 'ab', '../demo', '']) expect(await loadOgData(h)).toBeNull();
  });

  it('in production without keys there is no data', async () => {
    vi.stubEnv('NODE_ENV', 'production');
    expect(await loadOgData('demo')).toBeNull();
  });
});

describe('loadOgData with the publishable key', () => {
  const URL_ = 'https://og.supabase.co';
  const KEY = 'sb_publishable_og';
  const ID = '11111111-1111-4111-8111-111111111111';
  const PAGE = {
    id: ID,
    handle: 'me_1',
    avatar_url: null,
    bio: '',
    country: 'se',
    socials: {},
    setup: { mouse: 'op1 8k', dpi: 800, cm360: 34, gameId: null },
    finder: null,
    banner: 'top10',
    created_at: '2026-01-01T00:00:00+00:00',
    runs: 3,
    played_ms: 90000,
    drills: 1,
  };
  const BEST = { drill: 'gridshot', duration_ms: 30000, rank: 12, total: 400, run_id: ID, score: 9100, accuracy: 0.9, cm360: 34, at: '2026-01-02T00:00:00+00:00', has_log: false };

  /** Stubs the network: each request recorded and answered by `answer`. */
  function network(answer: (path: string) => { status: number; body: unknown }) {
    const sent: { path: string; body: unknown; headers: Headers }[] = [];
    vi.stubGlobal('fetch', async (input: RequestInfo | URL, init?: RequestInit) => {
      const req = new Request(input, init);
      const path = new URL(req.url).pathname;
      sent.push({ path, body: JSON.parse((await req.text()) || 'null'), headers: req.headers });
      const a = answer(path);
      return new Response(JSON.stringify(a.body), { status: a.status, headers: { 'content-type': 'application/json' } });
    });
    return sent;
  }

  beforeEach(() => {
    vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL', URL_);
    vi.stubEnv('NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY', KEY);
  });
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
  });

  it('reads profile_page then profile_bests, as anyone signed out', async () => {
    const sent = network((path) => ({ status: 200, body: path.endsWith('/profile_page') ? PAGE : [BEST] }));
    // The banner is profile_page's, which the database already held to what is allowed.
    const got = await loadOgData('me_1');
    expect(got).toMatchObject({
      handle: 'me_1',
      country: 'se',
      cm360: 34,
      bests: [{ board: { drill: 'gridshot', durationMs: 30000 }, score: 9100, rank: 12 }],
      banner: 'top10',
    });
    // The profile page's first paint: the same reads, as the browser maps them.
    expect(got?.initial?.page.profile).toMatchObject({ id: ID, handle: 'me_1', country: 'se' });
    expect(got?.initial?.bests).toEqual([expect.objectContaining({ board: { drill: 'gridshot', durationMs: 30000 }, score: 9100, rank: 12 })]);
    expect(got?.initial?.customUrl).toBeNull();
    expect(sent.map((s) => [s.path, s.body])).toEqual([
      ['/rest/v1/rpc/profile_page', { p_handle: 'me_1' }],
      ['/rest/v1/rpc/profile_bests', { p_user: ID }],
    ]);
    for (const s of sent) expect(s.headers.get('apikey')).toBe(KEY);
  });

  it('an unknown player is null; a failed read throws, never taken as unknown', async () => {
    network(() => ({ status: 200, body: null }));
    expect(await loadOgData('me_1')).toBeNull();
    network((path) => (path.endsWith('/profile_page') ? { status: 200, body: PAGE } : { status: 500, body: { message: 'down' } }));
    await expect(loadOgData('me_1')).rejects.toThrow('profile_bests');
    network(() => ({ status: 503, body: { message: 'down' } }));
    await expect(loadOgData('me_1')).rejects.toThrow('profile_page');
    vi.stubGlobal('fetch', () => Promise.reject(new TypeError('fetch failed')));
    await expect(loadOgData('me_1')).rejects.toThrow();
  });
});

describe('memoized', () => {
  function rig(max = 3) {
    let t = 0;
    const calls: string[] = [];
    let fail = false;
    const get = memoized(
      async (k: string) => {
        calls.push(k);
        if (fail) throw new Error('down');
        return `${k}@${t}`;
      },
      { ttlMs: 60_000, max, now: () => t },
    );
    return { get, calls, tick: (ms: number) => (t += ms), failing: (f: boolean) => (fail = f) };
  }

  it('keeps an answer for the TTL, then asks again', async () => {
    const r = rig();
    expect(await r.get('a')).toBe('a@0');
    r.tick(59_999);
    expect(await r.get('a')).toBe('a@0');
    r.tick(1);
    expect(await r.get('a')).toBe('a@60000');
    expect(r.calls).toEqual(['a', 'a']);
  });

  it('keeps null answers too, but never a throw', async () => {
    const r = rig();
    r.failing(true);
    await expect(r.get('a')).rejects.toThrow('down');
    r.failing(false);
    expect(await r.get('a')).toBe('a@0');
    expect(r.calls).toEqual(['a', 'a']);
  });

  it('holds at most `max` keys, dropping the oldest', async () => {
    const r = rig(2);
    await r.get('a');
    await r.get('b');
    await r.get('c');
    await r.get('b');
    await r.get('a');
    expect(r.calls).toEqual(['a', 'b', 'c', 'a']);
  });
});
