// The Supabase backend against a stubbed network: supabase-js builds the real requests, and a fake
// fetch answers them as PostgREST, Auth and Storage would. The adapter's behaviour against the real
// project is the contract suite's (Task 24).

import { createClient } from '@supabase/supabase-js';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { RULES_VERSION } from '../../sim';
import type { RunSummary } from '../../store';
import type { Ticket } from '../backend';
import { dailyFor } from '../../daily/def';
import { AUTH_STORAGE_KEY, SupabaseBackend, storedUser, type Api } from './backend';
import { reaching, timed } from './map';
import { BANNER_BYTES_MAX } from '../bannerUpload';
import { pngOf, webpOf } from '../testing';
import { resolveRoomSettings, type RoomSettingsInput, type StoredRoomSettings } from '../../rooms/settings';
import type { RoomAction } from '../../rooms/state';

const URL_ = 'https://test.supabase.co';
const KEY = 'sb_publishable_test';
const ME = '11111111-1111-4111-8111-111111111111';
const TOKEN = 'access-token-1';

interface Sent { method: string; url: URL; headers: Headers; body: string | null }
type Answer = { status: number; body?: unknown; bytes?: Uint8Array };

/** A fetch that records each request and answers it with `answer`. */
function network(answer: (req: Sent) => Answer) {
  const sent: Sent[] = [];
  const fetchImpl = async (input: RequestInfo | URL, init?: RequestInit) => {
    const req = new Request(input, init);
    const body = req.method === 'GET' || req.method === 'HEAD' ? null : await req.text();
    const s: Sent = { method: req.method, url: new URL(req.url), headers: req.headers, body };
    sent.push(s);
    const a = answer(s);
    if (a.bytes) return new Response(new Uint8Array(a.bytes), { status: a.status });
    return new Response(a.body === undefined ? null : JSON.stringify(a.body), { status: a.status, headers: { 'content-type': 'application/json' } });
  };
  return { sent, fetchImpl };
}

/** A backend whose client holds a stored session (no network to sign in), or none. */
function rig(answer: (req: Sent) => Answer, opts: { signedIn?: boolean; api?: Api; avatar?: string; rest?: { url: string; key: string } | null } = {}) {
  const net = network(answer);
  const mem = new Map<string, string>();
  if (opts.signedIn ?? true) {
    const user = {
      id: ME,
      aud: 'authenticated',
      role: 'authenticated',
      email: 'me@example.com',
      app_metadata: { provider: 'discord' },
      user_metadata: { avatar_url: opts.avatar ?? 'https://CDN.discordapp.com:443/avatars/1/a.png', email: 'me@example.com' },
      created_at: '2026-01-01T00:00:00Z',
    };
    const session = { access_token: TOKEN, refresh_token: 'refresh', token_type: 'bearer', expires_in: 3600, expires_at: Math.floor(Date.now() / 1000) + 3600, user };
    mem.set(AUTH_STORAGE_KEY, JSON.stringify(session));
  }
  const storage = { getItem: (k: string) => mem.get(k) ?? null, setItem: (k: string, v: string) => void mem.set(k, v), removeItem: (k: string) => void mem.delete(k) };
  const db = createClient(URL_, KEY, {
    auth: { storage, storageKey: AUTH_STORAGE_KEY, persistSession: true, autoRefreshToken: false, detectSessionInUrl: false },
    // As supabaseBackend wires it: a rejected fetch is tagged Unreachable.
    global: { fetch: reaching(net.fetchImpl) },
  });
  const api: Api = opts.api ?? (async () => new Response(null, { status: 500 }));
  return { b: new SupabaseBackend(db, api, () => storedUser(storage), undefined, undefined, opts.rest ?? null), sent: net.sent, db };
}

const rest = (s: Sent) => s.url.pathname.startsWith('/rest/v1/');

function summary(i: number, over: Partial<RunSummary> = {}): RunSummary {
  return {
    id: `00000000-0000-4000-8000-${String(i).padStart(12, '0')}`,
    at: new Date(Date.UTC(2026, 0, 1) + i * 1000).toISOString(),
    drill: 'gridshot',
    durationMs: 30000,
    seed: i,
    score: 100 + i,
    hits: 10,
    shots: 12,
    accuracy: 10 / 12,
    mouseId: 'mouse-1',
    mouseName: 'mouse',
    dpi: 800,
    cm360: 30,
    gameId: null,
    raw: true,
    rules: RULES_VERSION,
    ...over,
  };
}

const runRow = (s: RunSummary, updatedAt: string) => ({ id: s.id, data: { ...s, at: s.at.replace('.000Z', '+00:00') }, verified: false, held: false, log_path: null, updated_at: updatedAt });
const pgError = (code: string, message: string) => ({ code, message, details: null, hint: null });

describe('supabase backend: session', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('offline: the held session answers, and private calls are offline without a request', async () => {
    vi.stubGlobal('navigator', { onLine: false });
    const { b, sent } = rig(() => ({ status: 500 }));
    expect(await b.session()).toEqual({ id: ME, avatarUrl: 'https://cdn.discordapp.com/avatars/1/a.png', provider: 'discord' });
    expect(await b.ownProfile()).toEqual({ ok: false, error: 'offline' });
    expect(await b.pushRuns([summary(1)])).toEqual({ ok: false, error: 'offline' });
    expect(await b.submit(summary(1), { id: ME, uid: ME, drill: 'gridshot', durationMs: 30000, seed: 1, iat: 1, sig: 'a' }, new Uint8Array([1]))).toEqual({
      ok: false,
      error: 'offline',
    });
    expect(sent).toEqual([]);
  });

  it('offline and signed out: no session', async () => {
    vi.stubGlobal('navigator', { onLine: false });
    const { b } = rig(() => ({ status: 500 }), { signedIn: false });
    expect(await b.session()).toBeNull();
  });

  it('maps the stored user to its id and normalised avatar, nothing else', async () => {
    const { b, sent } = rig(() => ({ status: 500 }));
    const u = await b.session();
    expect(u).toEqual({ id: ME, avatarUrl: 'https://cdn.discordapp.com/avatars/1/a.png', provider: 'discord' });
    expect(sent).toEqual([]);
  });

  it('signed out: no session, and private calls answer failed without a request', async () => {
    const { b, sent } = rig(() => ({ status: 500 }), { signedIn: false });
    expect(await b.session()).toBeNull();
    expect(await b.ownProfile()).toEqual({ ok: false, error: 'failed' });
    expect(await b.pullRuns(null)).toEqual({ ok: false, error: 'failed' });
    expect(await b.pushDocs([])).toEqual({ ok: false, error: 'failed' });
    expect(await b.tickets({ drill: 'gridshot', durationMs: 30000 }, 1)).toEqual({ ok: false, error: 'failed' });
    expect(sent.filter(rest)).toEqual([]);
  });
});

describe('supabase backend: pulls', () => {
  it('pages on (updated_at, id) after the cursor, keeping its microseconds, and re-serialises times', async () => {
    const at = '2026-12-04T06:00:00.123456+00:00';
    const runs = [summary(1), summary(2)];
    const { b, sent } = rig((s) => ({ status: 200, body: s.url.searchParams.has('or') ? [] : runs.map((r) => runRow(r, at)) }));
    const first = await b.pullRuns(null);
    expect(first).toEqual({ ok: true, data: { rows: runs.map((summary) => ({ summary, verified: false, held: false, logPath: null })), cursor: `${at}|${runs[1].id}` } });
    const q = sent[0].url.searchParams;
    expect(q.get('user_id')).toBe(`eq.${ME}`);
    expect(q.get('order')).toBe('updated_at.asc,id.asc');
    expect(q.get('limit')).toBe('1000');
    expect(sent[0].headers.get('authorization')).toBe(`Bearer ${TOKEN}`);

    const next = await b.pullRuns(first.ok ? first.data.cursor : null);
    expect(next).toEqual({ ok: true, data: { rows: [], cursor: `${at}|${runs[1].id}` } });
    expect(sent[1].url.searchParams.get('or')).toBe(`(updated_at.gt."${at}",and(updated_at.eq."${at}",id.gt."${runs[1].id}"))`);
  });

  it('a page of unmappable rows is skipped to the next, the cursor moving past them', async () => {
    const t1 = '2026-12-04T06:00:00.000001+00:00';
    const t2 = '2026-12-04T06:00:00.000002+00:00';
    const junk = Array.from({ length: 3 }, (_, i) => ({ ...runRow(summary(i), t1), data: { broken: true } }));
    const good = summary(9);
    const { b, sent } = rig((s) => {
      const or = s.url.searchParams.get('or');
      if (or === null) return { status: 200, body: junk };
      return { status: 200, body: or.includes(t1) && !or.includes(t2) ? [runRow(good, t2)] : [] };
    });
    const page = await b.pullRuns(null);
    expect(page).toEqual({ ok: true, data: { rows: [{ summary: good, verified: false, held: false, logPath: null }], cursor: `${t2}|${good.id}` } });
    expect(sent).toHaveLength(2);
    expect(sent[1].url.searchParams.get('or')).toContain(junk[2].id);
  });

  it('a cursor that does not parse answers failed', async () => {
    const { b } = rig(() => ({ status: 200, body: [] }));
    expect(await b.pullRuns('garbage')).toEqual({ ok: false, error: 'failed' });
    expect(await b.pullDocs('2026-12-04T06:00:00+00:00|a|b')).toEqual({ ok: false, error: 'failed' });
    expect(await b.pullDocs('2026-12-04T06:00:00+00:00|nokind')).toEqual({ ok: false, error: 'failed' });
    expect(await b.pullDocs('2026-12-04T06:00:00+00:00|other:x')).toEqual({ ok: false, error: 'failed' });
  });

  it('docs page on (updated_at, kind, id); a tombstone reads back without data', async () => {
    const at = '2026-12-04T06:00:00.5+00:00';
    const { b, sent } = rig((s) => ({
      status: 200,
      body: s.url.searchParams.has('or') ? [] : [{ kind: 'preset', id: 'a:b', data: {}, changed_at: '2026-01-03T00:00:00+00:00', deleted: true, updated_at: at }],
    }));
    const page = await b.pullDocs(null);
    expect(page).toEqual({ ok: true, data: { rows: [{ kind: 'preset', id: 'a:b', data: null, changedAt: '2026-01-03T00:00:00.000Z', deleted: true }], cursor: `${at}|preset:a:b` } });
    await b.pullDocs(page.ok ? page.data.cursor : null);
    expect(sent[1].url.searchParams.get('or')).toBe(`(updated_at.gt."${at}",and(updated_at.eq."${at}",kind.gt."preset"),and(updated_at.eq."${at}",kind.eq."preset",id.gt."a:b"))`);
  });
});

