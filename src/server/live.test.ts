// The live suite (Task 24): the backend contract, the server path, the database's denials and the
// storage and API checks against the real Supabase project, with the keys in .env.local. It runs only
// under `npm run live` (LIVE=1, all three keys set); the default suite skips it. It lives under
// src/server/ because it holds the secret key (pre-flight B2; secret.test.ts).
//
// Everything it makes belongs to two test users, live-test-<uuid>@example.invalid, and goes with them
// in afterAll, which then checks that no row, user or stored object of theirs is left. The avatar cases
// make users of their own, of the same pattern, and remove each in afterEach with its profile and its
// stored files. A run that died part way is cleaned up by the next one (beforeAll removes every user of
// that pattern first).
// Nothing here prints a key or a token.

import { createHash } from 'node:crypto';
import { resolve } from 'node:path';
import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { POST as deletePost } from '../app/api/account/delete/route';
import { DELETE as avatarDelete, POST as avatarPost } from '../app/api/avatar/route';
import { DELETE as bannerDelete, POST as bannerPost } from '../app/api/banner/route';
import { POST as runsPost } from '../app/api/runs/route';
import { GET as dailyGet } from '../app/api/daily/route';
import { GET as seasonsGet } from '../app/api/seasons/route';
import { POST as ticketsPost } from '../app/api/tickets/route';
import { POST as roomCreatePost } from '../app/api/rooms/route';
import { POST as roomJoinPost } from '../app/api/rooms/[code]/join/route';
import { POST as roomSettingsPost } from '../app/api/rooms/[code]/settings/route';
import { POST as roomStartPost } from '../app/api/rooms/[code]/start/route';
import { POST as roomSubmitPost } from '../app/api/rooms/[code]/submit/route';
import { AVATAR_BYTES_MAX, avatarPath, avatarRule, storageAvatarUrl, type AvatarExt } from '../account/avatarUpload';
import type { Doc, SubmitResult, Ticket } from '../account/backend';
import { bannerPath, bannerPaths } from '../account/bannerUpload';
import type { Board } from '../account/boards';
import { backendContract, type ContractRig } from '../account/contract';
import { DOC_BYTES_MAX, MINTS_BOARD_HOUR_MAX, SUBMIT_GAP_MS, clientAllowance } from '../account/fake/limits';
import { gunzipCapped, gzip } from '../account/gzip';
import { HOLD_OVER_TOP } from '../account/plausibility';
import { SupabaseBackend, type Api } from '../account/supabase/backend';
import { SupabaseRoomBus } from '../account/supabase/roomBus';
import type { RoomBusHandlers } from '../rooms/bus';
import { reaching, rowOfRun, timed } from '../account/supabase/map';
import { humanRun, humanRunUnder, pngOf, runCfg, summaryFor, webpOf } from '../account/testing';
import { signTicket, ticketKey } from '../account/ticket';
import { MAX_LOG_BYTES, decodeLog, encodeLog } from '../account/wire';
import { DAILY_SECRET_MIN } from '../daily/seed';
import { RULES_VERSION, replay } from '../sim';
import type { RunSummary } from '../store';
import { AVATAR_GAP_MS } from './avatar';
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
  ['room_members', 'user_id'],
  ['room_results', 'user_id'],
  ['room_limits', 'user_id'],
] as const;
const GRID15: Board = { drill: 'gridshot', durationMs: 15000 };
const GRID60: Board = { drill: 'gridshot', durationMs: 60000 };

