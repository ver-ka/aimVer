// The live suite (Task 24): the backend contract, the server path, the database's denials and the
// storage and API checks against the real Supabase project, with the keys in .env.local. It runs only
// under `npm run live` (LIVE=1, all three keys set); the default suite skips it. It lives under
// src/server/ because it holds the secret key (pre-flight B2; secret.test.ts).
//
// Everything it makes belongs to two test users, live-test-<uuid>@example.invalid, and goes with them
// in afterAll, which then checks that no row, user or stored object of theirs is left. A run that died
// part way is cleaned up by the next one (beforeAll removes every user of that pattern first).
// Nothing here prints a key or a token.

import { resolve } from 'node:path';
import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { POST as deletePost } from '../app/api/account/delete/route';
import { DELETE as bannerDelete, POST as bannerPost } from '../app/api/banner/route';
import { POST as runsPost } from '../app/api/runs/route';
import { POST as ticketsPost } from '../app/api/tickets/route';
import type { Doc, SubmitResult, Ticket } from '../account/backend';
import { bannerPath, bannerPaths } from '../account/bannerUpload';
import type { Board } from '../account/boards';
import { backendContract, type ContractRig } from '../account/contract';
import { DOCS_BYTES_MAX, DOC_BYTES_MAX, SUBMIT_GAP_MS } from '../account/fake/limits';
import { gunzipCapped, gzip } from '../account/gzip';
import { HOLD_OVER_TOP } from '../account/plausibility';
import { SupabaseBackend, type Api } from '../account/supabase/backend';
import { reaching, rowOfRun, timed } from '../account/supabase/map';
import { humanRun, humanRunUnder, pngOf, runCfg, summaryFor } from '../account/testing';
import { signTicket, ticketKey } from '../account/ticket';
import { MAX_LOG_BYTES, decodeLog, encodeLog } from '../account/wire';
import { RULES_VERSION, replay } from '../sim';
import type { RunSummary } from '../store';
import { cleanupLogs } from './cleanup';
import { handleSubmit, logPath } from './runs';
import type { ServerDeps, ServerStore } from './store';
import { serviceClient, supabaseServerStore } from './supabase';
import { handleTickets } from './tickets';

const ENV_FILE = resolve(__dirname, '..', '..', '.env.local');
const EMAIL_PREFIX = 'live-test-';
const EMAIL_DOMAIN = '@example.invalid';
/** Where the rig's client keeps the session it is signed in with. */
const SESSION_KEY = 'aimver-live';
/** The tables that hold a player's rows, with the column that names the player. */
const PLAYER_TABLES = [
  ['profiles', 'id'],
  ['runs', 'user_id'],
  ['docs', 'user_id'],
  ['submissions', 'user_id'],
  ['ticket_mints', 'user_id'],
  ['ticket_reuses', 'user_id'],
] as const;
const GRID15: Board = { drill: 'gridshot', durationMs: 15000 };
const GRID60: Board = { drill: 'gridshot', durationMs: 60000 };

/** The project's URL and keys, when LIVE=1 and .env.local holds all three; else null. */
function liveEnv(): { url: string; pub: string; secret: string } | null {
  if (process.env.LIVE !== '1') return null;
  try {
    process.loadEnvFile(ENV_FILE);
  } catch {
    return null;
  }
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const pub = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY;
  const secret = process.env.SUPABASE_SECRET_KEY;
  return url && pub && secret ? { url, pub, secret } : null;
}

const env = liveEnv();

