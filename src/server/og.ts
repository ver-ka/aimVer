// What a profile's or a run's share card shows, read on the server through the public reads alone
// (the publishable key, no session): the same answers anyone signed out gets, so a banned player has
// no profile and no runs, held and hidden runs never count, and a hidden setup card has no cm/360. No
// secret key.

import { createClient } from '@supabase/supabase-js';
import type { Backend, ProfileInitial } from '../account/backend';
import type { BannerId } from '../account/banners';
import { isBoard, type Board } from '../account/boards';
import { HANDLE_RE } from '../account/handle';
import { UUID } from '../account/summary';
import type { DrillId } from '../sim';

export interface OgData {
  handle: string;
  country: string | null;
  /** The setup card's cm/360; null when the player has none or hides it. */
  cm360: number | null;
  /** The player's verified all-time best on each board they are ranked on, with its rank. */
  bests: { board: Board; score: number; rank: number }[];
  /** The banner the profile shows: profile_page's answer, already held to what is allowed. */
  banner: BannerId | null;
  /**
   * The profile page's first paint (ProfileClient's `initial`): the reads as the browser makes them,
   * from Supabase only (never the fake's fixture, which is not the browser's fake).
   */
  initial?: ProfileInitial;
}

/** A crawler waits a few seconds for an image: the reads are given up well before. */
const READ_TIMEOUT_MS = 4000;

/** The Supabase reads last made, with the URL and key they were made from. */
let live: { url: string; key: string; reads: Backend } | null = null;
/** The fake's public reads over its fixture, made once per process (development and tests only). */
let fake: Promise<Backend> | null = null;

/** The public reads: Supabase with the publishable key, or keyless outside production the fake's fixture; null otherwise. */
async function publicReads(): Promise<Backend | null> {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY;
  if (url && key) {
    if (live === null || live.url !== url || live.key !== key) {
      const { SupabaseBackend } = await import('../account/supabase/backend');
      const { reaching, timed } = await import('../account/supabase/map');
      const db = createClient(url, key, {
        auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
        global: { fetch: reaching(timed((input, init) => fetch(input, init), READ_TIMEOUT_MS)) },
      });
      // Public reads only: the app's own routes are never called from here.
      live = { url, key, reads: new SupabaseBackend(db, () => Promise.reject(new Error('no routes on the server'))) };
    }
    return live.reads;
  }
  // The literal NODE_ENV test, as client.ts, so a production build drops the fake's chunk (pre-flight N14).
  if (process.env.NODE_ENV !== 'production') {
    fake ??= (async () => {
      const { FakeBackend } = await import('../account/fake/backend');
      const { FIXTURE_NOW, fixtureState } = await import('../account/fake/fixtures');
      const stored = new Map<string, string>();
      const store = { getItem: (k: string) => stored.get(k) ?? null, setItem: (k: string, v: string) => void stored.set(k, v) };
      const backend = new FakeBackend(store);
      backend.control.set(fixtureState(FIXTURE_NOW));
      return backend;
    })();
    return fake;
  }
  return null;
}

/**
 * Through `profile_page` and `profile_bests` with the publishable key (no session). With no keys
 * outside production: from fixtureState(FIXTURE_NOW). Null only when there is definitely no player
 * to show: a handle that is not a well-formed lowercase handle, an unknown or banned player, or
 * production without keys. A read that fails throws, so a failure is never taken (or cached) as
 * "not found".
 */
export async function loadOgData(handle: string): Promise<OgData | null> {
  if (!HANDLE_RE.test(handle)) return null;
  const reads = await publicReads();
  if (reads === null) return null;
  const page = await reads.profile(handle);
  if (!page.ok) throw new Error(`profile_page: ${page.error}`);
  if (page.data === null) return null;
  const p = page.data.profile;
  const bests = await reads.bests(p.id);
  if (!bests.ok) throw new Error(`profile_bests: ${bests.error}`);
  const customUrl = p.bannerFile === null ? null : reads.bannerUrl(p.id, p.bannerFile);
  // Supabase's reads are what the browser reads too; the fake's fixture is not the browser's fake.
  const liveReads = reads.kind === 'supabase';
  return {
    handle: p.handle,
    country: p.country,
    cm360: p.setup?.cm360 ?? null,
    bests: bests.data.map((b) => ({ board: b.board, score: b.score, rank: b.rank })),
    banner: p.banner,
    ...(liveReads ? { initial: { page: page.data, bests: bests.data, customUrl } } : {}),
  };
}

export interface RunOgData {
  handle: string;
  /** The player's avatar as public_run gives it (already held to the allowed hosts), or null. */
  avatarUrl: string | null;
  drill: DrillId;
  durationMs: number;
  /** A clusters run's kills. */
  total?: number;
  score: number;
  accuracy: number;
  /** The player's all-time place on the run's board, only while this run is the best that holds it; else null. */
  rank: { rank: number; total: number } | null;
}

/**
 * Through `public_run` and `profile_bests` with the publishable key (no session); with no keys outside
 * production, from fixtureState(FIXTURE_NOW). Null when there is no run to show: ids that are not
 * UUIDs (nothing read), a run that is not counted (missing, hidden, held, a banned player's) or on no
 * board, or production without keys. A read that fails throws, so a failure is never taken (or
 * cached) as "not found".
 */