describe('supabase backend: rows the app cannot read', () => {
  it('a doc whose id holds | is skipped, the cursor moved past it', async () => {
    const at = '2026-12-04T06:00:00.25+00:00';
    const good = { kind: 'preset', id: 'p1', data: { a: 1 }, changed_at: '2026-01-02T00:00:00+00:00', deleted: false, updated_at: at };
    const stray = { ...good, id: 'p|2' };
    const { b, sent } = rig((s) => ({ status: 200, body: s.url.searchParams.has('or') ? [] : [good, stray] }));
    const page = await b.pullDocs(null);
    expect(page).toEqual({ ok: true, data: { rows: [{ kind: 'preset', id: 'p1', data: { a: 1 }, changedAt: '2026-01-02T00:00:00.000Z', deleted: false }], cursor: `${at}|preset:p|2` } });
    expect(await b.pullDocs(page.ok ? page.data.cursor : null)).toEqual({ ok: true, data: { rows: [], cursor: `${at}|preset:p|2` } });
    expect(sent[1].url.searchParams.get('or')).toContain('id.gt."p|2"');
  });

  it('the export holds every row, one the app cannot read as the database holds it', async () => {
    const at = '2026-12-04T06:00:00+00:00';
    const run = summary(1);
    const broken = { ...runRow(summary(2), at), data: { broken: true } };
    const strayDoc = { kind: 'preset', id: 'p|2', data: { a: 1 }, changed_at: '2026-01-02T00:00:00+00:00', deleted: false, updated_at: at };
    const { b } = rig((s) => {
      if (s.url.searchParams.has('or') || s.url.searchParams.has('ticket_id')) return { status: 200, body: [] };
      if (s.url.pathname === '/rest/v1/runs') return { status: 200, body: [runRow(run, at), broken] };
      if (s.url.pathname === '/rest/v1/docs') return { status: 200, body: [strayDoc] };
      if (s.url.pathname === '/rest/v1/submissions') return { status: 200, body: [] };
      return { status: 200, body: null };
    });
    const ex = await b.exportAll();
    expect(ex).toEqual({ ok: true, data: { profile: null, runs: [{ summary: run, verified: false, held: false, logPath: null }, broken], docs: [strayDoc], submissions: [] } });
  });
});

describe('supabase backend: sign in', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('signIn rejects with the auth client\'s error when the sign-in cannot start', async () => {
    vi.stubGlobal('location', { origin: 'https://aimver.test' });
    const { b, db } = rig(() => ({ status: 500 }));
    const error = new Error('provider is not enabled');
    const spy = vi.spyOn(db.auth, 'signInWithOAuth').mockResolvedValue({ data: { provider: 'x', url: null }, error } as never);
    await expect(b.signIn('x')).rejects.toBe(error);
    expect(spy).toHaveBeenCalledWith({ provider: 'x', options: { redirectTo: 'https://aimver.test/auth/callback' } });
    spy.mockResolvedValue({ data: { provider: 'x', url: 'https://x.com/i/oauth2/authorize' }, error: null } as never);
    await expect(b.signIn('x')).resolves.toBeUndefined();
  });
});

describe('supabase backend: writes', () => {
  it('pushRuns inserts its own unverified rows, ignoring ids already stored, played_ms whole', async () => {
    const { b, sent } = rig(() => ({ status: 201 }));
    const run = summary(1, { drill: 'clusters', durationMs: 120000, endedAtMs: 90000.4 });
    expect(await b.pushRuns([run, { ...run, score: 1 }])).toEqual({ ok: true, data: null });
    expect(sent).toHaveLength(1);
    expect(sent[0].method).toBe('POST');
    expect(sent[0].url.searchParams.get('on_conflict')).toBe('user_id,id');
    expect(sent[0].headers.get('prefer')).toContain('resolution=ignore-duplicates');
    expect(JSON.parse(sent[0].body!)).toEqual([
      { user_id: ME, id: run.id, at: run.at, drill: 'clusters', duration_ms: 120000, played_ms: 90000, score: run.score, accuracy: run.accuracy, cm360: 30, data: run, verified: false, held: false, log_path: null },
    ]);
  });

  it('pushRuns: the quota exception is quota, a value the database refuses invalid, a summary that does not parse invalid unsent', async () => {
    let answer: Answer = { status: 400, body: pgError('P0001', 'quota') };
    const { b, sent } = rig(() => answer);
    expect(await b.pushRuns([summary(1)])).toEqual({ ok: false, error: 'quota' });
    answer = { status: 400, body: pgError('23514', 'new row for relation "runs" violates check constraint') };
    expect(await b.pushRuns([summary(1)])).toEqual({ ok: false, error: 'invalid' });
    for (const code of ['22P02', '22003', '22001', '23502']) {
      answer = { status: 400, body: pgError(code, 'refused') };
      expect(await b.pushRuns([summary(1)])).toEqual({ ok: false, error: 'invalid' });
    }
    answer = { status: 500, body: pgError('XX000', 'internal') };
    expect(await b.pushRuns([summary(1)])).toEqual({ ok: false, error: 'failed' });
    expect(await b.pushRuns([{ ...summary(1), score: Number.NaN }])).toEqual({ ok: false, error: 'invalid' });
    expect(sent).toHaveLength(7);
  });

  it('a fetch that fails is offline', async () => {
    const { b } = rig(() => {
      throw new TypeError('Failed to fetch');
    });
    expect(await b.pushRuns([summary(1)])).toEqual({ ok: false, error: 'offline' });
    expect(await b.profile('someone')).toEqual({ ok: false, error: 'offline' });
  });

  it('pushDocs upserts on the key, a tombstone with empty data; refuses an id with | and a key twice', async () => {
    const { b, sent } = rig(() => ({ status: 201 }));
    const tomb = { kind: 'preset', id: 'p1', data: null, changedAt: '2026-01-03T00:00:00Z', deleted: true } as const;
    expect(await b.pushDocs([tomb])).toEqual({ ok: true, data: null });
    expect(sent[0].url.searchParams.get('on_conflict')).toBe('user_id,kind,id');
    expect(sent[0].headers.get('prefer')).toContain('resolution=merge-duplicates');
    expect(JSON.parse(sent[0].body!)).toEqual([{ user_id: ME, kind: 'preset', id: 'p1', data: {}, changed_at: '2026-01-03T00:00:00.000Z', deleted: true }]);
    expect(await b.pushDocs([{ ...tomb, id: 'a|b' }])).toEqual({ ok: false, error: 'invalid' });
    expect(await b.pushDocs([tomb, tomb])).toEqual({ ok: false, error: 'invalid' });
    expect(await b.pushDocs([{ ...tomb, deleted: false }])).toEqual({ ok: false, error: 'invalid' });
    expect(sent).toHaveLength(1);
  });

  it('deleteDocs deletes its own rows of each kind, ids quoted', async () => {
    const { b, sent } = rig(() => ({ status: 204 }));
    expect(await b.deleteDocs([{ kind: 'preset', id: 'p,1' }, { kind: 'preset', id: 'p"2' }, { kind: 'finder', id: 'f' }])).toEqual({ ok: true, data: null });
    expect(sent.map((s) => [s.method, s.url.searchParams.get('user_id'), s.url.searchParams.get('kind'), s.url.searchParams.get('id')])).toEqual([
      ['DELETE', `eq.${ME}`, 'eq.preset', 'in.("p,1","p\\"2")'],
      ['DELETE', `eq.${ME}`, 'eq.finder', 'in.("f")'],
    ]);
  });
});

