// The server's Supabase store against a stubbed network: supabase-js builds the real requests and a
// fake fetch answers them. Against the real project it runs in the live test (Task 24).

import { describe, expect, it } from 'vitest';
import { RULES_VERSION } from '../sim';
import type { RunSummary } from '../store';
import { isStorageAvatar } from '../account/avatarUpload';
import { SupabaseServerStore, serviceClient } from './supabase';
import { resolveRoomSettings, type StoredRoomSettings } from '../rooms/settings';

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
  return { store: new SupabaseServerStore(serviceClient(URL_, SECRET, fetchImpl), URL_), sent };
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

  it('profileOf reads the handle, the banned flag, the avatar\'s and banner\'s hidden flags and the supporter time', async () => {
    let body: unknown = { handle: 'me_1', banned: false, avatar_hidden: false, banner_hidden: true, supporter_until: '2026-12-31T00:00:00+00:00' };
    const { store, sent } = rig(() => ({ status: 200, body }));
    expect(await store.profileOf(ME)).toEqual({ handle: 'me_1', banned: false, avatarHidden: false, bannerHidden: true, supporterUntil: '2026-12-31T00:00:00.000Z' });
    expect(sent[0].url.searchParams.get('select')).toBe('handle,banned,avatar_hidden,banner_hidden,supporter_until');
    expect(sent[0].url.pathname).toBe('/rest/v1/profiles');
    expect(sent[0].url.searchParams.get('id')).toBe(`eq.${ME}`);
    expect(sent[0].headers.get('apikey')).toBe(SECRET);
    body = { handle: 'me_1', banned: false, avatar_hidden: false, banner_hidden: false, supporter_until: null };
    expect(await store.profileOf(ME)).toEqual({ handle: 'me_1', banned: false, avatarHidden: false, bannerHidden: false, supporterUntil: null });
    // A row missing a flag, or with a time that does not read, is none: the server refuses rather than guesses.
    for (const bad of [{ handle: 'me_1', banned: false, avatar_hidden: false }, { handle: 'me_1', banned: false, avatar_hidden: false, banner_hidden: false, supporter_until: 'soon' }]) {
      body = bad;
      expect(await store.profileOf(ME), JSON.stringify(bad)).toBeNull();
    }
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
    const result = { status: 'verified', reason: null, rank: 1, total: 2, logStored: true, newBest: true } as const;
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

  it("boardTop is board_page's first all-time row: its score and the board's total; an empty board is null of 0", async () => {
    const row = { rank: 1, total: 23, user_id: ME, handle: 'me', avatar_url: null, country: null, run_id: RUN, score: 120.5, accuracy: 0.9, cm360: 30, at: '2026-01-01T00:00:01+00:00', has_log: true };
    let body: unknown = [row];
    const { store, sent } = rig(() => ({ status: 200, body }));
    expect(await store.boardTop(GRID30)).toEqual({ top: 120.5, total: 23 });
    expect(sent[0].url.pathname).toBe('/rest/v1/rpc/board_page');
    expect(json(sent[0])).toEqual({ p_drill: 'gridshot', p_duration_ms: 30000, p_since: null, p_limit: 1, p_offset: 0 });
    body = [];
    expect(await store.boardTop(GRID30)).toEqual({ top: null, total: 0 });
    body = [{ ...row, total: '23' }];
    await expect(store.boardTop(GRID30)).rejects.toThrow(/board_page/);
    body = { error: 'not rows' };
    await expect(store.boardTop(GRID30)).rejects.toThrow(/board_page/);
  });

  it('bestOf is best_score', async () => {
    const { store, sent } = rig(() => ({ status: 200, body: null }));
    expect(await store.bestOf(ME, GRID30, '2026-11-30T00:00:00.000Z')).toBeNull();
    expect(sent[0].url.pathname).toBe('/rest/v1/rpc/best_score');
    expect(json(sent[0])).toEqual({ p_user: ME, p_drill: 'gridshot', p_duration_ms: 30000, p_since: '2026-11-30T00:00:00.000Z' });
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

  it('staleLogs is stale_logs, its rows mapped', async () => {
    const path = `${ME}/${RUN}.avl.gz`;
    const { store, sent } = rig(() => ({ status: 200, body: [{ user_id: ME, run_id: RUN, log_path: path }, { user_id: ME, run_id: null, log_path: null }] }));
    expect(await store.staleLogs('2026-11-30T00:00:00.000Z', 500)).toEqual([{ userId: ME, runId: RUN, path }]);
    expect(sent[0].url.pathname).toBe('/rest/v1/rpc/stale_logs');
    expect(json(sent[0])).toEqual({ p_week_start: '2026-11-30T00:00:00.000Z', p_limit: 500 });
  });

  it('removeLogs deletes the objects of the logs bucket: all of them gone once storage answers, none when it fails', async () => {
    const paths = [`${ME}/${RUN}.avl.gz`, `${ME}/${TICKET}.avl.gz`];
    let answer: Answer = { status: 200, body: [{ name: paths[0] }] };
    const { store, sent } = rig(() => answer);
    // The second was gone already: it is not stored afterwards either.
    expect(await store.removeLogs(paths)).toEqual(paths);
    expect(sent[0].method).toBe('DELETE');
    expect(sent[0].url.pathname).toBe('/storage/v1/object/logs');
    expect(json(sent[0])).toEqual({ prefixes: paths });
    answer = { status: 500, body: { statusCode: '500', error: 'internal', message: 'down' } };
    expect(await store.removeLogs(paths)).toEqual([]);
    expect(await store.removeLogs([])).toEqual([]);
    expect(sent).toHaveLength(2);
  });

  it('clearLogPaths is clear_log_paths for the runs given', async () => {
    const { store, sent } = rig(() => ({ status: 200, body: 2 }));
    await store.clearLogPaths([{ userId: ME, runId: RUN }, { userId: ME, runId: TICKET }]);
    expect(sent[0].url.pathname).toBe('/rest/v1/rpc/clear_log_paths');
    expect(json(sent[0])).toEqual({ p_refs: [{ user_id: ME, run_id: RUN }, { user_id: ME, run_id: TICKET }] });
    await store.clearLogPaths([]);
    expect(sent).toHaveLength(1);
  });

  it('listLogs pages the logs bucket flat, in path order, each object at its last write', async () => {
    const object = (name: string, created: string, updated: string) => ({ name, id: name, created_at: created, updated_at: updated, last_accessed_at: updated, metadata: null });
    let body: unknown = {
      hasNext: true,
      nextCursor: 'c1',
      folders: [],
      objects: [object(`${ME}/${RUN}.avl.gz`, '2026-12-01T00:00:00.000Z', '2026-12-01T01:00:00.000Z'), object(`${ME}/${TICKET}.avl.gz`, '2026-12-01T00:00:00.000Z', 'soon')],
    };
    const { store, sent } = rig(() => ({ status: 200, body }));
    const first = await store.listLogs('1', null, 500);
    expect(first.next).toBe('c1');
    expect(first.logs[0]).toEqual({ path: `${ME}/${RUN}.avl.gz`, at: Date.parse('2026-12-01T01:00:00.000Z') });
    // A time that does not parse is unknown.
    expect(first.logs[1].path).toBe(`${ME}/${TICKET}.avl.gz`);
    expect(first.logs[1].at).toBeNaN();
    expect(sent[0].method).toBe('POST');
    expect(sent[0].url.pathname).toBe('/storage/v1/object/list-v2/logs');
    expect(json(sent[0])).toEqual({ prefix: '1', limit: 500, sortBy: { column: 'name', order: 'asc' } });

    body = { hasNext: false, folders: [], objects: [] };
    expect(await store.listLogs('1', 'c1', 500)).toEqual({ logs: [], next: null });
    expect(json(sent[1])).toEqual({ prefix: '1', limit: 500, sortBy: { column: 'name', order: 'asc' }, cursor: 'c1' });

    // The object's whole path is its key where storage gives one, its name being the last segment.
    body = { hasNext: false, folders: [], objects: [{ ...object('x.avl.gz', '2026-12-01T00:00:00.000Z', '2026-12-01T00:00:00.000Z'), key: `${ME}/x.avl.gz` }] };
    expect((await store.listLogs('1', null, 500)).logs.map((l) => l.path)).toEqual([`${ME}/x.avl.gz`]);

    body = { statusCode: '500', error: 'internal', message: 'down' };
    const { store: down } = rig(() => ({ status: 500, body }));
    await expect(down.listLogs('0', null, 500)).rejects.toThrow('list_logs');
  });

  it('runFlags reads the run\'s verified and held flags; pruneSubmissions is prune_submissions', async () => {
    let body: unknown = { verified: true, held: false };
    const { store, sent } = rig((s) => ({ status: 200, body: s.url.pathname.endsWith('prune_submissions') ? 7 : body }));
    expect(await store.runFlags(ME, RUN)).toEqual({ verified: true, held: false });
    expect(sent[0].url.pathname).toBe('/rest/v1/runs');
    expect([sent[0].url.searchParams.get('user_id'), sent[0].url.searchParams.get('id')]).toEqual([`eq.${ME}`, `eq.${RUN}`]);
    body = null;
    expect(await store.runFlags(ME, RUN)).toBeNull();
    expect(await store.pruneSubmissions(5000)).toBe(7);
    expect([sent[2].url.pathname, json(sent[2])]).toEqual(['/rest/v1/rpc/prune_submissions', { p_limit: 5000 }]);
  });

  it('logsInUse reads the log paths of the runs of the users the paths span, page by page until a page is empty', async () => {
    const THEM = '99999999-9999-4999-8999-999999999999';
    const mine = `${ME}/${RUN}.avl.gz`;
    const stray = `${ME}/${TICKET}.avl.gz`;
    const theirs = `${THEM}/${RUN}.avl.gz`;
    // The server's row cap may be lower than the page asked for: a short page is no last page.
    const pages: unknown[] = [[{ user_id: ME, id: RUN, log_path: mine }], [{ user_id: THEM, id: RUN, log_path: theirs }], []];
    const { store, sent } = rig(() => ({ status: 200, body: pages.shift() }));
    expect(await store.logsInUse([theirs, stray, mine, 'not-a-user/x.avl.gz'])).toEqual([theirs, mine]);
    expect(sent).toHaveLength(3);
    const q = sent[0].url.searchParams;
    expect(sent[0].url.pathname).toBe('/rest/v1/runs');
    expect(q.getAll('user_id')).toEqual([`gte.${ME}`, `lte.${THEM}`]);
    expect(q.get('log_path')).toBe('not.is.null');
    expect(q.get('order')).toBe('user_id.asc,id.asc');
    expect(q.get('or')).toBeNull();
    expect(sent[1].url.searchParams.get('or')).toBe(`(user_id.gt.${ME},and(user_id.eq.${ME},id.gt.${RUN}))`);
    expect(sent[2].url.searchParams.get('or')).toBe(`(user_id.gt.${THEM},and(user_id.eq.${THEM},id.gt.${RUN}))`);

    expect(await store.logsInUse(['not-a-user/x.avl.gz'])).toEqual([]);
    expect(sent).toHaveLength(3);

    // An answer that is no list of runs says nothing about which logs are in use.
    const { store: odd } = rig(() => ({ status: 200, body: { log_path: mine } }));
    await expect(odd.logsInUse([mine])).rejects.toThrow('logsInUse');
  });

  it('deleteUser removes the player\'s banner, avatar and every log under them, then the auth user; false when the user is gone', async () => {
    const paths = [`${ME}/${RUN}.avl.gz`, `${ME}/${TICKET}.avl.gz`];
    const avatars = [`${ME}/avatar.webp`, `${ME}/avatar.jpg`];
    let authStatus = 200;
    let removeStatus = 200;
    let avatarStatus = 200;
    let bannerStatus = 200;
    const { store, sent } = rig((s) => {
      if (s.url.pathname === '/storage/v1/object/banners') return { status: bannerStatus, body: bannerStatus === 200 ? [] : { statusCode: '500', error: 'internal', message: 'down' } };
      if (s.url.pathname === '/storage/v1/object/avatars') return { status: avatarStatus, body: avatarStatus === 200 ? [] : { statusCode: '500', error: 'internal', message: 'down' } };
      if (s.url.pathname === '/storage/v1/object/list-v2/logs') {
        const objects = paths.map((name) => ({ name, id: name, created_at: '2026-12-01T00:00:00.000Z', updated_at: '2026-12-01T00:00:00.000Z', last_accessed_at: '2026-12-01T00:00:00.000Z', metadata: null }));
        return { status: 200, body: { hasNext: false, folders: [], objects } };
      }
      if (s.url.pathname === '/storage/v1/object/logs') return { status: removeStatus, body: removeStatus === 200 ? [] : { statusCode: '500', error: 'internal', message: 'down' } };
      return { status: authStatus, body: authStatus === 200 ? { id: ME, aud: 'authenticated', app_metadata: {}, user_metadata: {}, created_at: '2026-01-01T00:00:00Z' } : { code: 'user_not_found', msg: 'User not found' } };
    });
    expect(await store.deleteUser(ME)).toBe(true);
    expect([sent[0].method, sent[0].url.pathname, json(sent[0])]).toEqual(['DELETE', '/storage/v1/object/banners', { prefixes: [`${ME}/banner.webp`, `${ME}/banner.jpg`] }]);
    expect([sent[1].method, sent[1].url.pathname, json(sent[1])]).toEqual(['DELETE', '/storage/v1/object/avatars', { prefixes: avatars }]);
    expect(json(sent[2])).toMatchObject({ prefix: `${ME}/` });
    expect([sent[3].method, sent[3].url.pathname, json(sent[3])]).toEqual(['DELETE', '/storage/v1/object/logs', { prefixes: paths }]);
    // auth-js reads the user before it deletes it (supabase-js issue 2751); nothing of it is kept.
    expect(sent.slice(4).map((s) => [s.method, s.url.pathname])).toEqual([
      ['GET', `/auth/v1/admin/users/${ME}`],
      ['DELETE', `/auth/v1/admin/users/${ME}`],
    ]);
    expect(json(sent[5])).toEqual({ should_soft_delete: false });
    expect(sent[5].headers.get('authorization')).toBe(`Bearer ${SECRET}`);

    authStatus = 404;
    expect(await store.deleteUser(ME)).toBe(false);

    // A log that could not be removed stops the deletion before the user goes.
    removeStatus = 500;
    authStatus = 200;
    const before = sent.length;
    await expect(store.deleteUser(ME)).rejects.toThrow('deleteUser');
    expect(sent.slice(before).map((s) => s.url.pathname)).toEqual(['/storage/v1/object/banners', '/storage/v1/object/avatars', '/storage/v1/object/list-v2/logs', '/storage/v1/object/logs']);

    // An avatar that could not be removed stops it before the logs or the user.
    removeStatus = 200;
    avatarStatus = 500;
    const mid = sent.length;
    await expect(store.deleteUser(ME)).rejects.toThrow('deleteUser');
    expect(sent.slice(mid).map((s) => s.url.pathname)).toEqual(['/storage/v1/object/banners', '/storage/v1/object/avatars']);

    // A banner that could not be removed stops it before anything else.
    avatarStatus = 200;
    bannerStatus = 500;
    const first = sent.length;
    await expect(store.deleteUser(ME)).rejects.toThrow('deleteUser');
    expect(sent.slice(first).map((s) => s.url.pathname)).toEqual(['/storage/v1/object/banners']);
  });

  it('keepBan is keep_ban; an error, or an answer that is no count, throws', async () => {
    let answer: Answer = { status: 200, body: 2 };
    const { store, sent } = rig(() => answer);
    await store.keepBan(ME);
    expect([sent[0].method, sent[0].url.pathname, json(sent[0])]).toEqual(['POST', '/rest/v1/rpc/keep_ban', { p_user: ME }]);
    expect(sent[0].headers.get('apikey')).toBe(SECRET);
    answer = { status: 200, body: 0 };
    await store.keepBan(ME);
    // The function missing (a server ahead of its migration), or the database failing.
    answer = { status: 404, body: { code: 'PGRST202', message: 'Could not find the function public.keep_ban(p_user) in the schema cache', details: null, hint: null } };
    await expect(store.keepBan(ME)).rejects.toThrow('keep_ban');
    answer = { status: 500, body: pgError('XX000', 'down') };
    await expect(store.keepBan(ME)).rejects.toThrow('keep_ban');
    answer = { status: 200, body: null };
    await expect(store.keepBan(ME)).rejects.toThrow('keep_ban');
  });

  it('awardBadges, awardRanks and sweepBadges call their rpc with these arguments; an rpc error throws', async () => {
    let answer: Answer = { status: 200, body: 2 };
    const { store, sent } = rig(() => answer);
    expect(await store.awardBadges(ME, { runId: RUN, rank: 3 })).toBe(true);
    answer = { status: 200, body: 0 };
    expect(await store.awardBadges(ME, null)).toBe(true);
    // null: a rank grant passed over its locked run, to be tried once more.
    answer = { status: 200, body: null };
    expect(await store.awardBadges(ME, { runId: RUN, rank: 3 })).toBe(false);
    answer = { status: 200, body: 5 };
    expect(await store.awardRanks(Date.parse('2027-01-01T00:00:00.000Z'))).toBe(5);
    answer = { status: 200, body: RUN };
    expect(await store.sweepBadges(null, 1000)).toBe(RUN);
    answer = { status: 200, body: null };
    expect(await store.sweepBadges(RUN, 50)).toBeNull();
    expect(sent.map((s) => [s.method, s.url.pathname, json(s)])).toEqual([
      ['POST', '/rest/v1/rpc/award_badges', { p_user: ME, p_run: RUN, p_rank: 3 }],
      ['POST', '/rest/v1/rpc/award_badges', { p_user: ME, p_run: null, p_rank: null }],
      ['POST', '/rest/v1/rpc/award_badges', { p_user: ME, p_run: RUN, p_rank: 3 }],
      ['POST', '/rest/v1/rpc/award_ranks', { p_now: '2027-01-01T00:00:00.000Z' }],
      ['POST', '/rest/v1/rpc/award_sweep', { p_after: null, p_limit: 1000 }],
      ['POST', '/rest/v1/rpc/award_sweep', { p_after: RUN, p_limit: 50 }],
    ]);
    for (const s of sent) expect(s.headers.get('apikey')).toBe(SECRET);
    // The function missing (a server ahead of its migration), or the database failing.
    for (const fail of [
      { status: 404, body: { code: 'PGRST202', message: 'Could not find the function', details: null, hint: null } },
      { status: 500, body: pgError('XX000', 'down') },
    ]) {
      answer = fail;
      await expect(store.awardBadges(ME, null)).rejects.toThrow('award_badges');
      await expect(store.awardRanks(0)).rejects.toThrow('award_ranks');
      await expect(store.sweepBadges(null, 10)).rejects.toThrow('award_sweep');
    }
    // An answer that is no count, or no id.
    answer = { status: 200, body: 'x' };
    await expect(store.awardBadges(ME, null)).rejects.toThrow('award_badges');
    await expect(store.awardRanks(0)).rejects.toThrow('award_ranks');
    await expect(store.sweepBadges(null, 10)).rejects.toThrow('award_sweep');
  });

  it('claimAvatar is avatar_claim; an unknown answer throws', async () => {
    let body: unknown = 'too_fast';
    const { store, sent } = rig(() => ({ status: 200, body }));
    expect(await store.claimAvatar(ME, true)).toBe('too_fast');
    expect([sent[0].url.pathname, json(sent[0])]).toEqual(['/rest/v1/rpc/avatar_claim', { p_user: ME, p_upload: true }]);
    for (const a of ['ok', 'no_profile'] as const) {
      body = a;
      expect(await store.claimAvatar(ME, false)).toBe(a);
    }
    expect(json(sent[2])).toEqual({ p_user: ME, p_upload: false });
    body = 'maybe';
    await expect(store.claimAvatar(ME, true)).rejects.toThrow('avatar_claim');
  });

  it('putAvatar upserts into the avatars bucket as the type given, cached 300 s; listAvatars and removeAvatars page and delete it', async () => {
    const object = { name: `${ME}/avatar.webp`, id: 'x', created_at: '2026-12-01T00:00:00.000Z', updated_at: '2026-12-01T02:00:00.000Z', last_accessed_at: null, metadata: null };
    const { store, sent } = rig((s) => {
      if (s.method === 'DELETE') return { status: 200, body: [] };
      if (s.url.pathname.startsWith('/storage/v1/object/list-v2/')) return { status: 200, body: { hasNext: false, folders: [], objects: [object] } };
      return { status: 200, body: { Id: 'x', Key: 'k' } };
    });
    expect(await store.putAvatar(`${ME}/avatar.webp`, new Uint8Array([1, 2, 3]), 'image/webp')).toBe(true);
    expect([sent[0].method, sent[0].url.pathname, sent[0].headers.get('x-upsert'), sent[0].headers.get('content-type'), sent[0].headers.get('cache-control')]).toEqual([
      'POST',
      `/storage/v1/object/avatars/${ME}/avatar.webp`,
      'true',
      'image/webp',
      'max-age=300',
    ]);
    expect(sent[0].headers.get('authorization')).toBe(`Bearer ${SECRET}`);
    expect(await store.listAvatars('1', null, 500)).toEqual({ avatars: [{ path: `${ME}/avatar.webp`, at: Date.parse('2026-12-01T02:00:00.000Z') }], next: null });
    expect([sent[1].url.pathname, json(sent[1])]).toEqual(['/storage/v1/object/list-v2/avatars', { prefix: '1', limit: 500, sortBy: { column: 'name', order: 'asc' } }]);
    expect(await store.removeAvatars([`${ME}/avatar.webp`, `${ME}/avatar.jpg`])).toEqual([`${ME}/avatar.webp`, `${ME}/avatar.jpg`]);
    expect([sent[2].method, sent[2].url.pathname, json(sent[2])]).toEqual(['DELETE', '/storage/v1/object/avatars', { prefixes: [`${ME}/avatar.webp`, `${ME}/avatar.jpg`] }]);
    const { store: down } = rig(() => ({ status: 500, body: { statusCode: '500', error: 'internal', message: 'down' } }));
    expect(await down.putAvatar(`${ME}/avatar.webp`, new Uint8Array([1]), 'image/webp')).toBe(false);
    expect(await down.removeAvatars([`${ME}/avatar.webp`])).toEqual([]);
    await expect(down.listAvatars('0', null, 500)).rejects.toThrow('list_avatars');
  });

  it('avatarPublicUrl is the file under this project\'s own origin, ?v= given; setAvatarUrl writes avatar_url', async () => {
    let rows: unknown = [{ id: ME }];
    const { store, sent } = rig(() => ({ status: 200, body: rows }));
    const url = store.avatarPublicUrl(`${ME}/avatar.webp`, 1764849600123);
    expect(url).toBe(`${URL_}/storage/v1/object/public/avatars/${ME}/avatar.webp?v=1764849600123`);
    expect(isStorageAvatar(url, URL_)).toBe(true);
    // Only an avatar's path has one.
    expect(() => store.avatarPublicUrl(`${ME}/other.png`, 1)).toThrow();
    expect(() => store.avatarPublicUrl(`../${ME}/avatar.webp`, 1)).toThrow();
    // The origin of the configured URL, whatever path it was given with.
    const other = new SupabaseServerStore(serviceClient(URL_, SECRET, async () => new Response(null)), `${URL_}/`);
    expect(other.avatarPublicUrl(`${ME}/avatar.jpg`, 2)).toBe(`${URL_}/storage/v1/object/public/avatars/${ME}/avatar.jpg?v=2`);

    expect(await store.setAvatarUrl(ME, url)).toBe(true);
    expect([sent[0].method, sent[0].url.pathname, sent[0].url.searchParams.get('id'), json(sent[0])]).toEqual(['PATCH', '/rest/v1/profiles', `eq.${ME}`, { avatar_url: url }]);
    expect(await store.setAvatarUrl(ME, null)).toBe(true);
    expect(json(sent[1])).toEqual({ avatar_url: null });
    rows = [];
    expect(await store.setAvatarUrl(ME, null)).toBe(false);
  });

  it("avatarPathsOf reads avatar_url and the flags 100 ids at a time, a path only for a shown player's own storage avatar; hiddenAvatars is hidden_avatar_owners; clearAvatarUrls clears whatever avatar_url holds", async () => {
    const ids = Array.from({ length: 150 }, (_, i) => `${String(i).padStart(8, '0')}-1111-4111-8111-111111111111`);
    const own = (id: string) => `${URL_}/storage/v1/object/public/avatars/${id}/avatar.webp?v=1`;
    /** Each row by its place among the ids: a shown player's own storage avatar, then the ones that name no file. */
    const rowOf = (id: string, i: number) =>
      [
        { id, avatar_url: own(id), banned: false, avatar_hidden: false },
        { id, avatar_url: own(id), banned: true, avatar_hidden: false },
        { id, avatar_url: `https://cdn.discordapp.com/storage/v1/object/public/x/../avatars/${id}/avatar.webp`, banned: false, avatar_hidden: false },
        { id, avatar_url: own(id).replace('test', 'tsrqponmlkjihgfedcba'), banned: false, avatar_hidden: false },
        { id, avatar_url: null, banned: false, avatar_hidden: true },
      ][i % 5];
    let owners: unknown = [ids[3]];
    const { store, sent } = rig((s) => {
      if (s.method === 'PATCH') return { status: 204 };
      if (s.url.pathname === '/rest/v1/rpc/hidden_avatar_owners') return { status: 200, body: owners };
      const asked = s.url.searchParams.get('id')!.slice(4, -1).split(',');
      return { status: 200, body: asked.map((id) => rowOf(id, ids.indexOf(id))) };
    });
    const got = await store.avatarPathsOf([...ids, 'nope', ids[0]]);
    expect(got).toHaveLength(150);
    expect(got.slice(0, 6)).toEqual([
      { userId: ids[0], path: `${ids[0]}/avatar.webp` },
      { userId: ids[1], path: null },
      { userId: ids[2], path: null },
      { userId: ids[3], path: null },
      { userId: ids[4], path: null },
      { userId: ids[5], path: `${ids[5]}/avatar.webp` },
    ]);
    expect(got.filter((x) => x.path !== null)).toHaveLength(30);
    expect(sent.map((s) => [s.url.searchParams.get('select'), s.url.searchParams.get('id')!.split(',').length])).toEqual([
      ['id,avatar_url,banned,avatar_hidden', 100],
      ['id,avatar_url,banned,avatar_hidden', 50],
    ]);
    expect(await store.hiddenAvatars(500)).toEqual([ids[3]]);
    expect([sent[2].method, sent[2].url.pathname, json(sent[2])]).toEqual(['POST', '/rest/v1/rpc/hidden_avatar_owners', { p_limit: 500 }]);
    await store.clearAvatarUrls(ids.slice(0, 120));
    expect(sent.slice(3).map((s) => [s.method, s.url.searchParams.get('id')!.split(',').length, s.url.searchParams.get('avatar_url'), json(s)])).toEqual([
      ['PATCH', 100, null, { avatar_url: null }],
      ['PATCH', 20, null, { avatar_url: null }],
    ]);
    // An answer of another shape is an error, never taken as fewer players to clean.
    for (const bad of [[ids[3], 7], [{ id: ids[3] }], { id: ids[3] }]) {
      owners = bad;
      await expect(store.hiddenAvatars(500), JSON.stringify(bad)).rejects.toThrow('hidden_avatar_owners');
    }
  });

  it('claimBanner is banner_claim, not_supporter among its answers; an unknown answer throws', async () => {
    let body: unknown = 'not_supporter';
    const { store, sent } = rig(() => ({ status: 200, body }));
    expect(await store.claimBanner(ME, true)).toBe('not_supporter');
    expect([sent[0].url.pathname, json(sent[0])]).toEqual(['/rest/v1/rpc/banner_claim', { p_user: ME, p_upload: true }]);
    for (const a of ['ok', 'too_fast', 'no_profile'] as const) {
      body = a;
      expect(await store.claimBanner(ME, false)).toBe(a);
    }
    body = 'maybe';
    await expect(store.claimBanner(ME, true)).rejects.toThrow('banner_claim');
  });

  it('putBanner upserts a banner into the banners bucket as the type it is given, cached 300 s; listBanners and removeBanners page and delete it', async () => {
    const object = { name: `${ME}/banner.webp`, id: 'x', created_at: '2026-12-01T00:00:00.000Z', updated_at: '2026-12-01T02:00:00.000Z', last_accessed_at: null, metadata: null };
    const { store, sent } = rig((s) => {
      if (s.method === 'DELETE') return { status: 200, body: [] };
      if (s.url.pathname.startsWith('/storage/v1/object/list-v2/')) return { status: 200, body: { hasNext: false, folders: [], objects: [object] } };
      return { status: 200, body: { Id: 'x', Key: 'k' } };
    });
    expect(await store.putBanner(`${ME}/banner.webp`, new Uint8Array([1, 2, 3]), 'image/webp')).toBe(true);
    expect([sent[0].method, sent[0].url.pathname, sent[0].headers.get('x-upsert'), sent[0].headers.get('content-type'), sent[0].headers.get('cache-control')]).toEqual([
      'POST',
      `/storage/v1/object/banners/${ME}/banner.webp`,
      'true',
      'image/webp',
      'max-age=300',
    ]);
    expect(await store.putBanner(`${ME}/banner.jpg`, new Uint8Array([1, 2, 3]), 'image/jpeg')).toBe(true);
    expect([sent[1].url.pathname, sent[1].headers.get('content-type')]).toEqual([`/storage/v1/object/banners/${ME}/banner.jpg`, 'image/jpeg']);
    sent.splice(1, 1);
    expect(await store.listBanners('1', null, 500)).toEqual({ banners: [{ path: `${ME}/banner.webp`, at: Date.parse('2026-12-01T02:00:00.000Z') }], next: null });
    expect([sent[1].url.pathname, json(sent[1])]).toEqual(['/storage/v1/object/list-v2/banners', { prefix: '1', limit: 500, sortBy: { column: 'name', order: 'asc' } }]);
    expect(await store.removeBanners([`${ME}/banner.webp`])).toEqual([`${ME}/banner.webp`]);
    expect([sent[2].method, sent[2].url.pathname, json(sent[2])]).toEqual(['DELETE', '/storage/v1/object/banners', { prefixes: [`${ME}/banner.webp`] }]);
    const { store: down } = rig(() => ({ status: 500, body: { statusCode: '500', error: 'internal', message: 'down' } }));
    expect(await down.putBanner(`${ME}/banner.webp`, new Uint8Array([1]), 'image/webp')).toBe(false);
    expect(await down.removeBanners([`${ME}/banner.webp`])).toEqual([]);
    await expect(down.listBanners('0', null, 500)).rejects.toThrow('list_banners');
  });

  it('stampBanner writes banner_at and banner_ext (null clears both); clearBannerStamps 100 ids at a time; stampedBanners reads the paths stamps name; lapsedBanners is banner_lapsed_owners', async () => {
    const ids = Array.from({ length: 150 }, (_, i) => `${String(i).padStart(8, '0')}-1111-4111-8111-111111111111`);
    let rows: unknown = [{ id: ME }];
    let owners: unknown = [ids[3]];
    const { store, sent } = rig((s) => {
      if (s.url.pathname === '/rest/v1/rpc/banner_lapsed_owners') return { status: 200, body: owners };
      if (s.method === 'PATCH' && s.url.searchParams.get('select') === null) return { status: 204 };
      if (s.method === 'GET') {
        const asked = s.url.searchParams.get('id')!.slice(4, -1).split(',');
        return { status: 200, body: asked.filter((_, i) => i % 2 === 0).map((id, i) => ({ id, banner_ext: i === 1 ? 'jpg' : i === 2 ? 'png' : 'webp' })) };
      }
      return { status: 200, body: rows };
    });
    expect(await store.stampBanner(ME, { at: 1764849600123, ext: 'jpg' })).toBe(true);
    expect([sent[0].method, sent[0].url.pathname, sent[0].url.searchParams.get('id'), json(sent[0])]).toEqual([
      'PATCH',
      '/rest/v1/profiles',
      `eq.${ME}`,
      { banner_at: '2025-12-04T12:00:00.123Z', banner_ext: 'jpg' },
    ]);
    expect(await store.stampBanner(ME, null)).toBe(true);
    expect(json(sent[1])).toEqual({ banner_at: null, banner_ext: null });
    rows = [];
    expect(await store.stampBanner(ME, null)).toBe(false);

    const at = sent.length;
    await store.clearBannerStamps(ids.slice(0, 120));
    expect(sent.slice(at).map((s) => [s.method, s.url.searchParams.get('id')!.split(',').length, json(s)])).toEqual([
      ['PATCH', 100, { banner_at: null, banner_ext: null }],
      ['PATCH', 20, { banner_at: null, banner_ext: null }],
    ]);

    const read = sent.length;
    const stamped = await store.stampedBanners([...ids, 'nope', ids[0]]);
    // Each batch's third row names no format of the list: no path.
    expect(stamped).toHaveLength(73);
    expect(stamped.slice(0, 3)).toEqual([`${ids[0]}/banner.webp`, `${ids[2]}/banner.jpg`, `${ids[6]}/banner.webp`]);
    expect(sent.slice(read).map((s) => [s.url.searchParams.get('select'), s.url.searchParams.get('banner_at'), s.url.searchParams.get('id')!.split(',').length])).toEqual([
      ['id,banner_ext', 'not.is.null', 100],
      ['id,banner_ext', 'not.is.null', 50],
    ]);

    const before = Date.parse('2026-10-05T12:00:00.000Z');
    expect(await store.lapsedBanners(before, 500)).toEqual([ids[3]]);
    const last = sent[sent.length - 1];
    expect([last.method, last.url.pathname, json(last)]).toEqual(['POST', '/rest/v1/rpc/banner_lapsed_owners', { p_before: '2026-10-05T12:00:00.000Z', p_limit: 500 }]);
    for (const bad of [[ids[3], 7], [{ id: ids[3] }], { id: ids[3] }]) {
      owners = bad;
      await expect(store.lapsedBanners(before, 500), JSON.stringify(bad)).rejects.toThrow('banner_lapsed_owners');
    }
  });

  it('writeDaily is daily_write with the row in snake case; its answer read as a boolean', async () => {
    let body: unknown = true;
    const { store, sent } = rig(() => ({ status: 200, body }));
    const row = { runId: RUN, day: 35, at: '2026-12-05T12:00:15.000Z', score: 4200, accuracy: 0.9, cm360: 30, held: true };
    expect(await store.writeDaily(ME, row)).toBe(true);
    expect(sent[0].url.pathname).toBe('/rest/v1/rpc/daily_write');
    expect(json(sent[0])).toEqual({ p_user: ME, p_row: { run_id: RUN, day: 35, at: '2026-12-05T12:00:15.000Z', score: 4200, accuracy: 0.9, cm360: 30, held: true } });
    body = false;
    expect(await store.writeDaily(ME, row)).toBe(false);
    body = 'yes';
    await expect(store.writeDaily(ME, row)).rejects.toThrow(/daily_write/);
  });

  it('dailyTop is daily_top: one row, an empty board null of 0; a malformed row throws', async () => {
    let body: unknown = [{ top: 4200.5, total: 7 }];
    const { store, sent } = rig(() => ({ status: 200, body }));
    expect(await store.dailyTop(35)).toEqual({ top: 4200.5, total: 7 });
    expect(sent[0].url.pathname).toBe('/rest/v1/rpc/daily_top');
    expect(json(sent[0])).toEqual({ p_day: 35 });
    body = [{ top: null, total: 0 }];
    expect(await store.dailyTop(35)).toEqual({ top: null, total: 0 });
    for (const bad of [[], [{ top: 1, total: '7' }], { top: 1, total: 7 }]) {
      body = bad;
      await expect(store.dailyTop(35)).rejects.toThrow(/daily_top/);
    }
  });

  it('dailyBest is daily_best, a malformed answer thrown; dailyVerdict is daily_verdict; dailyRankOf is daily_rank', async () => {
    let body: unknown = 4200;
    const { store, sent } = rig(() => ({ status: 200, body }));
    expect(await store.dailyBest(ME, 35)).toBe(4200);
    expect([sent[0].url.pathname, json(sent[0])]).toEqual(['/rest/v1/rpc/daily_best', { p_user: ME, p_day: 35 }]);
    body = null;
    expect(await store.dailyBest(ME, 35)).toBeNull();
    for (const bad of ['4200', true, [4200], { v: 1 }]) {
      body = bad;
      await expect(store.dailyBest(ME, 35)).rejects.toThrow(/daily_best/);
    }
    sent.length = 0;
    body = [{ day: 35, held: true }];
    expect(await store.dailyVerdict(ME, RUN)).toEqual({ day: 35, held: true });
    expect([sent[0].url.pathname, json(sent[0])]).toEqual(['/rest/v1/rpc/daily_verdict', { p_user: ME, p_run: RUN }]);
    body = [];
    expect(await store.dailyVerdict(ME, RUN)).toBeNull();
    for (const bad of [[{ day: '35', held: true }], [{ day: 35, held: 'x' }], { day: 35, held: true }]) {
      body = bad;
      await expect(store.dailyVerdict(ME, RUN)).rejects.toThrow(/daily_verdict/);
    }
    sent.length = 0;
    body = [{ rank: 3, total: 41 }];
    expect(await store.dailyRankOf(ME, 35)).toEqual({ rank: 3, total: 41 });
    expect([sent[0].url.pathname, json(sent[0])]).toEqual(['/rest/v1/rpc/daily_rank', { p_day: 35, p_user: ME }]);
    body = [];
    expect(await store.dailyRankOf(ME, 35)).toBeNull();
  });

  it('a daily rpc error throws', async () => {
    const { store } = rig(() => ({ status: 404, body: pgError('PGRST202', 'Could not find the function public.daily_top') }));
    await expect(store.dailyTop(35)).rejects.toThrow(/daily_top/);
    await expect(store.dailyBest(ME, 35)).rejects.toThrow(/daily_best/);
    await expect(store.dailyVerdict(ME, RUN)).rejects.toThrow(/daily_verdict/);
    await expect(store.dailyRankOf(ME, 35)).rejects.toThrow(/daily_rank/);
    await expect(store.writeDaily(ME, { runId: RUN, day: 35, at: '2026-12-05T12:00:15.000Z', score: 1, accuracy: 1, cm360: 30, held: false })).rejects.toThrow(/daily_write/);
  });

  describe('rooms', () => {
    const ROOM = '55555555-5555-4555-8555-555555555555';
    const OTHER = '44444444-4444-4444-8444-444444444444';
    const SETTINGS = resolveRoomSettings({ drill: 'gridshot', durationMs: 30000, twist: null, match: 'one' }, '2026-12-09T00:00:00.000Z') as StoredRoomSettings;
    // Past 2^31, as every epoch ms and half the seeds are.
    const T = 1_765_000_000_123;
    const SEED = 4_294_967_295;
    const RESULT = { status: 'ok' as const, reason: null, score: 12.5, hits: 10, shots: 12, accuracy: 10 / 12, standing: null };

    it('the room store methods call their rpcs with these arguments and map their answers', async () => {
      let body: unknown = { id: ROOM };
      const { store, sent } = rig(() => ({ status: 200, body }));
      const last = () => [sent[sent.length - 1].method, sent[sent.length - 1].url.pathname, json(sent[sent.length - 1])];

      expect(await store.roomCreate(ME, 'AB2C', SETTINGS)).toEqual({ id: ROOM });
      expect(last()).toEqual(['POST', '/rest/v1/rpc/room_create', { p_user: ME, p_code: 'AB2C', p_settings: SETTINGS }]);
      body = { error: 'have_room', code: 'XY3Z' };
      expect(await store.roomCreate(ME, 'AB2C', SETTINGS)).toEqual({ error: 'have_room', code: 'XY3Z' });
      for (const error of ['taken', 'busy', 'too_fast']) {
        body = { error };
        expect(await store.roomCreate(ME, 'AB2C', SETTINGS)).toEqual({ error });
      }

      body = { id: ROOM };
      expect(await store.roomJoin(ME, 'ab2c')).toEqual({ id: ROOM });
      expect(last()).toEqual(['POST', '/rest/v1/rpc/room_join', { p_user: ME, p_code: 'ab2c' }]);
      for (const error of ['not_found', 'full', 'kicked', 'locked', 'too_fast']) {
        body = { error };
        expect(await store.roomJoin(ME, 'AB2C')).toEqual({ error });
      }

      for (const answer of ['ok', 'not_found', 'not_host', 'busy', 'banned']) {
        body = answer;
        expect(await store.roomSettings(ME, 'AB2C', SETTINGS)).toBe(answer);
      }
      expect(last()).toEqual(['POST', '/rest/v1/rpc/room_settings', { p_user: ME, p_code: 'AB2C', p_settings: SETTINGS }]);

      body = { round: 3, go_at: T };
      expect(await store.roomStart(ME, 'AB2C', SEED, true)).toEqual({ round: 3, goAt: T });
      expect(last()).toEqual(['POST', '/rest/v1/rpc/room_start', { p_user: ME, p_code: 'AB2C', p_seed: SEED, p_force: true }]);
      for (const error of ['not_found', 'not_host', 'busy', 'not_ready', 'need_2', 'over', 'banned', 'too_fast']) {
        body = { error };
        expect(await store.roomStart(ME, 'AB2C', 1, false)).toEqual({ error });
      }

      const round = { room_id: ROOM, round: 2, config: SETTINGS.config, seed: SEED, go_at: T, deadline: T + 55_000, roster: [ME, OTHER], closed: false, mine: null, claim: null, now: T + 1 };
      body = round;
      const want = { roomId: ROOM, round: 2, config: SETTINGS.config, seed: SEED, goAt: T, deadline: T + 55_000, roster: [ME, OTHER], closed: false, mine: null, claim: null, now: T + 1 };
      expect(await store.roomRound(ME, 'AB2C', null)).toEqual(want);
      expect(last()).toEqual(['POST', '/rest/v1/rpc/room_round', { p_user: ME, p_code: 'AB2C', p_claim: null }]);
      for (const claim of ['ok', 'pending', 'too_fast']) {
        body = { ...round, claim };
        expect(await store.roomRound(ME, 'AB2C', 2)).toEqual({ ...want, claim });
        expect(last()).toEqual(['POST', '/rest/v1/rpc/room_round', { p_user: ME, p_code: 'AB2C', p_claim: 2 }]);
      }
      // The seed is the client's number however the driver gives a bigint: a decimal string is the same.
      body = { ...round, seed: String(SEED), go_at: String(T), deadline: String(T + 55_000), closed: true, mine: 'dnf' };
      expect(await store.roomRound(ME, 'AB2C', null)).toEqual({ ...want, closed: true, mine: 'dnf' });
      body = null;
      expect(await store.roomRound(ME, 'AB2C', null)).toBeNull();

      const { standing: _none, ...bare } = RESULT;
      body = { fresh: true, result: bare };
      expect(await store.roomSubmit(ME, ROOM, 2, RESULT)).toEqual({ fresh: true, result: bare });
      // a null standing is left out of p_result; a number goes as `standing`
      expect(last()).toEqual(['POST', '/rest/v1/rpc/room_submit', { p_user: ME, p_room: ROOM, p_round: 2, p_result: bare }]);
      body = { fresh: true, result: bare };
      // the answer is the stored numbers, no standing
      expect(await store.roomSubmit(ME, ROOM, 2, { ...RESULT, standing: 1_000_040 })).toEqual({ fresh: true, result: bare });
      expect(last()).toEqual(['POST', '/rest/v1/rpc/room_submit', { p_user: ME, p_room: ROOM, p_round: 2, p_result: { ...bare, standing: 1_000_040 } }]);
      body = { fresh: false, result: { status: 'dnf', reason: 'no_result', score: 0, hits: 0, shots: 0, accuracy: 0 } };
      expect(await store.roomSubmit(ME, ROOM, 2, RESULT)).toEqual(body);
      body = { error: 'no_round' };
      expect(await store.roomSubmit(ME, ROOM, 9, RESULT)).toEqual({ error: 'no_round' });

      body = { closed: 2, deleted: 5 };
      expect(await store.roomsCleanup()).toEqual({ closed: 2, deleted: 5 });
      expect(last()).toEqual(['POST', '/rest/v1/rpc/rooms_cleanup', {}]);
    });

    it('roomArcade is room_arcade_of with the service client: the rows with their targets, the results as { userId, status, standing }', async () => {
      const row = { from: ME, to: OTHER, seq: 2, kind: 'drift', level: 3, sentMs: 4000, atMs: 4100 };
      let body: unknown = { attacks: [row], results: [{ user: OTHER, status: 'ok', standing: 1_000_040.5 }, { user: ME, status: 'dnf', standing: null }] };
      const { store, sent } = rig(() => ({ status: 200, body }));
      expect(await store.roomArcade(ROOM, 2)).toEqual({
        attacks: [row],
        results: [{ userId: OTHER, status: 'ok', standing: 1_000_040.5 }, { userId: ME, status: 'dnf', standing: null }],
      });
      const last = sent[sent.length - 1];
      expect([last.method, last.url.pathname, json(last)]).toEqual(['POST', '/rest/v1/rpc/room_arcade_of', { p_room: ROOM, p_round: 2 }]);
      body = { attacks: [], results: [] };
      expect(await store.roomArcade(ROOM, 9)).toEqual({ attacks: [], results: [] });
      for (const bad of [null, {}, { attacks: [], results: [{ user: ME, status: 'won', standing: null }] }, { attacks: [{ ...row, kind: 'nuke' }], results: [] }, { attacks: [{ ...row, to: 3 }], results: [] }, { attacks: [], results: [{ user: ME, status: 'ok', standing: 'x' }] }]) {
        body = bad;
        await expect(store.roomArcade(ROOM, 2)).rejects.toThrow(/room_arcade_of/);
      }
    });

    it('an answer the room rpcs never give throws', async () => {
      let body: unknown = null;
      const { store } = rig(() => ({ status: 200, body }));
      const round = { room_id: ROOM, round: 2, config: SETTINGS.config, seed: SEED, go_at: T, deadline: T + 55_000, roster: [ME], closed: false, mine: null, claim: null, now: T };
      const bad: [() => Promise<unknown>, unknown][] = [
        [() => store.roomCreate(ME, 'AB2C', SETTINGS), { error: 'nope' }],
        [() => store.roomCreate(ME, 'AB2C', SETTINGS), { error: 'have_room' }],
        [() => store.roomCreate(ME, 'AB2C', SETTINGS), { id: 'x' }],
        [() => store.roomJoin(ME, 'AB2C'), null],
        [() => store.roomSettings(ME, 'AB2C', SETTINGS), 'maybe'],
        [() => store.roomStart(ME, 'AB2C', 1, false), { round: 1, go_at: 'soon' }],
        [() => store.roomRound(ME, 'AB2C', null), { ...round, seed: 2 ** 32 }],
        [() => store.roomRound(ME, 'AB2C', null), { ...round, seed: -1 }],
        [() => store.roomRound(ME, 'AB2C', null), { ...round, mine: 'won' }],
        [() => store.roomRound(ME, 'AB2C', null), { ...round, roster: ['me'] }],
        [() => store.roomRound(ME, 'AB2C', 2), { ...round, claim: 'maybe' }],
        [() => store.roomRound(ME, 'AB2C', null), { ...round, now: undefined }],
        [() => store.roomSubmit(ME, ROOM, 2, RESULT), { fresh: true }],
        [() => store.roomsCleanup(), { closed: 1 }],
      ];
      for (const [call, answer] of bad) {
        body = answer;
        await expect(call()).rejects.toThrow();
      }
    });

    it('an rpc error throws, named by its function', async () => {
      const { store } = rig(() => ({ status: 404, body: pgError('PGRST202', 'Could not find the function') }));
      await expect(store.roomCreate(ME, 'AB2C', SETTINGS)).rejects.toThrow(/room_create/);
      await expect(store.roomJoin(ME, 'AB2C')).rejects.toThrow(/room_join/);
      await expect(store.roomSettings(ME, 'AB2C', SETTINGS)).rejects.toThrow(/room_settings/);
      await expect(store.roomStart(ME, 'AB2C', 1, false)).rejects.toThrow(/room_start/);
      await expect(store.roomRound(ME, 'AB2C', null)).rejects.toThrow(/room_round/);
      await expect(store.roomSubmit(ME, ROOM, 1, RESULT)).rejects.toThrow(/room_submit/);
      await expect(store.roomsCleanup()).rejects.toThrow(/rooms_cleanup/);
    });
  });
});
