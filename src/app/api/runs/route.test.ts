import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fakeDeps } from '../../../account/fake/server';
import { emptyState, type FakeState } from '../../../account/fake/state';
import { gzip } from '../../../account/gzip';
import { signTicket } from '../../../account/ticket';
import { humanRun, runCfg, summaryFor } from '../../../account/testing';
import { MAX_SUBMIT_BYTES, encodeLog } from '../../../account/wire';
import type { ServerDeps } from '../../../server/store';

let deps: ServerDeps | null = null;
vi.mock('../../../server/env', async (load) => ({ ...(await load<typeof import('../../../server/env')>()), serverDeps: async () => deps }));
const { POST } = await import('./route');

const ME = '00000000-0000-4000-8000-000000000001';
const URL = 'http://localhost/api/runs';
let state: FakeState;

beforeEach(async () => {
  state = emptyState();
  state.users.push({ id: ME, avatarUrl: null });
  state.profiles.push({
    id: ME,
    handle: 'me',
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
  deps = await fakeDeps(
    () => state,
    (s) => void (state = s),
  );
});

function post(body: BodyInit, headers: Record<string, string> = {}): Promise<Response> {
  return POST(new Request(URL, { method: 'POST', body, headers: { authorization: `Bearer ${ME}`, ...headers } }));
}

function form(meta: string | null, log: Blob | string | null): FormData {
  const f = new FormData();
  if (meta !== null) f.set('meta', meta);
  if (log !== null) f.set('log', log);
  return f;
}

describe('POST /api/runs', () => {
  it('503 unconfigured without the server keys', async () => {
    deps = null;
    const res = await post(form('{}', new Blob([])));
    expect([res.status, await res.json()]).toEqual([503, { error: 'unconfigured' }]);
  });

  it('an honest run sent as multipart form data is verified', async () => {
    const d = deps!;
    const run = humanRun(runCfg('gridshot', 15000, 12), 12);
    const ticket = await signTicket(d.key, { id: crypto.randomUUID(), uid: ME, drill: 'gridshot', durationMs: 15000, seed: 12, iat: d.now() });
    state.skewMs += 15000;
    const summary = summaryFor(run);
    const gz = await gzip(encodeLog(run.log)!);
    const res = await post(form(JSON.stringify({ summary, ticket }), new Blob([gz as Uint8Array<ArrayBuffer>])), { 'user-agent': 'agent' });
    expect([res.status, await res.json()]).toEqual([200, { status: 'verified', reason: null, rank: 1, total: 1, logStored: true, newBest: true }]);
    expect(state.runs.map((r) => [r.summary.id, r.verified])).toEqual([[summary.id, true]]);
  });

  it('answers with a Server-Timing header: guard, replay, write, log, rank, badges and total', async () => {
    const d = deps!;
    const run = humanRun(runCfg('gridshot', 15000, 12), 12);
    const ticket = await signTicket(d.key, { id: crypto.randomUUID(), uid: ME, drill: 'gridshot', durationMs: 15000, seed: 12, iat: d.now() });
    state.skewMs += 15000;
    const gz = await gzip(encodeLog(run.log)!);
    const res = await post(form(JSON.stringify({ summary: summaryFor(run), ticket }), new Blob([gz as Uint8Array<ArrayBuffer>])));
    expect(res.status).toBe(200);
    const parts = (res.headers.get('server-timing') ?? '').split(', ');
    expect(parts.map((p) => p.split(';')[0])).toEqual(['guard', 'replay', 'write', 'log', 'rank', 'badges', 'total']);
    for (const p of parts) expect(p).toMatch(/^[a-z]+;dur=\d+(\.\d)?$/);
  });

  it('a server that throws answers 500 failed, still with its total', async () => {
    const d = deps!;
    deps = { ...d, store: { ...d.store, userOf: async () => { throw new Error('database down'); } } };
    const res = await post(form('{}', new Blob([])));
    expect([res.status, await res.json()]).toEqual([500, { error: 'failed' }]);
    expect(res.headers.get('server-timing')).toMatch(/^total;dur=\d+(\.\d)?$/);
  });

  it('a refusal before the guard still says its total', async () => {
    const res = await post(form('{nope', new Blob([])));
    expect(res.status).toBe(400);
    expect(res.headers.get('server-timing')).toMatch(/^total;dur=\d+(\.\d)?$/);
  });

  it('400 for a body that is not the form of a JSON meta and a log blob', async () => {
    for (const body of [
      'meta=1',
      form(null, new Blob([])),
      form('{}', null),
      form('{}', 'not a file'),
      form('{nope', new Blob([])),
    ]) {
      const res = await post(body);
      expect([res.status, await res.json()]).toEqual([400, { error: 'bad_request' }]);
    }
    expect(state.submissions).toEqual([]);
  });

  it('413 for a body past the limit, before the core sees it', async () => {
    // Sent as bytes without a Content-Length (a FormData body's own stream in Node cannot be cancelled cleanly).
    const multipart = new Response(form('{}', new Blob([new Uint8Array(MAX_SUBMIT_BYTES + 65537)])));
    const bytes = new Uint8Array(await multipart.arrayBuffer());
    const res = await post(bytes, { 'content-type': multipart.headers.get('content-type')! });
    expect([res.status, await res.json()]).toEqual([413, { error: 'too_large' }]);
    const declared = await POST(
      new Request(URL, { method: 'POST', body: 'x', headers: { authorization: `Bearer ${ME}`, 'content-length': String(MAX_SUBMIT_BYTES + 65537) } }),
    );
    expect(declared.status).toBe(413);
  });

  it('401 without a token or with one of no user, before any of the body is read', async () => {
    for (const headers of [{}, { authorization: 'Bearer nobody' }] as Record<string, string>[]) {
      const req = new Request(URL, { method: 'POST', body: form('{}', new Blob([])), headers });
      const res = await POST(req);
      expect([res.status, await res.json()]).toEqual([401, { error: 'unauthorised' }]);
      expect([req.bodyUsed, req.body?.locked]).toEqual([false, false]);
    }
    expect(state.submissions).toEqual([]);
  });
});
