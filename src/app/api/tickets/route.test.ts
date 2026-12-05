import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fakeDeps } from '../../../account/fake/server';
import { emptyState, type FakeState } from '../../../account/fake/state';
import type { ServerDeps } from '../../../server/store';

let deps: ServerDeps | null = null;
vi.mock('../../../server/env', async (load) => ({ ...(await load<typeof import('../../../server/env')>()), serverDeps: async () => deps }));
const { POST } = await import('./route');

const ME = '00000000-0000-4000-8000-000000000001';
const URL = 'http://localhost/api/tickets';
let state: FakeState;

beforeEach(async () => {
  state = emptyState();
  state.users.push({ id: ME, avatarUrl: null });
  deps = await fakeDeps(
    () => state,
    (s) => void (state = s),
  );
});

const post = (body: BodyInit, headers: Record<string, string> = {}) =>
  POST(new Request(URL, { method: 'POST', body, headers: { authorization: `Bearer ${ME}`, ...headers } }));

describe('POST /api/tickets', () => {
  it('413 past 1 KiB, whatever the request says its length is; 400 for a body that is no JSON', async () => {
    const big = JSON.stringify({ drill: 'gridshot', durationMs: 30000, count: 1, pad: 'x'.repeat(1100) });
    expect((await post(new TextEncoder().encode(big))).status).toBe(413);
    expect((await post('x', { 'content-length': '2000' })).status).toBe(413);
    const res = await post('{nope');
    expect([res.status, await res.json()]).toEqual([400, { error: 'bad_request' }]);
  });

  it('a request that fits reaches the core', async () => {
    // No profile: the core refuses it as its own (not the route's 400 or 413).
    const res = await post(JSON.stringify({ drill: 'gridshot', durationMs: 30000, count: 1 }));
    expect([400, 413]).not.toContain(res.status);
  });
});
