// The five room routes: POST /api/rooms and /api/rooms/[code]/join, settings, start and submit. Their
// cores are src/server/rooms.ts (tested there); these tests hold the HTTP side: the keys, the body
// limits, the `[code]` segment and submit's multipart.

import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fakeRoomAct } from '../../../account/fake/rooms';
import { fakeDeps } from '../../../account/fake/server';
import { emptyState, type FakeState } from '../../../account/fake/state';
import { MAX_SUBMIT_BYTES } from '../../../account/wire';
import { CODE_MAX_LENGTH } from '../../../preset/code';
import type { ServerDeps } from '../../../server/store';

let deps: ServerDeps | null = null;
vi.mock('../../../server/env', async (load) => ({ ...(await load<typeof import('../../../server/env')>()), serverDeps: async () => deps }));
const create = await import('./route');
const join = await import('./[code]/join/route');
const settings = await import('./[code]/settings/route');
const start = await import('./[code]/start/route');
const submit = await import('./[code]/submit/route');

const ME = '00000000-0000-4000-8000-000000000001';
const YOU = '00000000-0000-4000-8000-000000000002';
const GRID = { drill: 'gridshot', durationMs: 15000, twist: null, match: 'one' };
let state: FakeState;

function addPlayer(id: string, handle: string) {
  state.users.push({ id, avatarUrl: null });
  state.profiles.push({
    id,
    handle,
    avatarUrl: null,
    bio: '',
    country: null,
    socials: {},
    setup: null,
    finder: null,
    bannerChoice: null,
    createdAt: new Date().toISOString(),
    showSetup: true,
    showFinder: true,
    handleChangedAt: null,
    banned: false,
  });
}

beforeEach(async () => {
  state = emptyState();
  addPlayer(ME, 'me');
  addPlayer(YOU, 'you');
  deps = await fakeDeps(
    () => state,
    (s) => void (state = s),
  );
});

const req = (path: string, body?: BodyInit, user = ME, headers: Record<string, string> = {}) =>
  new Request(`http://localhost/api/rooms${path}`, { method: 'POST', body, headers: { authorization: `Bearer ${user}`, ...headers } });
const ctx = (code: string) => ({ params: Promise.resolve({ code }) });
const json = (v: unknown) => JSON.stringify(v);
const answer = async (res: Response) => [res.status, await res.json()];

/** ME makes a room through the route and YOU joins it: its code and id. */
async function made(): Promise<{ code: string; id: string }> {
  const res = await create.POST(req('', json({ settings: GRID })));
  expect(res.status).toBe(200);
  const body = (await res.json()) as { code: string; id: string };
  expect(await answer(await join.POST(req(`/${body.code}/join`, undefined, YOU), ctx(body.code)))).toEqual([200, { id: body.id }]);
  return body;
}

function form(meta: string | null, log: Blob | string | null): FormData {
  const f = new FormData();
  if (meta !== null) f.set('meta', meta);
  if (log !== null) f.set('log', log);
  return f;
}

describe('route config', () => {
  it('each route runs on node and is never prerendered', () => {
    for (const r of [create, join, settings, start, submit]) {
      expect(r.runtime).toBe('nodejs');
      expect(r.dynamic).toBe('force-dynamic');
    }
  });
});

describe('POST /api/rooms', () => {
  it('503 unconfigured without the server keys', async () => {
    deps = null;
    expect(await answer(await create.POST(req('', json({ settings: GRID }))))).toEqual([503, { error: 'unconfigured' }]);
  });

  it('413 past 20 KiB, 400 for a body that is no JSON, 401 signed out', async () => {
    expect(await answer(await create.POST(req('', 'x'.repeat(20 * 1024 + 1))))).toEqual([413, { error: 'too_large' }]);
    expect(await answer(await create.POST(req('', '{nope')))).toEqual([400, { error: 'bad_request' }]);
    expect(await answer(await create.POST(new Request('http://localhost/api/rooms', { method: 'POST', body: json({ settings: GRID }) })))).toEqual([401, { error: 'unauthorised' }]);
  });

  it('a body that reads as an error is only a bad body', async () => {
    expect(await answer(await create.POST(req('', json({ error: 'too_large' }))))).toEqual([400, { error: 'bad_request' }]);
  });

  it('makes a room', async () => {
    const { code } = await made();
    expect(state.rooms?.[0].code).toBe(code);
  });
});

describe('POST /api/rooms/[code]/join', () => {
  it('503 unconfigured without the server keys', async () => {
    deps = null;
    expect(await answer(await join.POST(req('/ABCD/join'), ctx('ABCD')))).toEqual([503, { error: 'unconfigured' }]);
  });

  it('the code comes from the segment, any case', async () => {
    const { code, id } = await made();
    state.rooms![0].members = state.rooms![0].members.filter((m) => m.userId !== YOU);
    expect(await answer(await join.POST(req(`/${code.toLowerCase()}/join`, undefined, YOU), ctx(code.toLowerCase())))).toEqual([200, { id }]);
    expect(await answer(await join.POST(req('/ZZZZ/join'), ctx('ZZZZ')))).toEqual([404, { error: 'not_found' }]);
  });
});

