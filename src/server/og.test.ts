import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { FIXTURE_NOW, fixtureState } from '../account/fake/fixtures';
import { loadOgData } from './og';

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
  });

  it('a hidden setup card gives no cm/360', async () => {
    const d = await loadOgData('quiet');
    expect(d).not.toBeNull();
    expect(d!.cm360).toBeNull();
  });

  it('held and hidden runs never count; a banned player, an unknown or malformed handle is null', async () => {
    const held = state.runs.find((r) => r.held)!;
    const hidden = state.runs.find((r) => r.hidden)!;
    for (const run of [held, hidden]) {
      const d = await loadOgData(handleOf(run.userId));
      const best = d!.bests.find((b) => b.board.drill === run.summary.drill && b.board.durationMs === run.summary.durationMs)!;
      // Either run would be #1 with a score above every other.
      expect(best.score).toBeLessThan(run.summary.score);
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
    expect(await loadOgData('me_1')).toEqual({ handle: 'me_1', country: 'se', cm360: 34, bests: [{ board: { drill: 'gridshot', durationMs: 30000 }, score: 9100, rank: 12 }] });
    expect(sent.map((s) => [s.path, s.body])).toEqual([
      ['/rest/v1/rpc/profile_page', { p_handle: 'me_1' }],
      ['/rest/v1/rpc/profile_bests', { p_user: ID }],
    ]);
    for (const s of sent) expect(s.headers.get('apikey')).toBe(KEY);
  });

  it('null for no profile and for a failed read', async () => {
    network(() => ({ status: 200, body: null }));
    expect(await loadOgData('me_1')).toBeNull();
    network((path) => (path.endsWith('/profile_page') ? { status: 200, body: PAGE } : { status: 500, body: { message: 'down' } }));
    expect(await loadOgData('me_1')).toBeNull();
    network(() => ({ status: 503, body: { message: 'down' } }));
    expect(await loadOgData('me_1')).toBeNull();
  });
});