describe('supabase backend: profiles', () => {
  const PROFILE = { id: ME, handle: 'me_1', avatar_url: 'https://cdn.discordapp.com/avatars/1/a.png', bio: '', country: null, socials: {}, setup: null, finder: null, show_setup: true, show_finder: true, handle_changed_at: null, created_at: '2026-12-04T06:00:00.123456+00:00' };

  /** The requests to the profiles table, in order. */
  const table = (sent: Sent[]) => sent.filter((s) => s.url.pathname === '/rest/v1/profiles');

  it('claimHandle inserts the id and the handle alone: no avatar, though the session holds the provider\'s picture', async () => {
    const { b, sent } = rig(() => ({ status: 201, body: { ...PROFILE, avatar_url: null } }));
    expect((await b.session())?.avatarUrl).toBe('https://cdn.discordapp.com/avatars/1/a.png');
    const p = await b.claimHandle('me_1');
    expect(p).toMatchObject({ ok: true, data: { id: ME, handle: 'me_1', avatarUrl: null, createdAt: '2026-12-04T06:00:00.123Z', handleChangedAt: null } });
    expect(JSON.parse(table(sent)[0].body!)).toEqual({ id: ME, handle: 'me_1' });
  });

  it('claimHandle: unique and reserved are taken, a check invalid, the cooldown failed', async () => {
    let answer: Answer = { status: 409, body: pgError('23505', 'duplicate key value violates unique constraint "profiles_handle_key"') };
    const { b } = rig(() => answer);
    expect(await b.claimHandle('me_1')).toEqual({ ok: false, error: 'taken' });
    answer = { status: 400, body: pgError('P0001', 'handle_reserved') };
    expect(await b.claimHandle('admin')).toEqual({ ok: false, error: 'taken' });
    answer = { status: 400, body: pgError('23514', 'new row for relation "profiles" violates check constraint "profiles_handle_check"') };
    expect(await b.claimHandle('ab')).toEqual({ ok: false, error: 'invalid' });
    answer = { status: 400, body: pgError('P0001', 'handle_cooldown') };
    expect(await b.claimHandle('me_2')).toEqual({ ok: false, error: 'failed' });
  });

  it('updateProfile sends only the columns patched; the cooldown is cooldown', async () => {
    let answer: Answer = { status: 200, body: { ...PROFILE, bio: 'hi', show_setup: false } };
    const { b, sent } = rig(() => answer);
    expect(await b.updateProfile({ bio: 'hi', showSetup: false })).toMatchObject({ ok: true, data: { bio: 'hi', showSetup: false } });
    expect(table(sent)[0].method).toBe('PATCH');
    expect(table(sent)[0].url.searchParams.get('id')).toBe(`eq.${ME}`);
    expect(JSON.parse(table(sent)[0].body!)).toEqual({ bio: 'hi', show_setup: false });
    await b.updateProfile({ socials: { twitch: 'someone', bogus: 'y' } as never });
    expect(JSON.parse(table(sent)[1].body!)).toEqual({ socials: { twitch: 'someone' } });
    answer = { status: 400, body: pgError('P0001', 'handle_cooldown') };
    expect(await b.updateProfile({ handle: 'next_1' })).toEqual({ ok: false, error: 'cooldown' });
    answer = { status: 409, body: pgError('23505', 'duplicate key value violates unique constraint "profiles_handle_key"') };
    expect(await b.updateProfile({ handle: 'next_1' })).toEqual({ ok: false, error: 'taken' });
    expect(await b.updateProfile({ setup: [1] as never })).toEqual({ ok: false, error: 'invalid' });
  });

  it('profile reads profile_page; null for none', async () => {
    let body: unknown = null;
    const { b, sent } = rig(() => ({ status: 200, body }));
    expect(await b.profile('SomeOne')).toEqual({ ok: true, data: null });
    expect(sent[0].url.pathname).toBe('/rest/v1/rpc/profile_page');
    expect(JSON.parse(sent[0].body!)).toEqual({ p_handle: 'SomeOne' });
    body = { ...PROFILE, runs: 2, played_ms: 60000, drills: 1 };
    expect(await b.profile('me_1')).toMatchObject({ ok: true, data: { runs: 2, playedMs: 60000, drills: 1, profile: { handle: 'me_1' } } });
  });
});

describe('supabase backend: banners', () => {
  const PROFILE = { id: ME, handle: 'me_1', avatar_url: null, bio: '', country: null, socials: {}, setup: null, finder: null, banner: 'custom', banner_hidden: true, banner_ext: 'jpg', banner_at: '2026-12-04T06:00:00.123+00:00', show_setup: true, show_finder: true, handle_changed_at: null, created_at: '2026-12-04T06:00:00+00:00' };
  const V = 1764833000123;
  const png = () => new Blob([new Uint8Array(pngOf(1500, 500))], { type: 'image/gif' });
  /** The app's routes answering `answer`, each call recorded. */
  function routes(answer: (path: string, init: RequestInit) => { status: number; body?: unknown }) {
    const calls: { path: string; init: RequestInit }[] = [];
    const api: Api = async (path, init) => {
      calls.push({ path, init });
      const a = answer(path, init);
      return new Response(a.body === undefined ? null : JSON.stringify(a.body), { status: a.status });
    };
    return { api, calls };
  }

  it('uploadBanner checks the file first: what is refused sends nothing', async () => {
    const { api, calls } = routes(() => ({ status: 500 }));
    const { b, sent } = rig(() => ({ status: 500 }), { api });
    expect(await b.uploadBanner(new Blob(['GIF89a\x01\x00\x01\x00'], { type: 'image/png' }))).toEqual({ ok: false, error: 'invalid' });
    expect(await b.uploadBanner(new Blob(['<svg xmlns="http://www.w3.org/2000/svg"/>'], { type: 'image/svg+xml' }))).toEqual({ ok: false, error: 'invalid' });
    expect(await b.uploadBanner(new Blob([new Uint8Array(pngOf(3001, 10))]))).toEqual({ ok: false, error: 'too_large' });
    expect(await b.uploadBanner(new Blob([new Uint8Array(pngOf(10, 10, undefined, BANNER_BYTES_MAX + 1))]))).toEqual({ ok: false, error: 'too_large' });
    expect([calls, sent]).toEqual([[], []]);
  });

  it('uploadBanner posts the bytes to /api/banner as the signed-in player, under their sniffed type; the url is built from the answer', async () => {
    const { api, calls } = routes(() => ({ status: 200, body: { ext: 'png', v: V } }));
    const { b, sent } = rig(() => ({ status: 500 }), { api });
    expect(await b.uploadBanner(png())).toEqual({ ok: true, data: { url: `${URL_}/storage/v1/object/public/banners/${ME}/banner.png?v=${V}` } });
    expect(calls).toHaveLength(1);
    const [{ path, init }] = calls;
    const headers = init.headers as Record<string, string>;
    expect([path, init.method, headers.authorization, headers['content-type']]).toEqual(['/api/banner', 'POST', `Bearer ${TOKEN}`, 'image/png']);
    expect(init.body).toEqual(pngOf(1500, 500));
    // Nothing goes to storage or the database from the browser.
    expect(sent).toEqual([]);
  });

  it('uploadBanner: the route\'s invalid and too_large as themselves, anything else failed; signed out failed; unreachable offline', async () => {
    let answer: { status: number; body?: unknown } = { status: 400, body: { error: 'invalid' } };
    const { api } = routes(() => answer);
    const { b } = rig(() => ({ status: 500 }), { api });
    expect(await b.uploadBanner(png())).toEqual({ ok: false, error: 'invalid' });
    answer = { status: 413, body: { error: 'too_large' } };
    expect(await b.uploadBanner(png())).toEqual({ ok: false, error: 'too_large' });
    answer = { status: 429, body: { error: 'too_fast' } };
    expect(await b.uploadBanner(png())).toEqual({ ok: false, error: 'too_fast' });
    for (const a of [{ status: 403, body: { error: 'refused' } }, { status: 401, body: { error: 'unauthorised' } }, { status: 503 }, { status: 200, body: { ext: 'gif', v: 1 } }]) {
      answer = a;
      expect(await b.uploadBanner(png())).toEqual({ ok: false, error: 'failed' });
    }
    const out = rig(() => ({ status: 200 }), { signedIn: false, api });
    expect(await out.b.uploadBanner(png())).toEqual({ ok: false, error: 'failed' });
    expect(await out.b.removeBanner()).toEqual({ ok: false, error: 'failed' });
    const down = rig(() => ({ status: 200 }), { api: reaching(async () => Promise.reject(new TypeError('fetch failed'))) });
    expect(await down.b.uploadBanner(png())).toEqual({ ok: false, error: 'offline' });
    expect(await down.b.removeBanner()).toEqual({ ok: false, error: 'offline' });
  });

  it('removeBanner is DELETE /api/banner', async () => {
    let status = 200;
    const { api, calls } = routes(() => ({ status, body: status === 200 ? { removed: true } : { error: 'failed' } }));
    const { b } = rig(() => ({ status: 500 }), { api });
    expect(await b.removeBanner()).toEqual({ ok: true, data: null });
    expect([calls[0].path, calls[0].init.method, (calls[0].init.headers as Record<string, string>).authorization]).toEqual(['/api/banner', 'DELETE', `Bearer ${TOKEN}`]);
    status = 429;
    expect(await b.removeBanner()).toEqual({ ok: false, error: 'too_fast' });
    status = 500;
    expect(await b.removeBanner()).toEqual({ ok: false, error: 'failed' });
  });

  it('bannerUrl is built from a UUID and a known extension only', () => {
    const { b } = rig(() => ({ status: 500 }));
    expect(b.bannerUrl(ME, { ext: 'webp', v: V })).toBe(`${URL_}/storage/v1/object/public/banners/${ME}/banner.webp?v=${V}`);
    expect(b.bannerUrl('../x', { ext: 'png', v: V })).toBeNull();
    expect(b.bannerUrl(ME, { ext: 'svg', v: V } as never)).toBeNull();
    expect(b.bannerUrl(ME, { ext: 'png', v: 1.5 })).toBeNull();
  });

  it('ownProfile carries the stamp and banner_hidden from the row; profile carries the file profile_page answers', async () => {
    const { b, sent } = rig((s) => {
      if (s.url.pathname === '/rest/v1/rpc/profile_page') return { status: 200, body: { ...PROFILE, banner_file: { ext: 'jpg', v: V }, runs: 0, played_ms: 0, drills: 0 } };
      return { status: 200, body: PROFILE };
    });
    expect(await b.ownProfile()).toMatchObject({ ok: true, data: { bannerChoice: 'custom', bannerUpload: { ext: 'jpg', v: Date.parse('2026-12-04T06:00:00.123Z') }, bannerHidden: true } });
    expect(sent[0].url.searchParams.get('select')).toContain('banner_ext,banner_at');
    expect(await b.profile('me_1')).toMatchObject({ ok: true, data: { profile: { banner: 'custom', bannerFile: { ext: 'jpg', v: V } } } });
  });
});

