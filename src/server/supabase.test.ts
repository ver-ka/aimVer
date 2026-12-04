// The server's Supabase store against a stubbed network: supabase-js builds the real requests and a
// fake fetch answers them. Against the real project it runs in the live test (Task 24).

import { describe, expect, it } from 'vitest';
import { RULES_VERSION } from '../sim';
import type { RunSummary } from '../store';
import { SupabaseServerStore, serviceClient } from './supabase';

const URL_ = 'https://test.supabase.co';
const SECRET = 'sb_secret_0123456789abcdefghijklmnop';
const ME = '11111111-1111-4111-8111-111111111111';
const TICKET = '33333333-3333-4333-8333-333333333333';
const RUN = '22222222-2222-4222-8222-222222222222';
const GRID30 = { drill: 'gridshot', durationMs: 30000 } as const;

interface Sent { method: string; url: URL; headers: Headers; body: string | null }
type Answer = { status: number; body?: unknown };

function rig(answer: (s: Sent) => Answer) {
  const sent: Sent[] = [];
  const fetchImpl = async (input: RequestInfo | URL, init?: RequestInit) => {
    const req = new Request(input, init);
    const body = req.method === 'GET' ? null : await req.text();
    const s = { method: req.method, url: new URL(req.url), headers: req.headers, body };
    sent.push(s);
    const a = answer(s);
    const headers: Record<string, string> = { 'content-type': 'application/json' };
    // The auth server names its API version, which is how auth-js reads its error codes.
    if (s.url.pathname.startsWith('/auth/v1/')) headers['x-supabase-api-version'] = '2024-01-01';
    return new Response(a.body === undefined ? null : JSON.stringify(a.body), { status: a.status, headers });
  };
  return { store: new SupabaseServerStore(serviceClient(URL_, SECRET, fetchImpl)), sent };
}

const pgError = (code: string, message: string) => ({ code, message, details: null, hint: null });
const json = (s: Sent) => JSON.parse(s.body!);

