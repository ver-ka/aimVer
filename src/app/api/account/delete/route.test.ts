import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fakeDeps } from '../../../../account/fake/server';
import { emptyState, type FakeState } from '../../../../account/fake/state';
import type { ServerDeps } from '../../../../server/store';

let deps: ServerDeps | null = null;
vi.mock('../../../../server/env', async (load) => ({ ...(await load<typeof import('../../../../server/env')>()), serverDeps: async () => deps }));
const { POST } = await import('./route');

const ME = '00000000-0000-4000-8000-000000000001';
const URL = 'http://localhost/api/account/delete';
let state: FakeState;

beforeEach(async () => {
  state = emptyState();
  state.users.push({ id: ME, avatarUrl: null });
  deps = await fakeDeps(
    () => state,
    (s) => void (state = s),
  );
});

const post = (headers: Record<string, string> = {}) => POST(new Request(URL, { method: 'POST', headers }));

describe('POST /api/account/delete', () => {
  it('503 unconfigured without the server keys', async () => {
    deps = null;
    const res = await post({ authorization: `Bearer ${ME}` });
    expect([res.status, await res.json()]).toEqual([503, { error: 'unconfigured' }]);
    expect(state.users).toHaveLength(1);
  });

  it('401 without a bearer token', async () => {
    const res = await post();
    expect([res.status, await res.json()]).toEqual([401, { error: 'unauthorised' }]);
    expect(state.users).toHaveLength(1);
  });

  it("deletes the token's user and answers only that it did", async () => {
    const res = await post({ authorization: `Bearer ${ME}` });
    expect([res.status, await res.json()]).toEqual([200, { deleted: true }]);
    expect(state.users).toEqual([]);
  });
});