describe('supabase backend: public reads', () => {
  it('board pages board_page and reads the size from a row; a page past the end asks for it', async () => {
    const row = { rank: 1, total: 7, user_id: ME, handle: 'me_1', avatar_url: null, country: null, run_id: ME, score: 9, accuracy: 1, cm360: 30, at: '2026-01-01T00:00:00+00:00', has_log: false };
    const { b, sent } = rig((s) => ({ status: 200, body: JSON.parse(s.body!).p_offset === 0 ? [row] : [] }));
    const one = await b.board({ drill: 'gridshot', durationMs: 30000 }, null, 1);
    expect(one).toMatchObject({ ok: true, data: { total: 7, rows: [{ rank: 1, userId: ME, at: '2026-01-01T00:00:00.000Z' }] } });
    expect(JSON.parse(sent[0].body!)).toEqual({ p_drill: 'gridshot', p_duration_ms: 30000, p_since: null, p_limit: 100, p_offset: 0 });
    expect(await b.board({ drill: 'gridshot', durationMs: 30000 }, null, 3)).toEqual({ ok: true, data: { rows: [], total: 7 } });
    expect(JSON.parse(sent[2].body!)).toMatchObject({ p_limit: 1, p_offset: 0 });
    expect(await b.board({ drill: 'gridshot', durationMs: 30000 }, null, 0)).toEqual({ ok: false, error: 'failed' });
  });

  it('dailyBoard and dailyMe call their rpc with these arguments', async () => {
    const row = { rank: 1, total: 7, user_id: ME, handle: 'me_1', avatar_url: null, country: null, run_id: ME, score: 9, accuracy: 1, cm360: 30, at: '2026-12-05T00:00:00+00:00', has_log: false };
    const streak = { best: 3, last_day: 35, last_run: 1 };
    let me: unknown = { row, streak };
    const { b, sent } = rig((s) => {
      if (s.url.pathname === '/rest/v1/rpc/daily_me') return { status: 200, body: me };
      return { status: 200, body: JSON.parse(s.body!).p_offset === 0 ? [row] : [] };
    });
    expect(await b.dailyBoard(35, 1)).toMatchObject({ ok: true, data: { total: 7, rows: [{ rank: 1, userId: ME, at: '2026-12-05T00:00:00.000Z', hasLog: false }] } });
    expect(sent[0].url.pathname).toBe('/rest/v1/rpc/daily_page');
    expect(JSON.parse(sent[0].body!)).toEqual({ p_day: 35, p_limit: 100, p_offset: 0 });
    // A page past the end has no row to carry the size: the first row is asked for it.
    expect(await b.dailyBoard(35, 3)).toEqual({ ok: true, data: { rows: [], total: 7 } });
    expect(JSON.parse(sent[1].body!)).toEqual({ p_day: 35, p_limit: 100, p_offset: 200 });
    expect(JSON.parse(sent[2].body!)).toEqual({ p_day: 35, p_limit: 1, p_offset: 0 });
    expect(await b.dailyBoard(35, 0)).toEqual({ ok: false, error: 'failed' });
    expect(await b.dailyBoard(0, 1)).toEqual({ ok: false, error: 'failed' });
    expect(await b.dailyBoard(1.5, 1)).toEqual({ ok: false, error: 'failed' });
    expect(sent).toHaveLength(3);

    expect(await b.dailyMe(35, ME)).toMatchObject({ ok: true, data: { own: { row: { rank: 1, userId: ME }, total: 7 }, streak: { best: 3, lastDay: 35, lastRun: 1 } } });
    expect(sent[3].url.pathname).toBe('/rest/v1/rpc/daily_me');
    expect(JSON.parse(sent[3].body!)).toEqual({ p_day: 35, p_user: ME });
    me = { row: null, streak };
    expect(await b.dailyMe(35, ME)).toEqual({ ok: true, data: { own: null, streak: { best: 3, lastDay: 35, lastRun: 1 } } });
    // An answer that does not read is failed, never "not on the board".
    me = { row: null };
    expect(await b.dailyMe(35, ME)).toEqual({ ok: false, error: 'failed' });
    // A user id that is no UUID has no row and no streak, unasked; a bad day is failed.
    const asked = sent.length;
    expect(await b.dailyMe(35, 'nobody')).toEqual({ ok: true, data: { own: null, streak: { best: 0, lastDay: null, lastRun: 0 } } });
    expect(await b.dailyMe(0, ME)).toEqual({ ok: false, error: 'failed' });
    expect(sent).toHaveLength(asked);
  });

  it('dailyDays calls daily_days with these arguments', async () => {
    let body: unknown = [
      { day: 3, rank: 2, total: 40 },
      { day: 4, rank: null, total: null },
    ];
    const { b, sent } = rig(() => ({ status: 200, body }));
    expect(await b.dailyDays(1, 31, ME)).toEqual({ ok: true, data: [{ day: 3, rank: 2, total: 40 }, { day: 4, rank: null, total: null }] });
    expect(sent[0].url.pathname).toBe('/rest/v1/rpc/daily_days');
    expect(JSON.parse(sent[0].body!)).toEqual({ p_user: ME, p_from: 1, p_to: 31 });
    // A row that does not read fails the answer.
    body = [{ day: 3, rank: 'x', total: 40 }];
    expect(await b.dailyDays(1, 31, ME)).toEqual({ ok: false, error: 'failed' });
    // A user id that is no UUID has no days, unasked; a bad span is failed.
    const asked = sent.length;
    expect(await b.dailyDays(1, 31, 'nobody')).toEqual({ ok: true, data: [] });
    expect(await b.dailyDays(0, 31, ME)).toEqual({ ok: false, error: 'failed' });
    expect(await b.dailyDays(1, 2.5, ME)).toEqual({ ok: false, error: 'failed' });
    expect(sent).toHaveLength(asked);
  });

  it('dailyBoard and dailyMe: a database error is failed', async () => {
    const { b } = rig(() => ({ status: 404, body: { code: 'PGRST202', message: 'Could not find the function public.daily_page', details: null, hint: null } }));
    expect(await b.dailyBoard(35, 1)).toEqual({ ok: false, error: 'failed' });
    expect(await b.dailyMe(35, ME)).toEqual({ ok: false, error: 'failed' });
  });

  it('a user id that is no UUID has nothing, unasked', async () => {
    const { b, sent } = rig(() => ({ status: 500 }));
    expect(await b.bests('nobody')).toEqual({ ok: true, data: [] });
    expect(await b.recent('nobody')).toEqual({ ok: true, data: [] });
    expect(await b.run('nobody', 'x')).toEqual({ ok: true, data: null });
    expect(await b.boardRank({ drill: 'gridshot', durationMs: 30000 }, null, 'nobody')).toEqual({ ok: true, data: null });
    expect(sent).toEqual([]);
  });

  it('log downloads from the private bucket; missing or closed is null', async () => {
    const bytes = new Uint8Array([31, 139, 8, 0]);
    let answer: Answer = { status: 200, bytes };
    const { b, sent } = rig(() => answer);
    expect(await b.log(`${ME}/${ME}.avl.gz`)).toEqual({ ok: true, data: bytes });
    expect(sent[0].url.pathname).toBe(`/storage/v1/object/logs/${ME}/${ME}.avl.gz`);
    answer = { status: 400, body: { statusCode: '404', error: 'not_found', message: 'Object not found' } };
    expect(await b.log('a/b.avl.gz')).toEqual({ ok: true, data: null });
    answer = { status: 404, body: { statusCode: '404', code: 'NoSuchKey', message: 'Object not found' } };
    expect(await b.log('a/b.avl.gz')).toEqual({ ok: true, data: null });
    answer = { status: 503, body: { message: 'down' } };
    expect(await b.log('a/b.avl.gz')).toEqual({ ok: false, error: 'failed' });
  });

  it('log: a key refused is failed, not a missing log', async () => {
    let answer: Answer = { status: 401, body: { statusCode: '401', error: 'Unauthorized', message: 'invalid signature' } };
    const { b } = rig(() => answer);
    expect(await b.log('a/b.avl.gz')).toEqual({ ok: false, error: 'failed' });
    answer = { status: 403, body: { statusCode: '403', error: 'Forbidden', message: 'denied' } };
    expect(await b.log('a/b.avl.gz')).toEqual({ ok: false, error: 'failed' });
  });
});