describe('supabase server store', () => {
  it('userOf asks the auth server about the token', async () => {
    const { store, sent } = rig(() => ({ status: 200, body: { id: ME, aud: 'authenticated', app_metadata: {}, user_metadata: {}, created_at: '2026-01-01T00:00:00Z' } }));
    expect(await store.userOf('tok')).toBe(ME);
    expect(sent[0].url.pathname).toBe('/auth/v1/user');
    expect(sent[0].headers.get('authorization')).toBe('Bearer tok');
  });

  it('userOf: a token the auth server refuses is no user', async () => {
    let answer: Answer = { status: 401, body: { code: 'bad_jwt', msg: 'invalid JWT: unable to parse or verify signature, token is malformed' } };
    const { store } = rig(() => answer);
    expect(await store.userOf('forged')).toBeNull();
    answer = { status: 401, body: { code: 'bad_jwt', msg: 'invalid JWT: unable to parse or verify signature, token has invalid claims: token is expired' } };
    expect(await store.userOf('expired')).toBeNull();
    // A revoked or signed-out session: auth-js reports it as AuthSessionMissingError.
    answer = { status: 403, body: { code: 'session_not_found', msg: 'Session from session_id claim in JWT does not exist' } };
    expect(await store.userOf('revoked')).toBeNull();
    answer = { status: 404, body: { code: 'user_not_found', msg: 'User from sub claim in JWT does not exist' } };
    expect(await store.userOf('deleted')).toBeNull();
  });

  it('userOf: a rate limit, or the auth server failing or out of reach, is an error, not a refusal', async () => {
    let fail: 'down' | 'gone' | 'limited' = 'limited';
    const { store } = rig(() => {
      if (fail === 'gone') throw new TypeError('fetch failed');
      if (fail === 'limited') return { status: 429, body: { code: 'over_request_rate_limit', msg: 'Request rate limit reached' } };
      return { status: 502, body: { msg: 'bad gateway' } };
    });
    // A rate limit says nothing about the token: it is no 401.
    await expect(store.userOf('tok')).rejects.toMatchObject({ name: 'AuthApiError', status: 429 });
    fail = 'down';
    await expect(store.userOf('tok')).rejects.toMatchObject({ name: 'AuthRetryableFetchError' });
    fail = 'gone';
    await expect(store.userOf('tok')).rejects.toMatchObject({ name: 'AuthRetryableFetchError' });
  });

  it('profileOf reads the handle and the banned flag', async () => {
    let body: unknown = { handle: 'me_1', banned: false };
    const { store, sent } = rig(() => ({ status: 200, body }));
    expect(await store.profileOf(ME)).toEqual({ handle: 'me_1', banned: false });
    expect(sent[0].url.pathname).toBe('/rest/v1/profiles');
    expect(sent[0].url.searchParams.get('id')).toBe(`eq.${ME}`);
    expect(sent[0].headers.get('apikey')).toBe(SECRET);
    body = null;
    expect(await store.profileOf(ME)).toBeNull();
  });

  it('mintAllowed is mint_guard; the user foreign key failing is no_user', async () => {
    let answer: Answer = { status: 200, body: 'ok' };
    const { store, sent } = rig(() => answer);
    expect(await store.mintAllowed(ME, GRID30, 3)).toBe('ok');
    expect(sent[0].url.pathname).toBe('/rest/v1/rpc/mint_guard');
    expect(json(sent[0])).toEqual({ p_user: ME, p_drill: 'gridshot', p_duration_ms: 30000, p_count: 3 });
    answer = { status: 200, body: 'too_fast' };
    expect(await store.mintAllowed(ME, GRID30, 3)).toBe('too_fast');
    answer = { status: 409, body: pgError('23503', 'insert or update on table "ticket_mints" violates foreign key constraint') };
    expect(await store.mintAllowed(ME, GRID30, 3)).toBe('no_user');
    answer = { status: 500, body: pgError('XX000', 'boom') };
    await expect(store.mintAllowed(ME, GRID30, 3)).rejects.toThrow('mint_guard');
  });

  it('guard is submit_guard, its answer checked', async () => {
    let body: unknown = 'pending';
    const { store, sent } = rig(() => ({ status: 200, body }));
    expect(await store.guard(ME, TICKET, RUN)).toBe('pending');
    expect(json(sent[0])).toEqual({ p_user: ME, p_ticket: TICKET, p_run: RUN });
    body = 'sure';
    await expect(store.guard(ME, TICKET, RUN)).rejects.toThrow('submit_guard');
  });

  it('outcome reads the submission; finish is submit_finish', async () => {
    const result = { status: 'verified', reason: null, rank: 1, total: 2, logStored: true } as const;
    let body: unknown = { outcome: result };
    const { store, sent } = rig(() => ({ status: 200, body }));
    expect(await store.outcome(TICKET)).toEqual(result);
    expect(sent[0].url.pathname).toBe('/rest/v1/submissions');
    expect(sent[0].url.searchParams.get('ticket_id')).toBe(`eq.${TICKET}`);
    body = { outcome: null };
    expect(await store.outcome(TICKET)).toBeNull();
    body = null;
    await store.finish(TICKET, result, null);
    expect(sent[2].url.pathname).toBe('/rest/v1/rpc/submit_finish');
    expect(json(sent[2])).toEqual({ p_ticket: TICKET, p_outcome: result, p_detail: null });
  });

  it('topScore and bestOf are top_score and best_score', async () => {
    let body: unknown = 120.5;
    const { store, sent } = rig(() => ({ status: 200, body }));
    expect(await store.topScore(GRID30)).toBe(120.5);
    expect(json(sent[0])).toEqual({ p_drill: 'gridshot', p_duration_ms: 30000 });
    body = null;
    expect(await store.bestOf(ME, GRID30, '2026-11-30T00:00:00.000Z')).toBeNull();
    expect(sent[1].url.pathname).toBe('/rest/v1/rpc/best_score');
    expect(json(sent[1])).toEqual({ p_user: ME, p_drill: 'gridshot', p_duration_ms: 30000, p_since: '2026-11-30T00:00:00.000Z' });
  });

  it('writeRun is server_write_run with the columns of the run, played_ms whole', async () => {
    let body: unknown = true;
    const { store, sent } = rig(() => ({ status: 200, body }));
    const summary: RunSummary = {
      id: RUN,
      at: '2026-01-01T00:00:01.000Z',
      drill: 'clusters',
      durationMs: 120000,
      endedAtMs: 61234.567,
      total: 150,
      seed: 1,
      score: 150,
      hits: 150,
      shots: 160,
      accuracy: 150 / 160,
      mouseId: 'm',
      mouseName: 'm',
      dpi: 800,
      cm360: 30,
      gameId: null,
      raw: true,
      rules: RULES_VERSION,
    };
    expect(await store.writeRun(ME, { summary, verified: true, held: false, logPath: `${ME}/${RUN}.avl.gz` })).toBe(true);
    expect(sent[0].url.pathname).toBe('/rest/v1/rpc/server_write_run');
    const { p_user, p_run } = json(sent[0]);
    expect(p_user).toBe(ME);
    expect(p_run).toMatchObject({ id: RUN, played_ms: 61235, duration_ms: 120000, verified: true, held: false, log_path: `${ME}/${RUN}.avl.gz`, data: summary });
    body = false;
    expect(await store.writeRun(ME, { summary, verified: true, held: false, logPath: null })).toBe(false);
  });

  it('putLog uploads to the logs bucket over any copy; a failure is false', async () => {
    let answer: Answer = { status: 200, body: { Id: 'x', Key: `logs/${ME}/${RUN}.avl.gz` } };
    const { store, sent } = rig(() => answer);
    expect(await store.putLog(`${ME}/${RUN}.avl.gz`, new Uint8Array([31, 139]))).toBe(true);
    expect(sent[0].method).toBe('POST');
    expect(sent[0].url.pathname).toBe(`/storage/v1/object/logs/${ME}/${RUN}.avl.gz`);
    expect(sent[0].headers.get('x-upsert')).toBe('true');
    expect(sent[0].headers.get('content-type')).toBe('application/gzip');
    answer = { status: 500, body: { statusCode: '500', error: 'internal', message: 'down' } };
    expect(await store.putLog(`${ME}/${RUN}.avl.gz`, new Uint8Array([31, 139]))).toBe(false);
  });

  it('clearLog is clear_log_paths for the one run', async () => {
    const { store, sent } = rig(() => ({ status: 200, body: 1 }));
    await store.clearLog(ME, RUN);
    expect(sent[0].url.pathname).toBe('/rest/v1/rpc/clear_log_paths');
    expect(json(sent[0])).toEqual({ p_refs: [{ user_id: ME, run_id: RUN }] });
  });

  it('rankOf is board_rank, all time', async () => {
    let body: unknown = [{ rank: 4, total: 9, user_id: ME }];
    const { store, sent } = rig(() => ({ status: 200, body }));
    expect(await store.rankOf(ME, GRID30)).toEqual({ rank: 4, total: 9 });
    expect(json(sent[0])).toEqual({ p_drill: 'gridshot', p_duration_ms: 30000, p_since: null, p_user: ME });
    body = [];
    expect(await store.rankOf(ME, GRID30)).toBeNull();
  });
});