describe('POST /api/rooms/[code]/settings', () => {
  it('503 unconfigured without the server keys', async () => {
    deps = null;
    expect(await answer(await settings.POST(req('/ABCD/settings', json({ settings: GRID })), ctx('ABCD')))).toEqual([503, { error: 'unconfigured' }]);
  });

  it('413 past 20 KiB; a code of CODE_MAX_LENGTH fits', async () => {
    const { code } = await made();
    expect(await answer(await settings.POST(req(`/${code}/settings`, 'x'.repeat(20 * 1024 + 1)), ctx(code)))).toEqual([413, { error: 'too_large' }]);
    const long = json({ settings: { code: 'aimver1.' + 'A'.repeat(CODE_MAX_LENGTH - 8), match: 'one' } });
    expect(await answer(await settings.POST(req(`/${code}/settings`, long), ctx(code)))).toEqual([400, { error: 'bad_request' }]);
  });

  it('a non-member gets 404 not_found for a live code, as for no room', async () => {
    const { code } = await made();
    const THEM = '00000000-0000-4000-8000-000000000003';
    addPlayer(THEM, 'them');
    expect(await answer(await settings.POST(req(`/${code}/settings`, json({ settings: GRID }), THEM), ctx(code)))).toEqual([404, { error: 'not_found' }]);
    expect(await answer(await start.POST(req(`/${code}/start`, '{}', THEM), ctx(code)))).toEqual([404, { error: 'not_found' }]);
    expect(await answer(await start.POST(req(`/${code}/start`, '{}', YOU), ctx(code)))).toEqual([403, { error: 'not_host' }]);
  });

  it('the host sets them', async () => {
    const { code } = await made();
    expect(await answer(await settings.POST(req(`/${code}/settings`, json({ settings: { ...GRID, durationMs: 60000 } })), ctx(code)))).toEqual([200, { ok: true }]);
    expect(state.rooms![0].settings.config.durationMs).toBe(60000);
  });
});

describe('POST /api/rooms/[code]/start', () => {
  it('503 unconfigured without the server keys', async () => {
    deps = null;
    expect(await answer(await start.POST(req('/ABCD/start', '{}'), ctx('ABCD')))).toEqual([503, { error: 'unconfigured' }]);
  });

  it('413 past 1 KiB; an empty body is no force', async () => {
    const { code } = await made();
    expect(await answer(await start.POST(req(`/${code}/start`, json({ force: true, pad: 'x'.repeat(1024) })), ctx(code)))).toEqual([413, { error: 'too_large' }]);
    expect(await answer(await start.POST(req(`/${code}/start`), ctx(code)))).toEqual([409, { error: 'not_ready' }]);
    const now = Date.now();
    for (const u of [ME, YOU]) fakeRoomAct(state, u, code, { kind: 'ready', on: true }, now, () => {});
    const res = await start.POST(req(`/${code}/start`, '{}'), ctx(code));
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ round: 1 });
  });
});

describe('POST /api/rooms/[code]/submit', () => {
  it('503 unconfigured without the server keys', async () => {
    deps = null;
    expect(await answer(await submit.POST(req('/ABCD/submit', form('{}', new Blob([]))), ctx('ABCD')))).toEqual([503, { error: 'unconfigured' }]);
  });

  it('401 before any of the body is read', async () => {
    const body = new ReadableStream({
      pull() {
        throw new Error('read');
      },
    });
    const r = new Request('http://localhost/api/rooms/ABCD/submit', { method: 'POST', body, duplex: 'half' } as RequestInit);
    expect(await answer(await submit.POST(r, ctx('ABCD')))).toEqual([401, { error: 'unauthorised' }]);
  });

  it('413 past MAX_SUBMIT_BYTES + 64 KiB, as /api/runs', async () => {
    const big = new Uint8Array(MAX_SUBMIT_BYTES + 65536 + 1) as Uint8Array<ArrayBuffer>;
    expect(await answer(await submit.POST(req('/ABCD/submit', big, ME, { 'content-type': 'application/octet-stream' }), ctx('ABCD')))).toEqual([413, { error: 'too_large' }]);
  });

  it('multipart as /api/runs: a bad meta, no meta, no log, or no form is 400', async () => {
    const { code } = await made();
    const bad = [400, { error: 'bad_request' }];
    expect(await answer(await submit.POST(req(`/${code}/submit`, form('{nope', new Blob([]))), ctx(code)))).toEqual(bad);
    expect(await answer(await submit.POST(req(`/${code}/submit`, form(null, new Blob([]))), ctx(code)))).toEqual(bad);
    expect(await answer(await submit.POST(req(`/${code}/submit`, form(json({ round: 1, forfeit: true }), null)), ctx(code)))).toEqual(bad);
    expect(await answer(await submit.POST(req(`/${code}/submit`, 'plain', ME, { 'content-type': 'text/plain' }), ctx(code)))).toEqual(bad);
  });

  it('a forfeit may send an empty log', async () => {
    const { code } = await made();
    const now = Date.now();
    for (const u of [ME, YOU]) fakeRoomAct(state, u, code, { kind: 'ready', on: true }, now, () => {});
    expect((await start.POST(req(`/${code}/start`, '{}'), ctx(code))).status).toBe(200);
    expect(await answer(await submit.POST(req(`/${code}/submit`, form(json({ round: 1, forfeit: true }), new Blob([]))), ctx(code)))).toEqual([200, { status: 'dnf' }]);
    expect(await answer(await submit.POST(req(`/${code}/submit`, form(json({ round: 1, forfeit: true }), new Blob([]))), ctx(code)))).toEqual([409, { error: 'done', status: 'dnf' }]);
  });

  it('a store that throws is 500 failed', async () => {
    const { code } = await made();
    vi.spyOn(deps!.store, 'roomRound').mockRejectedValue(new Error('down'));
    expect(await answer(await submit.POST(req(`/${code}/submit`, form(json({ round: 1, forfeit: true }), new Blob([]))), ctx(code)))).toEqual([500, { error: 'failed' }]);
  });
});