const fromBase64 = (parts: readonly string[]): Uint8Array<ArrayBuffer> => new Uint8Array(Buffer.from(parts.join(''), 'base64'));
// Two real pictures the avatar route takes, 256 × 256 (a disc on the dark ground), made with sharp
// 0.35.6 (libvips) and decoded at 256 × 256 by sharp and by macOS ImageIO (sips) before they were
// put here: a lossy WebP (VP8) of 992 bytes and a baseline JPEG of 1683 bytes.
const AVATAR_WEBP = fromBase64([
  'UklGRtgDAABXRUJQVlA4IMwDAABwJACdASoAAQABPu12s1Spp6SjJBOIaTAdiWVu4XVQ8Fs/6rVZPLb7nMofKDF7ZXzO+ct5ym+3b0JgsO+DXztJ+wGUxFRZECtIeh7z38z//+AwJYeC',
  'aZgrAnfEOpUG3VBt05QQ+G3V418NunJxcfsF08XCIiMJRlrkw7fNJ0cj2pOT576nIDYeGkupRukH+PEHT1sTD01xuWi6RhtGNOGjqO98J30P8TAlyJUW983oKbO51I9dwhJbg6khs4W4',
  'Fpn+scQJBdORgEp/vEgaQFxLIjr2hZI3PC7i2ZlpNBXBuRHXo3o0g2ODqZRjOQmB3zESSTLXgsYod4C5r30oXEcJanB/hV9WOwRuD56QLJWTkTaw2B9vT5DOACKSRsD5r4bdOTviHUnJ',
  '3xDqRwAA/v7QitUpJykQ992x0bLDDeSSpUA1k+wAOoTTADJcsoD7QAsneNHlWHIcTZD5llmjRdu/lUI/gPpMk1c2M5ZZJjKY0dwUHaJ4oUniE+e4Brukig1sPMperCoRyVAp00fEJ9Ut',
  'PhbpCvdZ90fJoxz4X4P5JC//BdpRXSzNakY01mb06l24n2h5ilORfGqjy4OPDxYia2Ni8TGb0MOqt+XP9ju9R+XfDGZJ1y983bCxc4/2xODzp9rjFK538FQFIHdolEgcxyML3+spL59w',
  'IwnZ+HXJLx8lspJZ7ZEYSHIux8XfTFcOazFs2CNE2V57R/9gWBoJkUzrPhGJjW18oIIZ6+5G1dC3EQAMUeIuyTSf0N50znByR/iq7IvdcsTtEr7MoMJE2EFvqViO8pSYEmwko3pMCe/P',
  '8YybgnkxIYwQjBMIWqe+w7AtdqHovxM35uwNc5xWh6O20P5u/1pG/t+qR4jGkItqLxbYYeio/9UKkhe6nTEFQSEbwKZIi/4Xav1FHcdF8x650wrsyporB++LYlBUExpPThw07xtZyVrM',
  'euklrfyjieQ4vOI5sZ+gEEmQ60BZrMcV+wjcvpK/IjnrHK9vWoQ+Q+Lk99HKsvE/xve40cJvJiwv1xraPo3DWc+LdEev+pdwQR2rxV8cTEoonqtXbzj05F612WHjX1DViZQ0zhWlOw3G',
  '6W5H5iRvHyQtmNKUjF3j3AL6DYDA6fQ7qBvIBO4F1MKRpnZR4I57kY0UavPXZoN3S5dc1e5pO0DPwT+aTVy6xc3mseiDEUNEOeM/8OJofPva+BT909g7k96vbF1Rn/Lgi7rBg2XpAQsh',
  '8m1Htz0hoyj9rm0VQJAoMzrBk6LZg09X83oN4jEevvjEndlaQPgAAAAAAAAAAAA=',
]);
const AVATAR_JPEG = fromBase64([
  '/9j/2wBDABQODxIPDRQSEBIXFRQYHjIhHhwcHj0sLiQySUBMS0dARkVQWnNiUFVtVkVGZIhlbXd7gYKBTmCNl4x9lnN+gXz/2wBDARUXFx4aHjshITt8U0ZTfHx8fHx8fHx8fHx8fHx8',
  'fHx8fHx8fHx8fHx8fHx8fHx8fHx8fHx8fHx8fHx8fHx8fHz/wAARCAEAAQADASIAAhEBAxEB/8QAGgABAAIDAQAAAAAAAAAAAAAAAAQFAQIDBv/EADMQAQACAQIEAwYEBgMAAAAAAAAB',
  'AgMEEQUSITEiQVETMmFxsfAUUoGRIzRCU3KSYtHh/8QAGQEBAQEBAQEAAAAAAAAAAAAAAAQDBQEC/8QAIhEBAAIBBQEAAgMAAAAAAAAAAAECAwQREiExQVFhIjJx/9oADAMBAAIRAxEA',
  'PwDzoD6eAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAk6bR5NR192n5pWeDS4sHWld7fmn',
  'rLK2SKt8entfvyFZj0OfJ15eSP8Al0S8fDMce/e1p38ukJwwnLaVtdNjr+3GmkwU32xVnf16/Vt+Hw/2sf8ArDoM+U/ltFKx8c/w+H+1j/1hrfS4LxtOKv6Rt9HYOU/k4V/CFk4bitvN',
  'LWpPl5xCLl4fmpvNYi8de3f9luNIy2hlbT47fNnnpiYmYmNpjvEsL3Np8eeP4ld58pjvCt1Ohvh3tTx0jrPrDeuWLdIsmntTuO4RAGqcAAAAAAAAAAAAAAAAWOk0E7xkzx07xT/s4fpZ',
  '3jNkjp/TE/VYp8mT5C7Bg3/lZiIiIiIjaI7RDIJlwAAAAAAAAACDq9BF/HgiKz517RPyVkxMTMTG0x3iXoULX6Wcse0xx447xHe0KMeT5KPPp4mOVVUApc8AAAAAAAAAAAASdFp/xGXx',
  'e5XrbqjLzSYfYYK1n3p62+bLJbjDfT4+du/IdYiIiIiNojtEMgjdUAAAAAAAAAAAAABU8Q00YrxkpG1LeXpKGv8ANjjNitjntaP2UNqzW01tG0xO0q8V+UbS5mpx8Lbx5LADZMAAAAAA',
  'AAAAk6DH7TVV37V8X3+q5QeF02w3v13tO36R9ynI8s72dTTV44/9AGSgAAAAAAAAAAAAAAVfFMfLmreP646/OPuFojcQpz6W09ZmsxaNmmOdrQxz15Y5UwC1yQAAAAAAAAAF5o6cmlxx',
  'vv03/fq7Oen/AJfF/hH0dHPt7LtUjasADx9AAAAAAAAAAAAAADXJT2mO1N9uaJjdsBMbvOgOi4YAAAAAAAAAC+0/8vi/wj6OjjpLRfS4pj8u37dHZz7ey7VP6wAPH0AAAAAAAAAAAAAA',
  'A1vaKUtee1Y3nYHnwHRcMAAAAAAAAABa8Myc2CaTPWs9vSJ+5TVRw7JyamKzPS8bd/P7+q3R5Y2s6untyxx+gBk3AAAAAAAAAAAAAAEfX5PZ6W/XabeGPv5bpCs4pk3yUxxPSsbz18/v',
  '6tMcb2hlntxxzKAAtcgAAAAAAAAABmJmJiYnaY7TC80+aM+Gt/Pzj0lRJeg1PscnJedqW85ntLLLXlHSjT5OFtp8lbgI3UAAAAAAAAAAAAAAa5L1x47Xt2rG6hyXtkyWvbvad07iWp5p',
  '9jSekdbTE+for1eKu0by5upycrcY+ADZKAAAAAAAAAAAAtOH6rniMN+9Y8M+seic89EzExMTtMdphaaTXRlmMeXpfyt5WlNkx/YdDT54mONk0BOsAAAAAAAAAAEXW6r8PSK09+3b4fE1',
  'etrp/DWOa/p6fNU3vbJebXne095b48e/c+JM+eKxxr61AVOcAAAAAAAAAAAAAAAAmaXX2xRFMkc1I7bd4WeLNjzRvjtFo+igZra1Z3rM1mPOJY3xRbuFOPU2p1PcPQirx8SyV6ZKxf49',
  'pS8evwX72mk77bWhhOO0fFtc+O31JGtMlMm/Jettu+07tmbaJ3Aa3vWkb3tFY9ZnYGwj5Ndgx7+PmmPKsb/+ImXid53jFSKx16z1lpGO0/GVs+OvsrHJkpjrzXtFY+Kv1PEJtvTB0jtN',
  'p7/og5Ml8lua9ptPxat64ojuUWTU2t1XoAbJQAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA',
  'H//Z',
]);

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

  /**
   * Every room these players host or were ever in, with its members, rounds and results (a deleted
   * user's room keeps its row with no host, so it goes first), and their room limits.
   */
  async function wipeRooms(ids: readonly string[]): Promise<void> {
    if (ids.length === 0) return;
    const { data: rows, error } = await admin.from('room_members').select('room_id').in('user_id', [...ids]);
    if (error) throw fail('wipeRooms members', error);
    const { data: hosted, error: hostError } = await admin.from('rooms').select('id').in('host', [...ids]);
    if (hostError) throw fail('wipeRooms hosted', hostError);
    const roomIds = [...new Set([...(rows ?? []).map((r) => r.room_id as string), ...(hosted ?? []).map((r) => r.id as string)])];
    if (roomIds.length > 0) {
      const { error: delError } = await admin.from('rooms').delete().in('id', roomIds);
      if (delError) throw fail('wipeRooms rooms', delError);
    }
    const { error: limError } = await admin.from('room_limits').delete().in('user_id', [...ids]);
    if (limError) throw fail('wipeRooms limits', limError);
  }

  /** Every row and stored object of these players, their users kept: fresh players again. */
  async function wipe(ids: readonly string[]): Promise<void> {
    await wipeRooms(ids);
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
    '/api/avatar': { POST: avatarPost, DELETE: avatarDelete },
    '/api/account/delete': { POST: deletePost },
    '/api/seasons': { GET: seasonsGet },
    '/api/daily': { GET: dailyGet },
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
  // The room routes take the code from the path, as Next passes it (awaited params).
  const ROOM_ROUTES: Record<string, (r: Request, ctx: { params: Promise<{ code: string }> }) => Promise<Response>> = {
    join: roomJoinPost,
    settings: roomSettingsPost,
    start: roomStartPost,
    submit: roomSubmitPost,
  };
  const api: Api = async (path, init) => {
    const roomPath = /^\/api\/rooms\/([^/]+)\/(join|settings|start|submit)$/.exec(path);
    if (path === '/api/rooms' && init.method === 'POST') return roomCreatePost(new Request(new URL(path, 'http://localhost'), init));
    if (roomPath && init.method === 'POST') {
      const code = decodeURIComponent(roomPath[1]);
      return ROOM_ROUTES[roomPath[2]](new Request(new URL(path, 'http://localhost'), init), { params: Promise.resolve({ code }) });
    }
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
    // A run that died part way left its users: they go first, with everything of theirs (their rooms too).
    const left = await testUsers();
    await wipeRooms(left);
    for (const id of left) await store.deleteUser(id);
    deps = {
      store,
      key: await ticketKey(secret),
      daily: null,
      now: () => Date.now(),
      seed: () => crypto.getRandomValues(new Uint32Array(1))[0],
      uuid: () => crypto.randomUUID(),
    };
    players[1] = await createPlayer();
    players[2] = await createPlayer();
  });

  afterAll(async () => {
    await signOut();
    // Rooms first: deleting a user leaves a room they hosted, with no host.
    await wipeRooms([...made]);
    for (const id of await testUsers()) expect(await store.deleteUser(id)).toBe(true);
    expect(await testUsers()).toEqual([]);
    const ids = [...made];
    expect(await rowsOf(ids)).toEqual(Object.fromEntries(PLAYER_TABLES.map(([t]) => [t, 0])));
    for (const id of ids) {
      expect((await store.listLogs(`${id}/`, null, 10)).logs).toEqual([]);
      expect((await store.listBanners(`${id}/`, null, 10)).banners).toEqual([]);
      expect((await store.listAvatars(`${id}/`, null, 10)).avatars).toEqual([]);
    }
  });

  // The daily's cases need its secret, which lives on Vercel: without AIMVER_DAILY_SECRET in .env.local the
  // daily route answers `failed`, so they are skipped by name rather than failing.
  const dailySecret = process.env.AIMVER_DAILY_SECRET;
  const noDaily = 'needs AIMVER_DAILY_SECRET in .env.local (the daily route answers `failed` without it)';
  const dailySkips: Record<string, string> =
    dailySecret !== undefined && dailySecret.length >= DAILY_SECRET_MIN
      ? {}
      : {
          "daily answers today's def, or null before day 1": noDaily,
          'dailyBoard rows are best-per-player, ranked from 1': noDaily,
          'dailyMe gives the own row, or null, and a streak': noDaily,
          'dailyDays gives the signed-in player their own days played with their ranks, and nothing of another': noDaily,
        };

  // The contract's quota case pushes 5000 runs of a day-0 account onto a shared free-tier project: the docs half runs below.
  backendContract('supabase (live)', rig, {
    'quota: a push past the budget lands nothing and answers quota': 'pushes 5000 runs of a day-0 account onto the shared live project; the docs half runs in the live suite',
    ...dailySkips,
  });

  // Realtime itself, which PGlite cannot show: the private channel room:<id> and its policies
  // (room_topic_member), a database nudge, a client broadcast and presence. Needs the rooms migration
  // applied and Realtime's "Allow public access" off (the owner's steps).
  describe('live: rooms realtime', () => {
    const ROOM_GRID = { drill: 'gridshot', durationMs: 30000, twist: null, match: 'one' } as const;
    const buses: SupabaseRoomBus[] = [];
    const clients: SupabaseClient[] = [];
    afterEach(async () => {
      for (const b of buses.splice(0)) b.close();
      for (const c of clients.splice(0)) await c.removeAllChannels();
    });

    /** A bus of player `n` on its own client, and what it heard. */
    function busOf(n: 1 | 2) {
      const client = asPlayer(n);
      clients.push(client);
      const bus = new SupabaseRoomBus(client);
      buses.push(bus);
      const heard = { status: [] as boolean[], nudges: 0, live: [] as unknown[], presence: [] as string[][] };
      const h: RoomBusHandlers = {
        nudge: () => void heard.nudges++,
        live: (p) => void heard.live.push(p),
        react: () => {},
        presence: (uids) => void heard.presence.push(uids),
        status: (up) => void heard.status.push(up),
      };
      return { bus, heard, h };
    }
    /** Waits up to `ms` for `ok()`. */
    async function until(ok: () => boolean, ms = 15_000): Promise<boolean> {
      for (const end = Date.now() + ms; Date.now() < end; await pause(200)) if (ok()) return true;
      return ok();
    }

    it('a non-member\'s private join is refused; a member\'s comes up, hears a nudge from room_ready and the other\'s live broadcast; presence shows both', async () => {
      const b = await freshPlayers();
      await withHandle(b, 2);
      await withHandle(b, 1);
      const made = await b.roomCreate(ROOM_GRID);
      if (!made.ok) throw new Error(`roomCreate: ${made.error}`);
      const { code } = made.data;
      const read = await b.roomState(code);
      if (!read.ok || read.data.kind !== 'in') throw new Error('roomState: not in');
      const roomId = read.data.state.id;

      // Player 2 is no member yet: the policy refuses the join, and it never comes up.
      const stranger = busOf(2);
      stranger.bus.subscribe(roomId, players[2].id, stranger.h);
      expect(await until(() => stranger.heard.status.length > 0)).toBe(true);
      await pause(5_000);
      expect(stranger.heard.status).toEqual([false]);

      const one = busOf(1);
      one.bus.subscribe(roomId, players[1].id, one.h);
      expect(await until(() => one.heard.status.includes(true))).toBe(true);

      await signInAs(2);
      const joined = await b.roomJoin(code);
      expect(joined).toEqual({ ok: true, data: { id: roomId } });
      const two = busOf(2);
      two.bus.subscribe(roomId, players[2].id, two.h);
      expect(await until(() => two.heard.status.includes(true))).toBe(true);

      // A database nudge (room_ready's) reaches player 1.
      const before = one.heard.nudges;
      expect(await b.roomAct(code, { kind: 'ready', on: true })).toEqual({ ok: true, data: null });
      expect(await until(() => one.heard.nudges > before)).toBe(true);

      // A client broadcast reaches the other member, never its sender.
      two.bus.send('live', { uid: players[2].id, round: 1, score: 7 });
      expect(await until(() => one.heard.live.length > 0)).toBe(true);
      expect(one.heard.live[0]).toEqual({ uid: players[2].id, round: 1, score: 7 });
      await pause(1_000);
      expect(two.heard.live).toEqual([]);

      // Presence sync lists both, each with its own uid first.
      const both = (uids: string[] | undefined) => uids !== undefined && uids.includes(players[1].id) && uids.includes(players[2].id);
      expect(await until(() => both(one.heard.presence.at(-1)) && both(two.heard.presence.at(-1)))).toBe(true);
      expect(one.heard.presence.at(-1)![0]).toBe(players[1].id);
      expect(two.heard.presence.at(-1)![0]).toBe(players[2].id);
    });
  });

  describe('live: quota', () => {
    it('docs: a push past a day-0 account\'s 2 MiB budget lands nothing and answers quota', async () => {
      const b = await freshPlayers();
      await withHandle(b, 1);
      const at = '2026-01-01T00:00:00.000Z';
      const big = (i: number): Doc => ({ kind: 'preset', id: `big${i}`, data: { s: 'a'.repeat(DOC_BYTES_MAX - 9) }, changedAt: at, deleted: false });
      for (let i = 0; i < clientAllowance(0).docBytes / DOC_BYTES_MAX; i++) expect(await b.pushDocs([big(i)])).toEqual({ ok: true, data: null });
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
      // The board's top, whatever its size: a run that top does not hold is held on no board.
      const { top } = await store.boardTop(GRID15);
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
      expect(reply).toEqual({ status: 200, body: { status: 'unverified', reason: 'mismatch', rank: null, total: null, logStored: false, newBest: false } });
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

    it(`under real concurrency: with 30 left of the board's hour (${MINTS_BOARD_HOUR_MAX}), 11 mints of 3 at once give exactly 10; one ticket submitted twice at once is judged once`, async () => {
      // Fill the board's hour up to 30 short of the limit (rows hold 1..3 tickets), then race 11 mints of 3.
      const boardMints = async (): Promise<number> => {
        const { data, error } = await admin.from('ticket_mints').select('count').eq('user_id', uid).eq('drill', GRID60.drill).eq('duration_ms', GRID60.durationMs);
        expect(error).toBeNull();
        return (data ?? []).reduce((sum, r) => sum + (r.count as number), 0);
      };
      let fill = MINTS_BOARD_HOUR_MAX - 30 - (await boardMints());
      const rows: { user_id: string; drill: string; duration_ms: number; count: number }[] = [];
      for (; fill > 0; fill -= Math.min(3, fill)) rows.push({ user_id: uid, drill: GRID60.drill, duration_ms: GRID60.durationMs, count: Math.min(3, fill) });
      expect((await admin.from('ticket_mints').insert(rows)).error).toBeNull();
      expect(await boardMints()).toBe(MINTS_BOARD_HOUR_MAX - 30);

      const mints = await Promise.all(Array.from({ length: 11 }, () => handleTickets(deps, token, { drill: GRID60.drill, durationMs: GRID60.durationMs, count: 3 })));
      expect(mints.map((m) => m.status).sort()).toEqual([...Array(10).fill(200), 429]);
      expect(await boardMints()).toBe(MINTS_BOARD_HOUR_MAX);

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
      for (const table of ['runs', 'docs', 'profiles', 'submissions', 'ticket_mints', 'ticket_reuses', 'capacity', 'reserved_handles', 'banned_identities']) {
        const { error } = await c.from(table).select('*').limit(1);
        expect({ table, code: error?.code }).toEqual({ table, code: '42501' });
      }
    });

    it('a signed-in client reads, adds and removes no kept identity', async () => {
      const c = asPlayer(1);
      const hash = `\\x${'00'.repeat(32)}`;
      expect((await c.from('banned_identities').select('*').limit(1)).error?.code).toBe('42501');
      expect((await c.from('banned_identities').insert({ hash })).error?.code).toBe('42501');
      expect((await c.from('banned_identities').delete().eq('hash', hash)).error?.code).toBe('42501');
    });

    it('a client cannot call submit_guard or any other service-role function', async () => {
      const id = crypto.randomUUID();
      const calls: [string, Record<string, unknown>][] = [
        ['submit_guard', { p_user: u1, p_ticket: id, p_run: id }],
        ['submit_finish', { p_ticket: id, p_outcome: {}, p_detail: null }],
        ['server_write_run', { p_user: u1, p_run: {} }],
        ['mint_guard', { p_user: u1, p_drill: 'gridshot', p_duration_ms: 15000, p_count: 1 }],
        ['banner_claim', { p_user: u1, p_upload: true }],
        ['avatar_claim', { p_user: u1, p_upload: true }],
        ['clear_log_paths', { p_refs: [] }],
        ['stale_logs', { p_week_start: new Date().toISOString(), p_limit: 1 }],
        ['prune_submissions', { p_limit: 1 }],
        ['hidden_avatar_owners', { p_limit: 1 }],
        ['keep_ban', { p_user: u1 }],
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

  // 20261204000018_ban_identities.sql on the real project: keep_ban and the claim's trigger read
  // auth.identities with the owner's rights, and hash its provider and provider_id as the auth server
  // reports them. Every hash a case keeps is deleted again before the case ends.
  describe('live: bans', () => {
    /** The user's sign-in identities as `provider:provider_id` (the auth server's identity `id` is its provider_id). */
    async function identityKeys(id: string): Promise<string[]> {
      const { data, error } = await admin.auth.admin.getUserById(id);
      if (error || !data.user) throw fail('getUserById', error);
      return (data.user.identities ?? []).map((i) => `${i.provider}:${i.id}`);
    }
    /** A key's hash as PostgREST reads and writes the bytea: sha256 of the key in UTF-8, `\x` and hex. */
    const hashOf = (key: string) => `\\x${createHash('sha256').update(key, 'utf8').digest('hex')}`;
    /** Those of `hashes` that banned_identities holds. */
    async function keptOf(hashes: readonly string[]): Promise<string[]> {
      const out: string[] = [];
      for (const hash of hashes) {
        const { data, error } = await admin.from('banned_identities').select('hash').eq('hash', hash);
        if (error) throw fail('read banned_identities', error);
        if ((data ?? []).length > 0) out.push(hash);
      }
      return out;
    }
    async function forget(hashes: readonly string[]): Promise<void> {
      for (const hash of hashes) {
        const { error } = await admin.from('banned_identities').delete().eq('hash', hash);
        if (error) throw fail('forget a kept identity', error);
      }
    }

    it('deleting a banned player through the route keeps the hash of each of their sign-in identities; a player not banned keeps none', async () => {
      const b = await freshPlayers();
      await withHandle(b, 1);
      const id = players[1].id;
      const hashes = (await identityKeys(id)).map(hashOf);
      expect(hashes.length).toBeGreaterThan(0);
      try {
        await store.keepBan(id);
        expect(await keptOf(hashes)).toEqual([]);
        expect((await admin.from('profiles').update({ banned: true }).eq('id', id)).error).toBeNull();
        expect(await b.deleteAccount()).toEqual({ ok: true, data: null });
        expect((await admin.auth.admin.getUserById(id)).data.user).toBeNull();
        expect(await keptOf(hashes)).toEqual(hashes);
      } finally {
        await forget(hashes);
      }
      expect(await keptOf(hashes)).toEqual([]);
    });

    it('a claim by a user whose identity is kept starts banned, and their page shows nothing', async () => {
      const b = await freshPlayers();
      const id = players[2].id;
      const hashes = (await identityKeys(id)).map(hashOf);
      expect(hashes.length).toBeGreaterThan(0);
      try {
        for (const hash of hashes) expect((await admin.from('banned_identities').insert({ hash })).error).toBeNull();
        const handle = await withHandle(b, 2);
        expect((await admin.from('profiles').select('banned').eq('id', id)).data).toEqual([{ banned: true }]);
        expect(await anon().rpc('profile_page', { p_handle: handle })).toMatchObject({ error: null, data: null });
      } finally {
        await forget(hashes);
      }
      expect(await keptOf(hashes)).toEqual([]);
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
      for (const table of ['profiles', 'runs', 'docs', 'submissions', 'ticket_mints', 'ticket_reuses', 'capacity', 'reserved_handles', 'banned_identities']) {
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
      for (const name of ['log_readable', 'private', 'submit_guard', 'mint_guard', 'server_write_run', 'banner_claim', 'keep_ban', 'ticket_mints', 'ticket_reuses', 'submissions', 'banned_identities']) {
        expect({ name, listed: text.toLowerCase().includes(name.toLowerCase()) }).toEqual({ name, listed: false });
      }
    });
  });

  // 20261204000013_avatars.sql and 20261204000015_avatars_own.sql on the real project: the route's
  // upload and removal, the check, the trigger and the grants that keep avatar_url the server's (a
  // provider's picture is stored as none), and the bucket's own limits. Each case makes its own players
  // (never players 1 and 2), and afterEach removes them with their profiles and stored files.
  describe('live: avatars', () => {
    /** The users the running case made, for afterEach. */
    const mine: string[] = [];
    const projectOrigin = new URL(url).origin;
    /** Another Supabase project's origin: a host the database's check takes, that is not this project's. */
    const otherProject = ['abcdefghijklmnopqrst', 'tsrqponmlkjihgfedcba'].map((r) => `https://${r}.supabase.co`).find((o) => o !== projectOrigin)!;
    const DISCORD = 'https://cdn.discordapp.com/avatars/1/abc.png';
    /** The trigger's refusal of a storage avatar_url set by anyone but the server. */
    const GUARD = { code: '42501', message: 'avatar_url' };
    /** A client's update of avatar_url: the column is not theirs to update (000015). */
    const DENIED = /permission denied/;
    const freshHandle = () => `lt_${crypto.randomUUID().replace(/-/g, '').slice(0, 12)}`;

    interface AvatarPlayer {
      id: string;
      /** The publishable key's client, holding the player's session as the browser does. */
      client: SupabaseClient;
      backend: SupabaseBackend;
      token: () => Promise<string>;
    }

    /** A confirmed user of the test pattern, `meta` its user_metadata, not signed in; removed in afterEach. */
    async function throwaway(meta?: Record<string, unknown>): Promise<{ id: string; email: string; password: string }> {
      const email = `${EMAIL_PREFIX}${crypto.randomUUID()}${EMAIL_DOMAIN}`;
      const password = Buffer.from(crypto.getRandomValues(new Uint8Array(24))).toString('base64url');
      const { data, error } = await admin.auth.admin.createUser({ email, password, email_confirm: true, ...(meta ? { user_metadata: meta } : {}) });
      if (error || !data.user) throw fail('createUser', error);
      made.add(data.user.id);
      mine.push(data.user.id);
      return { id: data.user.id, email, password };
    }

    /** throwaway, signed in with its password on a client of its own. */
    async function avatarPlayer(meta?: Record<string, unknown>): Promise<AvatarPlayer> {
      const { id, email, password } = await throwaway(meta);
      const held = new Map<string, string>();
      const client = createClient(url, pub, {
        auth: {
          storage: { getItem: (k) => held.get(k) ?? null, setItem: (k, v) => void held.set(k, v), removeItem: (k) => void held.delete(k) },
          persistSession: true,
          autoRefreshToken: false,
          detectSessionInUrl: false,
        },
      });
      const signIn = await client.auth.signInWithPassword({ email, password });
      if (signIn.error || !signIn.data.session) throw fail('signInWithPassword', signIn.error);
      const token = async () => {
        const { data } = await client.auth.getSession();
        if (!data.session) throw new Error('no session');
        return data.session.access_token;
      };
      return { id, client, backend: new SupabaseBackend(client, api), token };
    }

    /** The player's first profile row by the app's own path, claimHandle, which stores no picture (the browser copies the provider's afterwards). */
    async function withProfile(p: AvatarPlayer): Promise<void> {
      const claimed = await p.backend.claimHandle(freshHandle());
      if (!claimed.ok) throw new Error(`claimHandle: ${claimed.error}`);
    }

    /** The profile's avatar_url as the service role reads it; undefined when there is no row. */
    async function avatarUrlOf(id: string): Promise<string | null | undefined> {
      const { data, error } = await admin.from('profiles').select('avatar_url').eq('id', id).maybeSingle();
      if (error) throw fail('read avatar_url', error);
      return data === null ? undefined : (data.avatar_url as string | null);
    }

    /** POST (with `body`) or DELETE /api/avatar through the route handler itself, as the player of `token`. */
    async function avatarRoute(method: 'POST' | 'DELETE', token: string, body?: Uint8Array<ArrayBuffer>, type?: string): Promise<{ status: number; body: unknown }> {
      const headers: Record<string, string> = { authorization: `Bearer ${token}` };
      if (type) headers['content-type'] = type;
      const res = await (method === 'POST' ? avatarPost : avatarDelete)(new Request('http://localhost/api/avatar', { method, headers, body }));
      return { status: res.status, body: await res.json() };
    }

    /** A client of the publishable key with this access token: the authenticated role, as that player. */
    const asToken = (token: string) => createClient(url, pub, { accessToken: async () => token });

    const avatarsOf = async (id: string) => (await store.listAvatars(`${id}/`, null, 10)).avatars.map((a) => a.path).sort();

    /** A whole file of its type: a WebP's RIFF size covers every byte; a JPEG runs from its SOI to its EOI. */
    function whole(bytes: Uint8Array, ext: AvatarExt): boolean {
      if (ext === 'webp') return new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength).getUint32(4, true) + 8 === bytes.length;
      return bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[bytes.length - 2] === 0xff && bytes[bytes.length - 1] === 0xd9;
    }

    afterEach(async () => {
      const ids = mine.splice(0);
      if (ids.length === 0) return;
      const failed: string[] = [];
      for (const id of ids) {
        try {
          await store.deleteUser(id);
        } catch {
          failed.push(id);
        }
      }
      expect(failed).toEqual([]);
      const users = await testUsers();
      expect(ids.filter((id) => users.includes(id))).toEqual([]);
      expect(await rowsOf(ids)).toEqual(Object.fromEntries(PLAYER_TABLES.map(([t]) => [t, 0])));
      for (const id of ids) expect(await avatarsOf(id)).toEqual([]);
    });

    it('upload: a real WebP and a real JPEG through POST /api/avatar are stored under the player’s id, named by avatar_url with ?v=, served as their type cached 300 s, the very bytes; the player’s own client cannot overwrite or remove the file', async () => {
      for (const [ext, bytes, type] of [['webp', AVATAR_WEBP, 'image/webp'], ['jpg', AVATAR_JPEG, 'image/jpeg']] as const) {
        const p = await avatarPlayer();
        await withProfile(p);
        const token = await p.token();
        const before = Date.now();
        const res = await avatarRoute('POST', token, bytes, type);
        const after = Date.now();
        expect({ ext, status: res.status }).toEqual({ ext, status: 200 });
        const got = (res.body as { url: string }).url;
        const u = new URL(got);
        expect(u.origin).toBe(projectOrigin);
        expect(u.pathname).toBe(`/storage/v1/object/public/avatars/${p.id}/avatar.${ext}`);
        expect(u.search).toMatch(/^\?v=[0-9]{1,15}$/);
        const v = Number(u.searchParams.get('v'));
        expect(v).toBeGreaterThanOrEqual(before);
        expect(v).toBeLessThanOrEqual(after);
        expect(got).toBe(storageAvatarUrl(url, p.id, ext, v));
        expect(await avatarUrlOf(p.id)).toBe(got);
        const path = avatarPath(p.id, ext);
        expect(await avatarsOf(p.id)).toEqual([path]);

        // Served publicly as its own type, cached 300 s (putAvatar's cacheControl), byte for byte.
        const served = await fetch(got);
        expect(served.status).toBe(200);
        expect(served.headers.get('content-type')).toBe(type);
        expect(served.headers.get('cache-control')).toContain('max-age=300');
        const back = new Uint8Array(await served.arrayBuffer());
        expect(back).toEqual(bytes);
        expect(avatarRule(back)).toMatchObject({ ext, type });
        expect(whole(back, ext)).toBe(true);

        // The upload holds the player's slot: a removal at once is too fast and changes nothing.
        expect(await avatarRoute('DELETE', token)).toEqual({ status: 429, body: { error: 'too_fast' } });
        expect(await avatarUrlOf(p.id)).toBe(got);

        // The player's own client writes nothing in the bucket: no new file, no overwrite, no removal.
        const theirs = p.client.storage.from('avatars');
        expect((await theirs.upload(avatarPath(p.id, ext === 'webp' ? 'jpg' : 'webp'), bytes, { contentType: type })).error).not.toBeNull();
        expect((await theirs.upload(path, webpOf(256, 256), { contentType: 'image/webp', upsert: true })).error).not.toBeNull();
        expect((await theirs.remove([path])).data ?? []).toEqual([]);
        expect(await avatarsOf(p.id)).toEqual([path]);
        const kept = await admin.storage.from('avatars').download(path);
        expect(kept.error).toBeNull();
        expect(new Uint8Array(await kept.data!.arrayBuffer())).toEqual(bytes);
      }
    });

    it('removal: the claim stores no provider picture; after an upload and its 30 s slot, DELETE /api/avatar clears avatar_url, puts nothing back from the auth metadata, and the stored file is gone', async () => {
      const p = await avatarPlayer({ avatar_url: DISCORD });
      await withProfile(p);
      // The session holds the provider's picture; the profile does not.
      expect((await p.backend.session())?.avatarUrl).toBe(DISCORD);
      expect(await avatarUrlOf(p.id)).toBeNull();
      const token = await p.token();
      const up = await avatarRoute('POST', token, AVATAR_WEBP, 'image/webp');
      expect(up.status).toBe(200);
      expect(await avatarUrlOf(p.id)).toBe((up.body as { url: string }).url);
      const path = avatarPath(p.id, 'webp');
      expect(await avatarsOf(p.id)).toEqual([path]);

      await pause(AVATAR_GAP_MS + 1000);
      expect(await avatarRoute('DELETE', token)).toEqual({ status: 200, body: { url: null } });
      expect(await avatarUrlOf(p.id)).toBeNull();
      expect(await avatarsOf(p.id)).toEqual([]);
      expect((await admin.storage.from('avatars').download(path)).error).not.toBeNull();
    });

    it('refused: a signed-in client updates no avatar_url of its own, a provider’s picture, none, or a storage URL of its own id, another player’s or another project’s host; a provider’s picture written by the server is stored as none', async () => {
      const a = await avatarPlayer();
      const b = await throwaway();
      await withProfile(a);
      const c = asToken(await a.token());
      const urls = [
        ['a provider’s picture', DISCORD],
        ['none', null],
        ['its own id', storageAvatarUrl(url, a.id, 'webp', Date.now())],
        ['another player’s id', storageAvatarUrl(url, b.id, 'webp', Date.now())],
        ['another project’s host', storageAvatarUrl(otherProject, a.id, 'webp', Date.now())],
      ] as const;
      for (const [what, v] of urls) {
        const { error } = await c.from('profiles').update({ avatar_url: v }).eq('id', a.id);
        expect({ what, code: error?.code }).toEqual({ what, code: '42501' });
        expect(error?.message).toMatch(DENIED);
      }
      expect(await avatarUrlOf(a.id)).toBeNull();
      // The service role's write of a provider's picture: no error, and none stored.
      expect(await store.setAvatarUrl(a.id, DISCORD)).toBe(true);
      expect(await avatarUrlOf(a.id)).toBeNull();
    });

    it('refused: a storage URL the player writes into their own auth metadata is stored neither by a direct insert nor by the claim, and the removal clears their own', async () => {
      for (const [what, origin] of [['this project', url], ['another project', otherProject]] as const) {
        const p = await avatarPlayer();
        const planted = storageAvatarUrl(origin, p.id, 'webp', 1);
        // user_metadata is the player's own to write.
        expect((await p.client.auth.updateUser({ data: { avatar_url: planted } })).error).toBeNull();
        expect((await admin.auth.admin.getUserById(p.id)).data.user?.user_metadata.avatar_url).toBe(planted);
        // A new session carries it, as a provider's sign-in carries its picture.
        const refreshed = await p.client.auth.refreshSession();
        expect(refreshed.error).toBeNull();
        expect(refreshed.data.session?.user.user_metadata.avatar_url).toBe(planted);

        // The first row straight from the client, past the app: the trigger refuses it.
        const h = freshHandle();
        const direct = await asToken(await p.token()).from('profiles').insert({ id: p.id, handle: h, avatar_url: planted });
        expect({ what, code: direct.error?.code, message: direct.error?.message }).toEqual({ what, ...GUARD });
        expect(await avatarUrlOf(p.id)).toBeUndefined();
        // The app's claim stores no picture at all.
        expect(await p.backend.claimHandle(h)).toMatchObject({ ok: true, data: { avatarUrl: null } });
        expect(await avatarUrlOf(p.id)).toBeNull();

        // The removal reads no metadata: over a storage avatar of their own, none.
        expect(await store.setAvatarUrl(p.id, store.avatarPublicUrl(avatarPath(p.id, 'webp'), Date.now()))).toBe(true);
        expect(await avatarRoute('DELETE', await p.token())).toEqual({ status: 200, body: { url: null } });
        expect(await avatarUrlOf(p.id)).toBeNull();
      }
    });

    it('the service role: a storage URL under another row’s id fails the check; under the row’s own id it is set, and the removal clears it', async () => {
      const a = await avatarPlayer();
      const b = await throwaway();
      await withProfile(a);
      const theirs = await admin.from('profiles').update({ avatar_url: storageAvatarUrl(url, b.id, 'webp', Date.now()) }).eq('id', a.id);
      expect(theirs.error?.code).toBe('23514');
      expect(theirs.error?.message).toContain('profiles_avatar_url_check');
      expect(await avatarUrlOf(a.id)).toBeNull();

      const own = storageAvatarUrl(url, a.id, 'jpg', Date.now());
      const set = await admin.from('profiles').update({ avatar_url: own }).eq('id', a.id).select('avatar_url');
      expect(set.error).toBeNull();
      expect(set.data).toEqual([{ avatar_url: own }]);
      expect(await avatarRoute('DELETE', await a.token())).toEqual({ status: 200, body: { url: null } });
      expect(await avatarUrlOf(a.id)).toBeNull();
    });

    // 20261204000016_avatar_cleanup.sql: the cleanup finds a hidden player by their file, not their URL.
    it('cleanup: hiddenAvatars (hidden_avatar_owners) lists a hidden player by their stored file, with no avatar_url naming it; avatarPathsOf names only a shown player’s own storage avatar', async () => {
      const hidden = await avatarPlayer();
      const shown = await avatarPlayer();
      for (const p of [hidden, shown]) {
        await withProfile(p);
        expect(await store.putAvatar(avatarPath(p.id, 'webp'), AVATAR_WEBP, 'image/webp')).toBe(true);
      }
      expect(await store.setAvatarUrl(shown.id, store.avatarPublicUrl(avatarPath(shown.id, 'webp'), Date.now()))).toBe(true);
      // As the hide script does: the flag and no URL, in one update; the file stays until the cleanup.
      expect((await admin.from('profiles').update({ avatar_hidden: true, avatar_url: null }).eq('id', hidden.id)).error).toBeNull();
      const listed = await store.hiddenAvatars(1000);
      expect([listed.includes(hidden.id), listed.includes(shown.id)]).toEqual([true, false]);
      const paths = await store.avatarPathsOf([hidden.id, shown.id]);
      expect(paths.sort((a, b) => (a.userId < b.userId ? -1 : 1))).toEqual(
        [
          { userId: hidden.id, path: null },
          { userId: shown.id, path: avatarPath(shown.id, 'webp') },
        ].sort((a, b) => (a.userId < b.userId ? -1 : 1)),
      );
    });

    it('the avatars bucket refuses another type and past 64 KiB even for service_role; exactly 64 KiB of WebP and a JPEG are taken', async () => {
      const { id } = await throwaway();
      const bucket = admin.storage.from('avatars');
      const webp = avatarPath(id, 'webp');
      const jpg = avatarPath(id, 'jpg');
      const refused: [string, Uint8Array, string][] = [
        ['image/png', pngOf(256, 256), 'image/png'],
        ['text/plain', new TextEncoder().encode('not an image'), 'text/plain'],
        ['image/svg+xml', new TextEncoder().encode('<svg xmlns="http://www.w3.org/2000/svg"/>'), 'image/svg+xml'],
        ['a byte past 64 KiB', webpOf(256, 256, AVATAR_BYTES_MAX + 1), 'image/webp'],
      ];
      for (const [what, bytes, type] of refused) {
        const { error } = await bucket.upload(webp, bytes, { contentType: type, upsert: true });
        expect({ what, refused: error !== null }).toEqual({ what, refused: true });
      }
      expect(await avatarsOf(id)).toEqual([]);

      expect((await bucket.upload(webp, webpOf(256, 256, AVATAR_BYTES_MAX), { contentType: 'image/webp', upsert: true })).error).toBeNull();
      expect((await bucket.upload(jpg, AVATAR_JPEG, { contentType: 'image/jpeg', upsert: true })).error).toBeNull();
      expect(await avatarsOf(id)).toEqual([jpg, webp].sort());
      expect(await store.removeAvatars([webp, jpg])).toEqual([webp, jpg]);
      expect(await avatarsOf(id)).toEqual([]);
    });
  });
}