if (env === null) {
  it.skip('live suite: needs LIVE=1 and the three keys in .env.local (npm run live)', () => {});
} else {
  const { url, pub, secret } = env;
  vi.setConfig({ testTimeout: 200_000, hookTimeout: 120_000 });

  const admin: SupabaseClient = serviceClient(url, secret);
  const store: ServerStore = supabaseServerStore(url, secret);
  let deps: ServerDeps;

  /** A test user: the session JSON as auth-js stores it. */
  interface Player {
    id: string;
    session: string;
  }
  const players = {} as Record<1 | 2, Player>;
  /** Every test user id made in this run, for the check after afterAll. */
  const made = new Set<string>();

  const fail = (what: string, e: { message?: string } | null) => new Error(`${what}: ${e?.message ?? 'no answer'}`);
  const tokenOf = (n: 1 | 2): string => (JSON.parse(players[n].session) as { access_token: string }).access_token;
  const pause = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));
  /** A client with no session: the anon role, through the publishable key. */
  const anon = () => createClient(url, pub, { auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false } });
  /** A client acting as test user `n` (the authenticated role). */
  const asPlayer = (n: 1 | 2) => {
    const token = tokenOf(n);
    return createClient(url, pub, { accessToken: async () => token });
  };

  /** A confirmed user with a random password, signed in once with it. */
  async function createPlayer(): Promise<Player> {
    const email = `${EMAIL_PREFIX}${crypto.randomUUID()}${EMAIL_DOMAIN}`;
    const password = Buffer.from(crypto.getRandomValues(new Uint8Array(24))).toString('base64url');
    const { data, error } = await admin.auth.admin.createUser({ email, password, email_confirm: true });
    if (error || !data.user) throw fail('createUser', error);
    made.add(data.user.id);
    const signIn = await anon().auth.signInWithPassword({ email, password });
    if (signIn.error || !signIn.data.session) throw fail('signInWithPassword', signIn.error);
    return { id: data.user.id, session: JSON.stringify(signIn.data.session) };
  }

  /** The ids of every user of the test pattern. */
  async function testUsers(): Promise<string[]> {
    const ids: string[] = [];
    for (let page = 1; ; page++) {
      const { data, error } = await admin.auth.admin.listUsers({ page, perPage: 1000 });
      if (error) throw fail('listUsers', error);
      for (const u of data.users) if (u.email?.startsWith(EMAIL_PREFIX) && u.email.endsWith(EMAIL_DOMAIN)) ids.push(u.id);
      if (data.users.length < 1000) return ids;
    }
  }

  /** Every row and stored object of these players, their users kept: fresh players again. */
  async function wipe(ids: readonly string[]): Promise<void> {
    for (const [table, column] of PLAYER_TABLES) {
      const { error } = await admin.from(table).delete().in(column, [...ids]);
      if (error) throw fail(`wipe ${table}`, error);
    }
    for (const id of ids) {
      const logs = (await store.listLogs(`${id}/`, null, 1000)).logs.map((l) => l.path);
      if (logs.length > 0 && (await store.removeLogs(logs)).length !== logs.length) throw new Error('wipe: a log stayed');
      if ((await store.removeBanners(bannerPaths(id))).length !== 3) throw new Error('wipe: a banner stayed');
    }
  }

  /** How many rows of these players each table holds. */
  async function rowsOf(ids: readonly string[]): Promise<Record<string, number>> {
    const out: Record<string, number> = {};
    for (const [table, column] of PLAYER_TABLES) {
      const { count, error } = await admin.from(table).select('*', { count: 'exact', head: true }).in(column, [...ids]);
      if (error) throw fail(`count ${table}`, error);
      out[table] = count ?? -1;
    }
    return out;
  }

  // The app's routes in process: the route handlers themselves, over serverDeps (the keys in process.env).
  const ROUTES: Record<string, Record<string, (r: Request) => Promise<Response>>> = {
    '/api/tickets': { POST: ticketsPost },
    '/api/runs': { POST: runsPost },
    '/api/banner': { POST: bannerPost, DELETE: bannerDelete },
    '/api/account/delete': { POST: deletePost },
  };

  // The rig's one client keeps the session in a map: signing in as a player puts their stored session
  // there, so each test user signs in with a password once, not once a case.
  const mem = new Map<string, string>();
  const db = createClient(url, pub, {
    auth: {
      storage: { getItem: (k) => mem.get(k) ?? null, setItem: (k, v) => void mem.set(k, v), removeItem: (k) => void mem.delete(k) },
      storageKey: SESSION_KEY,
      persistSession: true,
      autoRefreshToken: false,
      detectSessionInUrl: false,
    },
    global: { fetch: reaching(timed((input, init) => fetch(input, init))) },
  });
  let current: 1 | 2 | null = null;
  /** Players whose account a case deleted: made again when next signed in. */
  const deleted = new Set<1 | 2>();
  const api: Api = async (path, init) => {
    const handler = ROUTES[path]?.[init.method ?? 'GET'];
    if (!handler) return Response.json({ error: 'not_found' }, { status: 404 });
    const res = await handler(new Request(new URL(path, 'http://localhost'), init));
    if (path === '/api/account/delete' && res.status === 200 && current !== null) deleted.add(current);
    return res;
  };
  /** The session the client holds now goes back to its player (a refresh may have replaced it). */
  const keep = () => {
    const held = mem.get(SESSION_KEY);
    if (current !== null && !deleted.has(current) && held) players[current].session = held;
  };
  async function signInAs(n: 1 | 2): Promise<void> {
    keep();
    if (deleted.has(n)) {
      players[n] = await createPlayer();
      deleted.delete(n);
    }
    mem.set(SESSION_KEY, players[n].session);
    current = n;
  }
  async function signOut(): Promise<void> {
    keep();
    mem.delete(SESSION_KEY);
    current = null;
  }
  async function freshPlayers(): Promise<SupabaseBackend> {
    await signOut();
    for (const n of [1, 2] as const) {
      if (deleted.has(n)) {
        players[n] = await createPlayer();
        deleted.delete(n);
      }
    }
    await wipe([players[1].id, players[2].id]);
    return new SupabaseBackend(db, api);
  }

  const rig = async (): Promise<ContractRig> => ({
    backend: await freshPlayers(),
    signInAs,
    signOut,
    elapse: pause,
  });

  /** A player with a fresh handle, signed in on `b`. */
  async function withHandle(b: SupabaseBackend, n: 1 | 2): Promise<string> {
    await signInAs(n);
    const h = `lt_${crypto.randomUUID().replace(/-/g, '').slice(0, 12)}`;
    const p = await b.claimHandle(h);
    if (!p.ok) throw new Error(`claimHandle: ${p.error}`);
    return h;
  }

  /** A ticket the server's key signs, issued 20 s ago, so a 15 s run on it may be submitted now. */
  const ticketFor = (uid: string, board: Board, seed: number): Promise<Ticket> =>
    signTicket(deps.key, { id: crypto.randomUUID(), uid, drill: board.drill, durationMs: board.durationMs, seed, iat: Date.now() - 20_000 });

  /** A log read as the anon role with the publishable key alone, by the storage API: its status and bytes. */
  async function anonLog(path: string): Promise<{ status: number; bytes: Uint8Array }> {
    const res = await fetch(`${url}/storage/v1/object/logs/${path}`, { headers: { apikey: pub } });
    return { status: res.status, bytes: new Uint8Array(await res.arrayBuffer()) };
  }

  function runOf(i: number, over: Partial<RunSummary> = {}): RunSummary {
    return {
      id: crypto.randomUUID(),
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

  beforeAll(async () => {
    // A run that died part way left its users: they go first, with everything of theirs.
    for (const id of await testUsers()) await store.deleteUser(id);
    deps = {
      store,
      key: await ticketKey(secret),
      now: () => Date.now(),
      seed: () => crypto.getRandomValues(new Uint32Array(1))[0],
      uuid: () => crypto.randomUUID(),
    };
    players[1] = await createPlayer();
    players[2] = await createPlayer();
  });

  afterAll(async () => {
    await signOut();
    for (const id of await testUsers()) expect(await store.deleteUser(id)).toBe(true);
    expect(await testUsers()).toEqual([]);
    const ids = [...made];
    expect(await rowsOf(ids)).toEqual(Object.fromEntries(PLAYER_TABLES.map(([t]) => [t, 0])));
    for (const id of ids) {
      expect((await store.listLogs(`${id}/`, null, 10)).logs).toEqual([]);
      expect((await store.listBanners(`${id}/`, null, 10)).banners).toEqual([]);
    }
  });

  // 20000 runs (and 16 MiB of summaries) on a shared free-tier project: the docs half runs below.
  backendContract('supabase (live)', rig, {
    'quota: a push past the budget lands nothing and answers quota': 'needs 20000 runs on the live project; the docs half runs in the live suite',
  });

  describe('live: quota', () => {
    it('docs: a push past the 4 MiB budget lands nothing and answers quota', async () => {
      const b = await freshPlayers();
      await withHandle(b, 1);
      const at = '2026-01-01T00:00:00.000Z';
      const big = (i: number): Doc => ({ kind: 'preset', id: `big${i}`, data: { s: 'a'.repeat(DOC_BYTES_MAX - 9) }, changedAt: at, deleted: false });
      for (let i = 0; i < DOCS_BYTES_MAX / DOC_BYTES_MAX; i++) expect(await b.pushDocs([big(i)])).toEqual({ ok: true, data: null });
      expect(await b.pushDocs([{ kind: 'preset', id: 'one_more', data: { a: 1 }, changedAt: at, deleted: false }])).toEqual({ ok: false, error: 'quota' });
      const { data } = await admin.from('docs').select('id').eq('user_id', players[1].id).eq('id', 'one_more');
      expect(data).toEqual([]);
    });
  });

  describe('live: the server path', () => {
    let b: SupabaseBackend;
    let uid: string;
    let token: string;
    let first: { ticket: Ticket; summary: RunSummary; gz: Uint8Array; reply: SubmitResult; score: number };
    let forged: { ticket: Ticket; summary: RunSummary; gz: Uint8Array; reply: SubmitResult };
    let better: { summary: RunSummary; gz: Uint8Array };
    /** Why the cases after the first are skipped, when the first is. */
    let firstSkipped: string | null = null;
    const FIRST_SEED = 4242;

    beforeAll(async () => {
      b = await freshPlayers();
      // A low board top, as real players may hold one: player 2's counted run at half what the plain
      // honest run scores, so the cases below must pick runs that top does not hold (HOLD_OVER_TOP).
      // A real top above it is what counts instead.
      await withHandle(b, 2);
      const plain = humanRun(runCfg(GRID15.drill, GRID15.durationMs, FIRST_SEED), 1).result.score;
      const low = rowOfRun(players[2].id, { summary: runOf(1, { durationMs: GRID15.durationMs, score: Math.floor(plain / 2) }), verified: true, held: false, logPath: null });
      const planted = await admin.from('runs').insert(low);
      if (planted.error) throw fail('plant a low top', planted.error);
      await withHandle(b, 1);
      uid = players[1].id;
      token = tokenOf(1);
    });

    /** Honest runs of `cfg` past humanRuns: more seeds, and seeds 1 to 20 at each idle stretch. */
    function* moreRuns(cfg: ReturnType<typeof runCfg>) {
      for (let seed = 2; seed < 60; seed++) yield humanRun(cfg, seed);
      for (let ms = 1000; ms <= cfg.durationMs - 2500; ms += 1000) for (let seed = 1; seed <= 20; seed++) yield humanRun(cfg, seed, [1000, ms]);
    }

    async function submit(ticket: Ticket, summary: RunSummary, gz: Uint8Array) {
      return handleSubmit(deps, token, { summary, ticket }, gz, 'aimver-live-test');
    }

    it('a fresh ticket and an honest run the board top does not hold: verified, its log readable signed out and the same replay, on the board', async (ctx) => {
      const top = await store.topScore(GRID15);
      expect(top).not.toBeNull();
      const ticket = await ticketFor(uid, GRID15, FIRST_SEED);
      const run = humanRunUnder(runCfg(GRID15.drill, GRID15.durationMs, ticket.seed), top, 1);
      if (run === null) {
        firstSkipped = `every honest run scores past ${HOLD_OVER_TOP} × the gridshot 15 s top of ${top}`;
        return ctx.skip(firstSkipped);
      }
      const summary = summaryFor(run);
      const gz = await gzip(encodeLog(run.log)!);
      const reply = await submit(ticket, summary, gz);
      expect(reply.status).toBe(200);
      expect(reply.body).toMatchObject({ status: 'verified', reason: null, logStored: true });
      first = { ticket, summary, gz, reply: reply.body as SubmitResult, score: run.result.score };

      // The anon role reads it with the publishable key: the very bytes, the same replay.
      const path = logPath(uid, summary.id);
      const read = await anonLog(path);
      expect(read.status).toBe(200);
      expect(read.bytes).toEqual(gz);
      expect(replay(decodeLog(await gunzipCapped(read.bytes, MAX_LOG_BYTES)))).toEqual(replay(run.log));
      // The bucket is private: no public URL serves it.
      expect((await fetch(`${url}/storage/v1/object/public/logs/${path}`)).status).not.toBe(200);
      // The app's own read, signed out.
      await signOut();
      const viaApp = await b.log(path);
      expect(viaApp.ok && viaApp.data !== null && Buffer.from(viaApp.data).equals(Buffer.from(gz))).toBe(true);
      const mine = await b.boardRank(GRID15, null, uid);
      expect(mine.ok && mine.data?.row).toMatchObject({ userId: uid, runId: summary.id, score: run.result.score, hasLog: true });
      await signInAs(1);
    });

    it('a forged score: unverified (mismatch), with the submissions detail', async () => {
      await pause(SUBMIT_GAP_MS + 200);
      const ticket = await ticketFor(uid, GRID15, 777);
      const run = humanRun(runCfg(GRID15.drill, GRID15.durationMs, ticket.seed), 2);
      const summary = summaryFor(run, { score: run.result.score + 1 });
      const gz = await gzip(encodeLog(run.log)!);
      const reply = await submit(ticket, summary, gz);
      expect(reply).toEqual({ status: 200, body: { status: 'unverified', reason: 'mismatch', rank: null, total: null, logStored: false } });
      forged = { ticket, summary, gz, reply: reply.body as SubmitResult };
      const { data, error } = await admin.from('submissions').select('outcome, detail').eq('ticket_id', ticket.id).single();
      expect(error).toBeNull();
      expect(data?.outcome).toEqual(reply.body);
      expect(data?.detail).toMatchObject({ submitted: { score: summary.score }, replayed: { score: run.result.score }, userAgent: 'aimver-live-test' });
      const row = await admin.from('runs').select('verified, log_path').eq('user_id', uid).eq('id', summary.id).single();
      expect(row.data).toEqual({ verified: false, log_path: null });
    });

    it('the same ticket and run again: the first outcome', async (ctx) => {
      if (firstSkipped !== null) return ctx.skip(`the first run was skipped: ${firstSkipped}`);
      expect(await submit(first.ticket, first.summary, first.gz)).toEqual({ status: 200, body: first.reply });
      expect(await submit(forged.ticket, forged.summary, forged.gz)).toEqual({ status: 200, body: forged.reply });
    });

    it('a held run’s log is closed to readers, and cleanupLogs removes only logs that are no best', async (ctx) => {
      if (firstSkipped !== null) return ctx.skip(`the first run was skipped: ${firstSkipped}`);
      // A second run on the same targets that beats the first, but not by enough to be held: the
      // board's top is then at least the first's score, so it holds neither.
      const cfg = runCfg(GRID15.drill, GRID15.durationMs, first.ticket.seed);
      let pick: ReturnType<typeof humanRun> | null = null;
      for (const run of moreRuns(cfg)) {
        if (run.result.score > first.score && run.result.score <= first.score * HOLD_OVER_TOP) {
          pick = run;
          break;
        }
      }
      if (pick === null) return ctx.skip(`no honest run scores between the first's ${first.score} and ${HOLD_OVER_TOP} × it`);
      await pause(SUBMIT_GAP_MS + 200);
      const ticket = await ticketFor(uid, GRID15, first.ticket.seed);
      better = { summary: summaryFor(pick), gz: await gzip(encodeLog(pick.log)!) };
      const reply = await submit(ticket, better.summary, better.gz);
      expect(reply.body).toMatchObject({ status: 'verified', logStored: true });
      const firstPath = logPath(uid, first.summary.id);
      const betterPath = logPath(uid, better.summary.id);

      // Held: its log reads as missing, and the first run is the best again.
      const hold = await admin.from('runs').update({ held: true }).eq('user_id', uid).eq('id', better.summary.id);
      expect(hold.error).toBeNull();
      expect((await anonLog(betterPath)).status).not.toBe(200);
      const viaApp = await b.log(betterPath);
      expect(viaApp).toEqual({ ok: true, data: null });
      // Neither log is stale: the first is the best, and a held run keeps its own.
      await cleanupLogs(deps);
      expect((await store.listLogs(`${uid}/`, null, 10)).logs.map((l) => l.path).sort()).toEqual([firstPath, betterPath].sort());

      // Cleared: the first run is no best any more, and only its log goes.
      expect((await admin.from('runs').update({ held: false }).eq('user_id', uid).eq('id', better.summary.id)).error).toBeNull();
      expect((await cleanupLogs(deps)).removed).toBeGreaterThanOrEqual(1);
      expect((await store.listLogs(`${uid}/`, null, 10)).logs.map((l) => l.path)).toEqual([betterPath]);
      const firstRow = await admin.from('runs').select('log_path').eq('user_id', uid).eq('id', first.summary.id).single();
      expect(firstRow.data).toEqual({ log_path: null });
      expect((await anonLog(firstPath)).status).not.toBe(200);
      expect((await anonLog(betterPath)).status).toBe(200);
    });

    it('under real concurrency: 11 mints of 3 at once give exactly 10 (30 a board an hour); one ticket submitted twice at once is judged once', async () => {
      const mints = await Promise.all(Array.from({ length: 11 }, () => handleTickets(deps, token, { drill: GRID60.drill, durationMs: GRID60.durationMs, count: 3 })));
      expect(mints.map((m) => m.status).sort()).toEqual([...Array(10).fill(200), 429]);
      const { count } = await admin.from('ticket_mints').select('*', { count: 'exact', head: true }).eq('user_id', uid).eq('duration_ms', GRID60.durationMs);
      expect(count).toBe(10);

      await pause(SUBMIT_GAP_MS + 200);
      const ticket = await ticketFor(uid, GRID15, 99);
      const run = humanRun(runCfg(GRID15.drill, GRID15.durationMs, ticket.seed), 5);
      const summary = summaryFor(run);
      const gz = await gzip(encodeLog(run.log)!);
      const both = await Promise.all([submit(ticket, summary, gz), submit(ticket, summary, gz)]);
      const ok = both.filter((r) => r.status === 200);
      expect(ok.length).toBeGreaterThanOrEqual(1);
      for (const r of ok) expect(r.body).toEqual(ok[0].body);
      for (const r of both.filter((x) => x.status !== 200)) expect(r).toEqual({ status: 503, body: { error: 'pending' } });
      expect((ok[0].body as SubmitResult).status).not.toBe('unverified');
      const subs = await admin.from('submissions').select('ticket_id').eq('ticket_id', ticket.id);
      expect(subs.data).toHaveLength(1);
    });
  });

  describe('live: denials on the real database', () => {
    let u1: string;
    beforeAll(async () => {
      const b = await freshPlayers();
      await withHandle(b, 2);
      await withHandle(b, 1);
      u1 = players[1].id;
      expect(await b.pushDocs([{ kind: 'preset', id: 'p1', data: { a: 1 }, changedAt: '2026-01-01T00:00:00.000Z', deleted: false }])).toEqual({ ok: true, data: null });
      expect(await b.pushRuns([runOf(1)])).toEqual({ ok: true, data: null });
    });

    it('a client insert of a verified run fails, as does one in another player’s name', async () => {
      const c = asPlayer(1);
      const verified = await c.from('runs').insert(rowOfRun(u1, { summary: runOf(2), verified: true, held: false, logPath: null }));
      expect(verified.error?.code).toBe('42501');
      const theirs = await c.from('runs').insert(rowOfRun(players[2].id, { summary: runOf(3), verified: false, held: false, logPath: null }));
      expect(theirs.error?.code).toBe('42501');
      const { count } = await admin.from('runs').select('*', { count: 'exact', head: true }).in('user_id', [u1, players[2].id]);
      expect(count).toBe(1);
    });

    it('player 2 reads none of player 1’s docs, runs or submissions', async () => {
      const c = asPlayer(2);
      for (const table of ['docs', 'runs', 'submissions'] as const) {
        const { data, error } = await c.from(table).select('*').eq('user_id', u1);
        expect(error).toBeNull();
        expect(data).toEqual([]);
      }
      // Player 1 does read their own.
      expect((await asPlayer(1).from('docs').select('id').eq('user_id', u1)).data).toEqual([{ id: 'p1' }]);
    });

    it('anon selects nothing of runs, docs, profiles, submissions or the server’s tables', async () => {
      const c = anon();
      for (const table of ['runs', 'docs', 'profiles', 'submissions', 'ticket_mints', 'ticket_reuses', 'capacity', 'reserved_handles']) {
        const { error } = await c.from(table).select('*').limit(1);
        expect({ table, code: error?.code }).toEqual({ table, code: '42501' });
      }
    });

    it('a client cannot call submit_guard or any other service-role function', async () => {
      const id = crypto.randomUUID();
      const calls: [string, Record<string, unknown>][] = [
        ['submit_guard', { p_user: u1, p_ticket: id, p_run: id }],
        ['submit_finish', { p_ticket: id, p_outcome: {}, p_detail: null }],
        ['server_write_run', { p_user: u1, p_run: {} }],
        ['mint_guard', { p_user: u1, p_drill: 'gridshot', p_duration_ms: 15000, p_count: 1 }],
        ['banner_claim', { p_user: u1, p_upload: true }],
        ['clear_log_paths', { p_refs: [] }],
        ['stale_logs', { p_week_start: new Date().toISOString(), p_limit: 1 }],
        ['prune_submissions', { p_limit: 1 }],
        ['best_score', { p_user: u1, p_drill: 'gridshot', p_duration_ms: 15000, p_since: null }],
        ['top_score', { p_drill: 'gridshot', p_duration_ms: 15000 }],
      ];
      for (const [who, c] of [['authenticated', asPlayer(1)], ['anon', anon()]] as const) {
        for (const [fn, args] of calls) {
          const { error } = await c.rpc(fn, args);
          expect({ who, fn, code: error?.code }).toEqual({ who, fn, code: '42501' });
        }
      }
    });
  });

  describe('live: storage, grants and the API surface', () => {
    let u1: string;
    let handle: string;
    beforeAll(async () => {
      const b = await freshPlayers();
      handle = await withHandle(b, 1);
      u1 = players[1].id;
    });

    it('logs: list-v2 gives whole paths and pages by cursor; a removal of a missing path succeeds', async () => {
      const paths = [crypto.randomUUID(), crypto.randomUUID()].map((r) => logPath(u1, r)).sort();
      for (const p of paths) expect(await store.putLog(p, new Uint8Array([31, 139, 8, 0]))).toBe(true);
      const page1 = await store.listLogs(`${u1}/`, null, 1);
      expect(page1.logs.map((l) => l.path)).toEqual([paths[0]]);
      expect(Number.isFinite(page1.logs[0].at)).toBe(true);
      expect(page1.next).not.toBeNull();
      const page2 = await store.listLogs(`${u1}/`, page1.next, 1);
      expect(page2.logs.map((l) => l.path)).toEqual([paths[1]]);
      if (page2.next !== null) expect((await store.listLogs(`${u1}/`, page2.next, 1)).logs).toEqual([]);
      const missing = logPath(u1, crypto.randomUUID());
      expect(await store.removeLogs([...paths, missing])).toEqual([...paths, missing]);
      expect((await store.listLogs(`${u1}/`, null, 10)).logs).toEqual([]);
    });

    it('banners: the bucket refuses another type and past 512 KiB even for service_role; a file is served as its image type, cached 300 s, and ?v= gives the new one', async () => {
      const path = bannerPath(u1, 'png');
      const bucket = admin.storage.from('banners');
      expect((await bucket.upload(path, new TextEncoder().encode('<html></html>'), { contentType: 'text/html', upsert: true })).error).not.toBeNull();
      expect((await bucket.upload(path, pngOf(10, 10, undefined, 600_000), { contentType: 'image/png', upsert: true })).error).not.toBeNull();

      const one = pngOf(30, 10, [1, 2, 3]);
      expect(await store.putBanner(path, one, 'image/png')).toBe(true);
      const publicUrl = bucket.getPublicUrl(path).data.publicUrl;
      const r1 = await fetch(`${publicUrl}?v=1`);
      expect(r1.status).toBe(200);
      expect(r1.headers.get('content-type')).toBe('image/png');
      // Storage's public endpoint sends no x-content-type-options (checked 2026-12-04): what keeps a
      // banner an image is the server's check of its bytes and the image type it is stored under.
      expect(r1.headers.get('cache-control')).toContain('max-age=300');
      expect(new Uint8Array(await r1.arrayBuffer())).toEqual(one);

      const two = pngOf(30, 10, [200, 100, 50]);
      expect(await store.putBanner(path, two, 'image/png')).toBe(true);
      const r2 = await fetch(`${publicUrl}?v=2`);
      expect(new Uint8Array(await r2.arrayBuffer())).toEqual(two);
      expect(await store.removeBanners(bannerPaths(u1))).toHaveLength(3);
    });

    it('banner_at keeps its milliseconds through PostgREST', async () => {
      const v = Math.floor(Date.now() / 1000) * 1000 + 123;
      expect(await store.stampBanner(u1, { ext: 'webp', v })).toBe(true);
      expect(await store.bannerStamps([u1])).toEqual([{ userId: u1, file: { ext: 'webp', v } }]);
      expect((await asPlayer(1).from('profiles').update({ banner: 'custom' }).eq('id', u1)).error).toBeNull();
      const page = await anon().rpc('profile_page', { p_handle: handle });
      expect(page.error).toBeNull();
      expect((page.data as { banner_file: unknown }).banner_file).toEqual({ ext: 'webp', v });
      await store.clearBannerStamps([u1]);
    });

    it('service_role reads, writes, updates and deletes every table of the app', async () => {
      for (const table of ['profiles', 'runs', 'docs', 'submissions', 'ticket_mints', 'ticket_reuses', 'capacity', 'reserved_handles']) {
        expect({ table, error: (await admin.from(table).select('*').limit(1)).error }).toEqual({ table, error: null });
      }
      const run = rowOfRun(u1, { summary: runOf(9), verified: false, held: false, logPath: null });
      expect((await admin.from('runs').insert(run)).error).toBeNull();
      expect((await admin.from('runs').update({ hidden: true }).eq('user_id', u1).eq('id', run.id as string)).error).toBeNull();
      expect((await admin.from('runs').delete().eq('user_id', u1).eq('id', run.id as string)).error).toBeNull();
      const doc = { user_id: u1, kind: 'preset', id: 'svc', data: { a: 1 }, changed_at: new Date().toISOString(), deleted: false };
      expect((await admin.from('docs').insert(doc)).error).toBeNull();
      expect((await admin.from('docs').update({ data: { a: 2 } }).eq('user_id', u1).eq('id', 'svc')).error).toBeNull();
      expect((await admin.from('docs').delete().eq('user_id', u1).eq('id', 'svc')).error).toBeNull();
      expect((await admin.from('profiles').update({ banned: false }).eq('id', u1)).error).toBeNull();
      // Updates and deletes that match no row still need the privilege: the shared tables are left as they are.
      expect((await admin.from('reserved_handles').delete().eq('handle', 'lt_no_such_row')).error).toBeNull();
      expect((await admin.from('capacity').update({ full_now: false }).eq('id', -1)).error).toBeNull();
      for (const table of ['submissions', 'ticket_mints', 'ticket_reuses']) {
        expect({ table, error: (await admin.from(table).delete().eq('user_id', u1)).error }).toEqual({ table, error: null });
      }
    });

    // On this project pg_graphql is not enabled (the endpoint answers so, checked 2026-12-04); should it
    // be turned on, this still holds the anon role to seeing none of these names.
    it('anon GraphQL introspection lists nothing of the private schema or the server’s functions and tables', async () => {
      const res = await fetch(`${url}/graphql/v1`, {
        method: 'POST',
        headers: { apikey: pub, 'content-type': 'application/json' },
        body: JSON.stringify({ query: '{ __schema { types { name } queryType { fields { name } } mutationType { fields { name } } } }' }),
      });
      const text = await res.text();
      for (const name of ['log_readable', 'private', 'submit_guard', 'mint_guard', 'server_write_run', 'banner_claim', 'ticket_mints', 'ticket_reuses', 'submissions']) {
        expect({ name, listed: text.toLowerCase().includes(name.toLowerCase()) }).toEqual({ name, listed: false });
      }
    });
  });
}