export async function loadRunOgData(userId: string, runId: string): Promise<RunOgData | null> {
  if (!UUID.test(userId) || !UUID.test(runId)) return null;
  const reads = await publicReads();
  if (reads === null) return null;
  const run = await reads.run(userId, runId);
  if (!run.ok) throw new Error(`public_run: ${run.error}`);
  if (run.data === null || !isBoard(run.data.summary)) return null;
  const { handle, avatarUrl, summary: s } = run.data;
  const bests = await reads.bests(userId);
  if (!bests.ok) throw new Error(`profile_bests: ${bests.error}`);
  // The board's place is the best run's: any other run of the board holds none.
  const row = bests.data.find((b) => b.runId === runId && b.board.drill === s.drill && b.board.durationMs === s.durationMs);
  return {
    handle,
    avatarUrl,
    drill: s.drill,
    durationMs: s.durationMs,
    ...(s.total === undefined ? {} : { total: s.total }),
    score: s.score,
    accuracy: s.accuracy,
    rank: row === undefined ? null : { rank: row.rank, total: row.total },
  };
}

/** An avatar's longest wait: the card draws the initial instead. */
const AVATAR_TIMEOUT_MS = 2000;
/** An avatar's largest size, 256 KiB. */
const AVATAR_MAX_BYTES = 262_144;
/** The pictures a card draws, each by its first bytes (WebP: `RIFF`, a size, then `WEBP`). */
const AVATAR_TYPES: Record<string, (b: Uint8Array) => boolean> = {
  'image/png': (b) => [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a].every((x, i) => b[i] === x),
  'image/jpeg': (b) => b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff,
  'image/webp': (b) => String.fromCharCode(...b.subarray(0, 4)) === 'RIFF' && String.fromCharCode(...b.subarray(8, 12)) === 'WEBP',
};
/** The fake's stored avatar, as its reads give it. */
const DATA_AVATAR = /^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/]+={0,2}$/;

/** The body read up to `max` bytes; null past that. */
async function bodyUpTo(res: Response, max: number): Promise<Uint8Array | null> {
  const declared = Number(res.headers.get('content-length'));
  if (Number.isFinite(declared) && declared > max) return null;
  if (res.body === null) return new Uint8Array(0);
  const parts: Uint8Array[] = [];
  let size = 0;
  const reader = res.body.getReader();
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > max) {
      void reader.cancel().catch(() => {});
      return null;
    }
    parts.push(value);
  }
  const all = new Uint8Array(size);
  let at = 0;
  for (const p of parts) {
    all.set(p, at);
    at += p.byteLength;
  }
  return all;
}

async function fetchAvatar(url: string, signal: AbortSignal): Promise<string | null> {
  // No redirects: an allowed host's answer only, never wherever it points.
  const res = await fetch(url, { signal, redirect: 'error', headers: { accept: 'image/png, image/jpeg, image/webp' } });
  if (!res.ok) return null;
  const type = (res.headers.get('content-type') ?? '').split(';')[0].trim().toLowerCase();
  const isType = Object.hasOwn(AVATAR_TYPES, type) ? AVATAR_TYPES[type] : null;
  if (isType === null) return null;
  const bytes = await bodyUpTo(res, AVATAR_MAX_BYTES);
  if (bytes === null || !isType(bytes)) return null;
  return `data:${type};base64,${Buffer.from(bytes).toString('base64')}`;
}

/**
 * The avatar as a data URI a card can draw: an https URL fetched (within AVATAR_TIMEOUT_MS, a PNG,
 * JPEG or WebP whose bytes are what the answer names, at most AVATAR_MAX_BYTES), or the fake's
 * `data:image/(png|jpeg|webp);base64,…` URL as it is. Anything else, and any failure, is null: the card
 * then draws the handle's initial. Never rejects.
 */
export async function avatarSrc(url: string | null): Promise<string | null> {
  if (url === null) return null;
  if (url.startsWith('data:')) return DATA_AVATAR.test(url) ? url : null;
  let u: URL;
  try {
    u = new URL(url);
  } catch {
    return null;
  }
  if (u.protocol !== 'https:') return null;
  const ctl = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  // Given up at the limit even if the fetch ignores its signal.
  const late = new Promise<null>((resolve) => {
    timer = setTimeout(() => {
      ctl.abort();
      resolve(null);
    }, AVATAR_TIMEOUT_MS);
  });
  try {
    return await Promise.race([fetchAvatar(u.href, ctl.signal).catch(() => null), late]);
  } finally {
    clearTimeout(timer);
  }
}

/**
 * `load` behind an in-process map of answers by key: each kept `ttlMs`, at most `max` at once (the
 * oldest dropped first). Only answers are kept; a load that throws is asked again next time.
 */
export function memoized<T>(load: (key: string) => Promise<T>, { ttlMs, max, now = Date.now }: { ttlMs: number; max: number; now?: () => number }): (key: string) => Promise<T> {
  const kept = new Map<string, { at: number; value: T }>();
  return async (key) => {
    const hit = kept.get(key);
    if (hit !== undefined && now() - hit.at < ttlMs) return hit.value;
    const value = await load(key);
    kept.delete(key);
    while (kept.size >= max) kept.delete(kept.keys().next().value!);
    kept.set(key, { at: now(), value });
    return value;
  };
}

/** loadOgData for the page's metadata: a minute's answers per handle, at most 500 handles. */
export const cachedOgData = memoized(loadOgData, { ttlMs: 60_000, max: 500 });