describe('supabase backend: the server routes', () => {
  const TICKET: Ticket = { id: '33333333-3333-4333-8333-333333333333', uid: ME, drill: 'gridshot', durationMs: 30000, seed: 5, iat: 1_780_000_000_000, sig: 'abc_-' };

  it('tickets posts the board and count with the bearer token; anything but 200 is failed, asked once', async () => {
    const calls: { path: string; init: RequestInit }[] = [];
    let status = 200;
    const api: Api = async (path, init) => {
      calls.push({ path, init });
      return Response.json(status === 200 ? { tickets: [TICKET] } : { error: 'x' }, { status });
    };
    const { b } = rig(() => ({ status: 500 }), { api });
    expect(await b.tickets({ drill: 'gridshot', durationMs: 30000 }, 1)).toEqual({ ok: true, data: [TICKET] });
    expect(calls[0].path).toBe('/api/tickets');
    expect(calls[0].init.method).toBe('POST');
    expect((calls[0].init.headers as Record<string, string>).authorization).toBe(`Bearer ${TOKEN}`);
    expect(JSON.parse(calls[0].init.body as string)).toEqual({ drill: 'gridshot', durationMs: 30000, count: 1 });
    status = 503;
    expect(await b.tickets({ drill: 'gridshot', durationMs: 30000 }, 1)).toEqual({ ok: false, error: 'failed' });
    expect(calls).toHaveLength(2);
  });

  it('daily() maps 200, 404, 503 and a throw', async () => {
    const today = { ...dailyFor('2026-12-05', '2026-11-01')!, seed: 77 };
    const calls: { path: string; init: RequestInit }[] = [];
    let reply = (): Response => Response.json(today);
    const api: Api = async (path, init) => {
      calls.push({ path, init });
      return reply();
    };
    const { b } = rig(() => ({ status: 500 }), { api, signedIn: false });
    expect(await b.daily()).toEqual({ ok: true, data: today });
    expect(calls[0]).toEqual({ path: '/api/daily', init: { method: 'GET' } });
    reply = () => Response.json({ error: 'no_daily' }, { status: 404 });
    expect(await b.daily()).toEqual({ ok: true, data: null });
    reply = () => Response.json({ error: 'unconfigured' }, { status: 503 });
    expect(await b.daily()).toEqual({ ok: false, error: 'failed' });
    // A 200 the app does not agree with (another twist), or that is no JSON: failed.
    reply = () => Response.json({ ...today, twist: today.twist === 'shrinking' ? 'moving' : 'shrinking' });
    expect(await b.daily()).toEqual({ ok: false, error: 'failed' });
    reply = () => new Response('<html>', { status: 200 });
    expect(await b.daily()).toEqual({ ok: false, error: 'failed' });
    reply = () => {
      throw new Error('boom');
    };
    expect(await b.daily()).toEqual({ ok: false, error: 'failed' });
    vi.stubGlobal('navigator', { onLine: false });
    try {
      const unreachable = rig(() => ({ status: 500 }), {
        api: reaching(async () => {
          throw new TypeError('Failed to fetch');
        }),
        signedIn: false,
      });
      expect(await unreachable.b.daily()).toEqual({ ok: false, error: 'offline' });
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('dailyTickets posts { daily: true, count } with the bearer token; a ticket without its day, or anything but 200, is failed', async () => {
    const DAILY: Ticket = { ...TICKET, daily: 35 };
    const calls: { path: string; init: RequestInit }[] = [];
    let body: unknown = { tickets: [DAILY, DAILY] };
    let status = 200;
    const api: Api = async (path, init) => {
      calls.push({ path, init });
      return Response.json(body, { status });
    };
    const { b } = rig(() => ({ status: 500 }), { api });
    expect(await b.dailyTickets(2)).toEqual({ ok: true, data: [DAILY, DAILY] });
    expect(calls[0].path).toBe('/api/tickets');
    expect(calls[0].init.method).toBe('POST');
    expect((calls[0].init.headers as Record<string, string>).authorization).toBe(`Bearer ${TOKEN}`);
    expect(JSON.parse(calls[0].init.body as string)).toEqual({ daily: true, count: 2 });
    body = { tickets: [DAILY, TICKET] };
    expect(await b.dailyTickets(2)).toEqual({ ok: false, error: 'failed' });
    body = { error: 'no_daily' };
    status = 404;
    expect(await b.dailyTickets(1)).toEqual({ ok: false, error: 'failed' });
    expect(calls).toHaveLength(3);
    const signedOut = rig(() => ({ status: 500 }), { api, signedIn: false });
    expect(await signedOut.b.dailyTickets(1)).toEqual({ ok: false, error: 'failed' });
    expect(calls).toHaveLength(3);
  });

  it('seasons calls GET /api/seasons and maps its rows', async () => {
    // Only the clock is pinned: December 2026 is finished, the month before the first season and a far one are not seasons here.
    vi.useFakeTimers({ toFake: ['Date'], now: Date.parse('2027-02-10T12:00:00Z') });
    const calls: { path: string; init: RequestInit }[] = [];
    const row = (month: string, rank: number, over: Record<string, unknown> = {}) => ({ month, drill: 'gridshot', duration_ms: 30000, rank, user_id: ME, handle: 'me', avatar_url: null, score: 10 - rank, ...over });
    // 2000-01 and 2999-12 are a month before the first season and one not finished: left out, as is a row that does not read.
    let reply = (): Response => Response.json([row('2026-12-01', 1), row('2026-12-01', 2), row('2026-11-01', 1), row('2999-12-01', 1), row('2026-12-01', 9), 'x']);
    const api: Api = async (path, init) => {
      calls.push({ path, init });
      return reply();
    };
    const { b } = rig(() => ({ status: 500 }), { api, signedIn: false });
    const res = await b.seasons();
    expect(res).toEqual({
      ok: true,
      data: [
        { month: '2026-12', board: { drill: 'gridshot', durationMs: 30000 }, rank: 1, userId: ME, handle: 'me', avatarUrl: null, score: 9 },
        { month: '2026-12', board: { drill: 'gridshot', durationMs: 30000 }, rank: 2, userId: ME, handle: 'me', avatarUrl: null, score: 8 },
      ],
    });
    expect(calls).toHaveLength(1);
    expect(calls[0].path).toBe('/api/seasons');
    expect(calls[0].init).toEqual({ method: 'GET' });
    reply = () => Response.json({ error: 'failed' }, { status: 503 });
    expect(await b.seasons()).toEqual({ ok: false, error: 'failed' });
    reply = () => Response.json({ not: 'an array' });
    expect(await b.seasons()).toEqual({ ok: false, error: 'failed' });
    expect(calls).toHaveLength(3);
    vi.useRealTimers();
  });

  it('seasons: a fetch that cannot reach the route is offline while the browser is', async () => {
    vi.stubGlobal('navigator', { onLine: false });
    try {
      const api: Api = reaching(async () => {
        throw new TypeError('Failed to fetch');
      });
      const { b } = rig(() => ({ status: 500 }), { api, signedIn: false });
      expect(await b.seasons()).toEqual({ ok: false, error: 'offline' });
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('submit posts meta and log as a form and answers through submitResOf', async () => {
    let reply = Response.json({ status: 'verified', reason: null, rank: 1, total: 1, logStored: true, newBest: true });
    let form: FormData | null = null;
    const api: Api = async (_path, init) => {
      form = init.body as FormData;
      return reply;
    };
    const { b } = rig(() => ({ status: 500 }), { api });
    const s = summary(1);
    const gz = new Uint8Array([31, 139]);
    expect(await b.submit(s, TICKET, gz)).toEqual({ ok: true, data: { status: 'verified', reason: null, rank: 1, total: 1, logStored: true, newBest: true } });
    expect(JSON.parse(form!.get('meta') as string)).toEqual({ summary: s, ticket: TICKET });
    expect(new Uint8Array(await (form!.get('log') as Blob).arrayBuffer())).toEqual(gz);
    reply = Response.json({ error: 'too_large' }, { status: 413 });
    expect(await b.submit(s, TICKET, gz)).toEqual({ ok: false, error: 'rejected' });
    reply = Response.json({ error: 'daily_cap' }, { status: 429 });
    expect(await b.submit(s, TICKET, gz)).toEqual({ ok: false, error: 'daily_cap' });
  });

  it('a route that cannot be reached is offline', async () => {
    const api: Api = reaching(async () => {
      throw new TypeError('Failed to fetch');
    });
    const { b } = rig(() => ({ status: 500 }), { api });
    expect(await b.submit(summary(1), TICKET, new Uint8Array([1]))).toEqual({ ok: false, error: 'offline' });
    expect(await b.tickets({ drill: 'gridshot', durationMs: 30000 }, 1)).toEqual({ ok: false, error: 'offline' });
  });

  it('a TypeError thrown inside the adapter is a fault: failed, not offline', async () => {
    // A transport that answers nothing: reading the answer's status throws a TypeError.
    const api = (async () => undefined) as unknown as Api;
    const { b } = rig(() => ({ status: 500 }), { api });
    expect(await b.submit(summary(1), TICKET, new Uint8Array([1]))).toEqual({ ok: false, error: 'failed' });
    expect(await b.tickets({ drill: 'gridshot', durationMs: 30000 }, 1)).toEqual({ ok: false, error: 'failed' });
    expect(await b.deleteAccount()).toEqual({ ok: false, error: 'failed' });
  });
});

describe('supabase backend: avatars', () => {
  const V = 1764833000123;
  const STORED = `${URL_}/storage/v1/object/public/avatars/${ME}/avatar.webp?v=${V}`;
  const file = () => new Blob([new Uint8Array(webpOf(256, 256))], { type: 'image/gif' });
  function routes(answer: (path: string, init: RequestInit) => { status: number; body?: unknown }) {
    const calls: { path: string; init: RequestInit }[] = [];
    const api: Api = async (path, init) => {
      calls.push({ path, init });
      const a = answer(path, init);
      return new Response(a.body === undefined ? null : JSON.stringify(a.body), { status: a.status });
    };
    return { api, calls };
  }

  it('uploadAvatar posts the checked bytes to /api/avatar as the player, under their sniffed type, and answers the storage url', async () => {
    const { api, calls } = routes(() => ({ status: 200, body: { url: STORED } }));
    const { b, sent } = rig(() => ({ status: 500 }), { api });
    expect(await b.uploadAvatar(file())).toEqual({ ok: true, data: { url: STORED } });
    const [{ path, init }] = calls;
    const headers = init.headers as Record<string, string>;
    expect([path, init.method, headers.authorization, headers['content-type']]).toEqual(['/api/avatar', 'POST', `Bearer ${TOKEN}`, 'image/webp']);
    expect(init.body).toEqual(webpOf(256, 256));
    expect(sent).toEqual([]);
  });

  it('uploadAvatar refuses what the check refuses without sending, and maps the route\'s refusals', async () => {
    let answer: { status: number; body?: unknown } = { status: 429, body: { error: 'too_fast' } };
    const { api, calls } = routes(() => answer);
    const { b } = rig(() => ({ status: 500 }), { api });
    expect(await b.uploadAvatar(new Blob(['<svg xmlns="http://www.w3.org/2000/svg"/>']))).toEqual({ ok: false, error: 'invalid' });
    expect(await b.uploadAvatar(new Blob([new Uint8Array(pngOf(6001, 10))]))).toEqual({ ok: false, error: 'too_large' });
    expect(calls).toEqual([]);
    expect(await b.uploadAvatar(file())).toEqual({ ok: false, error: 'too_fast' });
    answer = { status: 400, body: { error: 'invalid' } };
    expect(await b.uploadAvatar(file())).toEqual({ ok: false, error: 'invalid' });
    answer = { status: 403, body: { error: 'refused' } };
    expect(await b.uploadAvatar(file())).toEqual({ ok: false, error: 'failed' });
    // A url that is not this project's storage avatar is not taken.
    answer = { status: 200, body: { url: 'https://evil.example/a.webp' } };
    expect(await b.uploadAvatar(file())).toEqual({ ok: false, error: 'failed' });
  });

  it('removeAvatar is DELETE /api/avatar: 200 is done (no picture left), 429 too_fast', async () => {
    let answer: { status: number; body?: unknown } = { status: 200, body: { url: null } };
    const { api, calls } = routes(() => answer);
    const { b } = rig(() => ({ status: 500 }), { api });
    expect(await b.removeAvatar()).toEqual({ ok: true, data: null });
    expect([calls[0].path, calls[0].init.method, (calls[0].init.headers as Record<string, string>).authorization]).toEqual(['/api/avatar', 'DELETE', `Bearer ${TOKEN}`]);
    answer = { status: 429, body: { error: 'too_fast' } };
    expect(await b.removeAvatar()).toEqual({ ok: false, error: 'too_fast' });
    answer = { status: 500 };
    expect(await b.removeAvatar()).toEqual({ ok: false, error: 'failed' });
  });

  it('ownProfile reads avatar_hidden and shows a storage avatar of this project as custom; another project\'s is none', async () => {
    const row = (avatar_url: string) => ({ id: ME, handle: 'me_1', avatar_url, avatar_hidden: true, bio: '', country: null, socials: {}, setup: null, finder: null, banner: null, banner_hidden: false, banner_ext: null, banner_at: null, show_setup: true, show_finder: true, handle_changed_at: null, created_at: '2026-12-04T06:00:00+00:00' });
    let url = STORED;
    const { b, sent } = rig(() => ({ status: 200, body: row(url) }));
    expect(await b.ownProfile()).toMatchObject({ ok: true, data: { avatarUrl: STORED, avatarCustom: true, avatarHidden: true } });
    expect(sent[0].url.searchParams.get('select')).toContain('avatar_hidden');
    url = STORED.replace('test.supabase.co', 'other.supabase.co');
    expect(await b.ownProfile()).toMatchObject({ ok: true, data: { avatarUrl: null, avatarCustom: false } });
  });
});

describe('supabase backend: rooms', () => {
  const OTHER = '44444444-4444-4444-8444-444444444444';
  const ROOM = '55555555-5555-4555-8555-555555555555';
  const INPUT: RoomSettingsInput = { drill: 'gridshot', durationMs: 30000, twist: null, match: 'one' };
  const STORED = resolveRoomSettings(INPUT, '2026-12-09T00:00:00.000Z') as StoredRoomSettings;
  const PEEK = { code: 'AB2C', settings: STORED, players: 1, phase: 'lobby', public: true, locked: false };
  const T = 1_765_000_000_000;

  /** A recording api that answers `status` with `body`, or throws `TypeError` (unreachable) when status is 0. */
  function routes() {
    const calls: { path: string; init: RequestInit }[] = [];
    const now = { status: 200, body: {} as unknown };
    const api: Api = reaching(async (path, init) => {
      calls.push({ path, init });
      if (now.status === 0) throw new TypeError('Failed to fetch');
      return Response.json(now.body, { status: now.status });
    });
    return { calls, now, api };
  }

  it('room routes map their statuses', async () => {
    const { calls, now, api } = routes();
    const { b } = rig(() => ({ status: 500 }), { api });
    const meta = (i: number) => JSON.parse((calls[i].init.body as FormData).get('meta') as string);
    type Row = [number, unknown, unknown];
    const table: [string, () => Promise<unknown>, string, Row[]][] = [
      [
        'create',
        () => b.roomCreate(INPUT),
        '/api/rooms',
        [
          [200, { code: 'AB2C', id: ROOM }, { ok: true, data: { code: 'AB2C' } }],
          [409, { error: 'have_room', code: 'XY3Z' }, { ok: false, error: 'have_room', code: 'XY3Z' }],
          [429, { error: 'busy' }, { ok: false, error: 'busy' }],
          [429, { error: 'too_fast' }, { ok: false, error: 'too_fast' }],
          [503, { error: 'busy' }, { ok: false, error: 'busy' }],
          [400, { error: 'one_drill' }, { ok: false, error: 'one_drill' }],
          [400, { error: 'bad_request' }, { ok: false, error: 'failed' }],
          [403, { error: 'banned' }, { ok: false, error: 'banned' }],
          [403, { error: 'no_handle' }, { ok: false, error: 'failed' }],
          [500, { error: 'failed' }, { ok: false, error: 'failed' }],
          [200, { nope: 1 }, { ok: false, error: 'failed' }],
          [0, null, { ok: false, error: 'offline' }],
        ],
      ],
      [
        'join',
        () => b.roomJoin('ab2c'),
        '/api/rooms/ab2c/join',
        [
          [200, { id: ROOM }, { ok: true, data: { id: ROOM } }],
          [404, { error: 'not_found' }, { ok: false, error: 'not_found' }],
          [403, { error: 'kicked' }, { ok: false, error: 'kicked' }],
          [403, { error: 'locked' }, { ok: false, error: 'locked' }],
          [409, { error: 'full' }, { ok: false, error: 'full' }],
          [429, { error: 'too_fast' }, { ok: false, error: 'too_fast' }],
          [401, { error: 'unauthorised' }, { ok: false, error: 'failed' }],
          [200, { id: 7 }, { ok: false, error: 'failed' }],
          [0, null, { ok: false, error: 'offline' }],
        ],
      ],
      [
        'settings',
        () => b.roomSettings('AB2C', INPUT),
        '/api/rooms/AB2C/settings',
        [
          [200, { ok: true }, { ok: true, data: null }],
          [404, { error: 'not_found' }, { ok: false, error: 'not_found' }],
          [403, { error: 'not_host' }, { ok: false, error: 'not_host' }],
          [409, { error: 'busy' }, { ok: false, error: 'busy' }],
          [400, { error: 'one_drill' }, { ok: false, error: 'one_drill' }],
          [500, {}, { ok: false, error: 'failed' }],
        ],
      ],
      [
        'start',
        () => b.roomStart('AB2C', true),
        '/api/rooms/AB2C/start',
        [
          [200, { round: 3, goAt: T }, { ok: true, data: { round: 3, goAt: T } }],
          [404, { error: 'not_found' }, { ok: false, error: 'not_found' }],
          [403, { error: 'not_host' }, { ok: false, error: 'not_host' }],
          [409, { error: 'not_ready' }, { ok: false, error: 'not_ready' }],
          [409, { error: 'need_2' }, { ok: false, error: 'need_2' }],
          [409, { error: 'over' }, { ok: false, error: 'over' }],
          [409, { error: 'busy' }, { ok: false, error: 'busy' }],
          [200, { round: '3', goAt: T }, { ok: false, error: 'failed' }],
        ],
      ],
      [
        'submit',
        () => b.roomSubmit('AB2C', 2, 'forfeit'),
        '/api/rooms/AB2C/submit',
        [
          [200, { status: 'dnf' }, { ok: true, data: { status: 'dnf' } }],
          [409, { error: 'done', status: 'ok' }, { ok: true, data: { status: 'ok' } }],
          [409, { error: 'closed' }, { ok: false, error: 'closed' }],
          [404, { error: 'no_round' }, { ok: false, error: 'no_round' }],
          [403, { error: 'not_roster' }, { ok: false, error: 'not_roster' }],
          [413, { error: 'too_large' }, { ok: false, error: 'failed' }],
          [0, null, { ok: false, error: 'offline' }],
        ],
      ],
    ];
    for (const [name, call, path, rows] of table) {
      for (const [status, body, want] of rows) {
        now.status = status;
        now.body = body;
        expect([name, status, body, await call()]).toEqual([name, status, body, want]);
        const last = calls[calls.length - 1];
        expect(last.path).toBe(path);
        expect(last.init.method).toBe('POST');
        expect((last.init.headers as Record<string, string>).authorization).toBe(`Bearer ${TOKEN}`);
      }
    }
    // The bodies: JSON for create, settings and start; join sends none; submit is multipart.
    const first = (p: string) => calls.find((c) => c.path === p)!;
    expect(JSON.parse(first('/api/rooms').init.body as string)).toEqual({ settings: INPUT });
    expect((first('/api/rooms').init.headers as Record<string, string>)['content-type']).toBe('application/json');
    expect(first('/api/rooms/ab2c/join').init.body).toBeUndefined();
    expect(JSON.parse(first('/api/rooms/AB2C/settings').init.body as string)).toEqual({ settings: INPUT });
    expect(JSON.parse(first('/api/rooms/AB2C/start').init.body as string)).toEqual({ force: true });
    const sub = calls.findIndex((c) => c.path === '/api/rooms/AB2C/submit');
    expect(meta(sub)).toEqual({ round: 2, forfeit: true });
    expect(((calls[sub].init.body as FormData).get('log') as Blob).size).toBe(0);
  });

  it('roomSubmit sends a run as meta { round, summary } and its gzip; a code is sent as a path segment', async () => {
    const { calls, api } = routes();
    const { b } = rig(() => ({ status: 500 }), { api });
    const s = summary(3);
    const gz = new Uint8Array([31, 139, 8]);
    await b.roomSubmit('a/b', 4, { summary: s, logGz: gz });
    expect(calls[0].path).toBe('/api/rooms/a%2Fb/submit');
    const form = calls[0].init.body as FormData;
    expect(JSON.parse(form.get('meta') as string)).toEqual({ round: 4, summary: s });
    expect(new Uint8Array(await (form.get('log') as Blob).arrayBuffer())).toEqual(gz);
  });

  it('signed out: every room call but roomsPublic is failed, unasked', async () => {
    const { calls, api } = routes();
    const { b, sent } = rig(() => ({ status: 200, body: [] }), { api, signedIn: false });
    expect(await b.roomCreate(INPUT)).toEqual({ ok: false, error: 'failed' });
    expect(await b.roomJoin('AB2C')).toEqual({ ok: false, error: 'failed' });
    expect(await b.roomSettings('AB2C', INPUT)).toEqual({ ok: false, error: 'failed' });
    expect(await b.roomStart('AB2C', false)).toEqual({ ok: false, error: 'failed' });
    expect(await b.roomSubmit('AB2C', 1, 'forfeit')).toEqual({ ok: false, error: 'failed' });
    expect(await b.roomState('AB2C')).toEqual({ ok: false, error: 'failed' });
    expect(await b.roomPeek('AB2C')).toEqual({ ok: false, error: 'failed' });
    expect(await b.roomAct('AB2C', { kind: 'seen' })).toEqual({ ok: false, error: 'failed' });
    expect(calls).toEqual([]);
    expect(sent.filter(rest)).toEqual([]);
    expect(await b.roomsPublic()).toEqual({ ok: true, data: [] });
    expect(sent.filter(rest).map((s) => s.url.pathname)).toEqual(['/rest/v1/rpc/rooms_public']);
  });

  it('roomState is room_state through roomReadOf: null none, its errors, outside, in; anything else failed', async () => {
    let body: unknown = null;
    const { b, sent } = rig(() => ({ status: 200, body }));
    expect(await b.roomState('ab2c')).toEqual({ ok: true, data: { kind: 'none' } });
    expect(sent[0].method).toBe('POST');
    expect(sent[0].url.pathname).toBe('/rest/v1/rpc/room_state');
    expect(JSON.parse(sent[0].body!)).toEqual({ p_code: 'ab2c' });
    expect(sent[0].headers.get('authorization')).toBe(`Bearer ${TOKEN}`);
    body = { error: 'too_fast' };
    expect(await b.roomState('AB2C')).toEqual({ ok: false, error: 'too_fast' });
    body = { error: 'banned' };
    expect(await b.roomState('AB2C')).toEqual({ ok: false, error: 'banned' });
    body = { error: 'other' };
    expect(await b.roomState('AB2C')).toEqual({ ok: false, error: 'failed' });
    body = { member: false, kicked: true, peek: PEEK };
    expect(await b.roomState('AB2C')).toEqual({ ok: true, data: { kind: 'outside', kicked: true, peek: PEEK } });
    body = {
      id: ROOM,
      code: 'AB2C',
      host: ME,
      public: false,
      locked: false,
      settings: STORED,
      match: 1,
      phase: 'round',
      members: [{ user_id: ME, handle: 'me', avatar_url: null, ready_at: null, watching: false, joined_at: T, seen_at: T }],
      round: { round: 1, match: 1, config: STORED.config, seed: 4_294_967_295, twist: null, go_at: T + 5000, deadline: T + 55000, roster: [ME], closed: false },
      results: [],
      now: T,
    };
    const res = await b.roomState('AB2C');
    expect(res).toMatchObject({ ok: true, data: { kind: 'in', state: { id: ROOM, round: { seed: 4_294_967_295, goAt: T + 5000 } } } });
    body = { ...(body as object), phase: 'x' };
    expect(await b.roomState('AB2C')).toEqual({ ok: false, error: 'failed' });
  });

  it('roomState: a database error is failed; a fetch that cannot reach it offline', async () => {
    let mode: 'error' | 'gone' = 'error';
    const { b } = rig(() => {
      if (mode === 'gone') throw new TypeError('Failed to fetch');
      return { status: 404, body: pgError('PGRST202', 'Could not find the function public.room_state(p_code)') };
    });
    expect(await b.roomState('AB2C')).toEqual({ ok: false, error: 'failed' });
    mode = 'gone';
    expect(await b.roomState('AB2C')).toEqual({ ok: false, error: 'offline' });
  });

  it('roomPeek is room_peek by POST (it writes its limit); roomsPublic is rooms_public(50)', async () => {
    let body: unknown = PEEK;
    const { b, sent } = rig(() => ({ status: 200, body }));
    expect(await b.roomPeek('ab2c')).toEqual({ ok: true, data: PEEK });
    expect(sent[0].method).toBe('POST');
    expect(sent[0].url.pathname).toBe('/rest/v1/rpc/room_peek');
    expect(JSON.parse(sent[0].body!)).toEqual({ p_code: 'ab2c' });
    body = null;
    expect(await b.roomPeek('0000')).toEqual({ ok: true, data: null });
    body = { error: 'too_fast' };
    expect(await b.roomPeek('AB2C')).toEqual({ ok: false, error: 'too_fast' });
    body = { ...PEEK, phase: 'x' };
    expect(await b.roomPeek('AB2C')).toEqual({ ok: false, error: 'failed' });
    body = [PEEK, { ...PEEK, phase: 'x' }];
    expect(await b.roomsPublic()).toEqual({ ok: true, data: [PEEK] });
    const last = sent[sent.length - 1];
    expect(last.url.pathname).toBe('/rest/v1/rpc/rooms_public');
    expect(JSON.parse(last.body!)).toEqual({ p_limit: 50 });
    body = { not: 'a list' };
    expect(await b.roomsPublic()).toEqual({ ok: false, error: 'failed' });
  });

  it('roomAct calls its rpc with these arguments, and passes its text answer through', async () => {
    let answer: unknown = 'ok';
    const { b, sent } = rig(() => ({ status: 200, body: answer }));
    const cases: [RoomAction, string, Record<string, unknown>][] = [
      [{ kind: 'seen' }, 'room_seen', { p_code: 'AB2C' }],
      [{ kind: 'ready', on: true }, 'room_ready', { p_code: 'AB2C', p_on: true }],
      [{ kind: 'ready', on: false }, 'room_ready', { p_code: 'AB2C', p_on: false }],
      [{ kind: 'watch', on: true }, 'room_watch', { p_code: 'AB2C', p_on: true }],
      [{ kind: 'kick', userId: OTHER }, 'room_kick', { p_code: 'AB2C', p_user: OTHER }],
      [{ kind: 'host', userId: OTHER }, 'room_make_host', { p_code: 'AB2C', p_user: OTHER }],
      [{ kind: 'public', on: false }, 'room_public', { p_code: 'AB2C', p_on: false }],
      [{ kind: 'lock', on: true }, 'room_lock', { p_code: 'AB2C', p_on: true }],
      [{ kind: 'leave' }, 'room_leave', { p_code: 'AB2C' }],
      [{ kind: 'new_match' }, 'room_new_match', { p_code: 'AB2C' }],
    ];
    for (const [action, fn, args] of cases) {
      expect(await b.roomAct('AB2C', action)).toEqual({ ok: true, data: null });
      const last = sent[sent.length - 1];
      expect([fn, last.method, last.url.pathname, JSON.parse(last.body!)]).toEqual([fn, 'POST', `/rest/v1/rpc/${fn}`, args]);
    }
    for (const e of ['not_found', 'not_member', 'not_host', 'busy', 'banned']) {
      answer = e;
      expect(await b.roomAct('AB2C', { kind: 'seen' })).toEqual({ ok: false, error: e });
    }
    answer = 'something_else';
    expect(await b.roomAct('AB2C', { kind: 'seen' })).toEqual({ ok: false, error: 'failed' });
    answer = null;
    expect(await b.roomAct('AB2C', { kind: 'seen' })).toEqual({ ok: false, error: 'failed' });
  });

  it('a keepalive forfeit is sent synchronously inside the call: keepalive, the bearer token, { round, forfeit: true }', async () => {
    const posted: { url: string; init: RequestInit }[] = [];
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string, init: RequestInit) => {
        posted.push({ url, init });
        return Response.json({ status: 'dnf' });
      }),
    );
    try {
      // The browser's api: the same reaching(timed(fetch)) supabaseBackend gives.
      const { b, db } = rig(() => ({ status: 500 }), { api: reaching(timed((path, init) => fetch(path, init))) });
      await b.session(); // the token is known once the session has been read (or the auth state reported)
      const p = b.roomSubmit('AB2C', 3, 'forfeit', { keepalive: true });
      // Before anything is awaited: the request is out.
      expect(posted).toHaveLength(1);
      expect(posted[0].url).toBe('/api/rooms/AB2C/submit');
      expect(posted[0].init.method).toBe('POST');
      expect(posted[0].init.keepalive).toBe(true);
      expect((posted[0].init.headers as Record<string, string>).authorization).toBe(`Bearer ${TOKEN}`);
      const form = posted[0].init.body as FormData;
      expect(JSON.parse(form.get('meta') as string)).toEqual({ round: 3, forfeit: true });
      expect((form.get('log') as Blob).size).toBe(0);
      expect(await p).toEqual({ ok: true, data: { status: 'dnf' } });
      // A token refresh reported by the auth client is the token the next one carries.
      const auth = db.auth as unknown as { _notifyAllSubscribers(e: string, s: unknown, broadcast?: boolean): Promise<void> };
      await auth._notifyAllSubscribers('TOKEN_REFRESHED', { access_token: 'access-token-2', user: { id: ME } }, false);
      void b.roomSubmit('AB2C', 4, 'forfeit', { keepalive: true });
      expect((posted[1].init.headers as Record<string, string>).authorization).toBe('Bearer access-token-2');
      // Signed out: nothing more is sent.
      await auth._notifyAllSubscribers('SIGNED_OUT', null, false);
      expect(await b.roomSubmit('AB2C', 4, 'forfeit', { keepalive: true })).toEqual({ ok: false, error: 'failed' });
      expect(posted).toHaveLength(2);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('keepalive is ignored for a real run; with no token known nothing is sent', async () => {
    const { calls, api } = routes();
    const { b } = rig(() => ({ status: 500 }), { api });
    await b.session();
    const s = summary(2);
    const p = b.roomSubmit('AB2C', 1, { summary: s, logGz: new Uint8Array([31, 139]) }, { keepalive: true });
    expect(calls).toHaveLength(0); // a run goes the usual way, after the session is read
    await p;
    expect(calls).toHaveLength(1);
    expect(calls[0].init.keepalive).toBeUndefined();
    expect(JSON.parse((calls[0].init.body as FormData).get('meta') as string)).toEqual({ round: 1, summary: s });

    const out = routes();
    const signedOut = rig(() => ({ status: 500 }), { api: out.api, signedIn: false });
    await signedOut.b.session();
    expect(await signedOut.b.roomSubmit('AB2C', 1, 'forfeit', { keepalive: true })).toEqual({ ok: false, error: 'failed' });
    expect(out.calls).toEqual([]);
  });

  it('keepalive leave posts to the rpc URL with the bearer token', async () => {
    const posted: { url: string; init: RequestInit }[] = [];
    const fetchStub = vi.fn(async (url: string, init: RequestInit) => {
      posted.push({ url, init });
      return new Response(JSON.stringify('ok'), { status: 200, headers: { 'content-type': 'application/json' } });
    });
    vi.stubGlobal('fetch', fetchStub);
    try {
      const { b, sent } = rig(() => ({ status: 500 }), { rest: { url: URL_, key: KEY } });
      expect(await b.roomAct('AB2C', { kind: 'leave' }, { keepalive: true })).toEqual({ ok: true, data: null });
      expect(sent.filter(rest)).toEqual([]);
      expect(posted).toHaveLength(1);
      expect(posted[0].url).toBe(`${URL_}/rest/v1/rpc/room_leave`);
      expect(posted[0].init).toMatchObject({
        method: 'POST',
        keepalive: true,
        headers: { apikey: KEY, authorization: `Bearer ${TOKEN}`, 'content-type': 'application/json' },
      });
      expect(JSON.parse(posted[0].init.body as string)).toEqual({ p_code: 'AB2C' });
      // Its text answer is read as any call's.
      fetchStub.mockImplementationOnce(async () => new Response(JSON.stringify('not_member'), { status: 200 }));
      expect(await b.roomAct('AB2C', { kind: 'leave' }, { keepalive: true })).toEqual({ ok: false, error: 'not_member' });
      fetchStub.mockImplementationOnce(async () => {
        throw new TypeError('Failed to fetch');
      });
      expect(await b.roomAct('AB2C', { kind: 'leave' }, { keepalive: true })).toEqual({ ok: false, error: 'offline' });
      // With no project URL to post to, keepalive goes as a plain call.
      const plain = rig(() => ({ status: 200, body: 'ok' }));
      expect(await plain.b.roomAct('AB2C', { kind: 'leave' }, { keepalive: true })).toEqual({ ok: true, data: null });
      expect(plain.sent.filter(rest).map((s) => s.url.pathname)).toEqual(['/rest/v1/rpc/room_leave']);
    } finally {
      vi.unstubAllGlobals();
    }
  });
});
