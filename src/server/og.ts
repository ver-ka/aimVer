// What a profile's or a run's share card shows, read on the server through the public reads alone
// (the publishable key, no session): the same answers anyone signed out gets, so a banned player has
// no profile and no runs, held and hidden runs never count, and a hidden setup card has no cm/360. No
// secret key.

import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { AVATAR_BYTES_MAX, AVATAR_SIDE, isStorageAvatar } from '../account/avatarUpload';
import { reaching, timed } from '../account/supabase/map';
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

/** The publishable-key client last made, with the URL and key it was made from. */
let client: { url: string; key: string; db: SupabaseClient } | null = null;
/** The Supabase reads last made over it. */
let live: { url: string; key: string; reads: Backend } | null = null;
/** The fake's public reads over its fixture, made once per process (development and tests only). */
let fake: Promise<Backend> | null = null;

/**
 * The client of the public reads: the publishable key, no session, every request timed out at
 * READ_TIMEOUT_MS. Made once for a URL and key; null without them.
 */
export function publicDb(): SupabaseClient | null {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY;
  if (!url || !key) return null;
  if (client === null || client.url !== url || client.key !== key) {
    const db = createClient(url, key, {
      auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
      global: { fetch: reaching(timed((input, init) => fetch(input, init), READ_TIMEOUT_MS)) },
    });
    client = { url, key, db };
  }
  return client.db;
}

/**
 * The origin this project's storage avatars are written under (NEXT_PUBLIC_SUPABASE_URL's) while the
 * public reads are Supabase's (the publishable key and its URL set, as publicDb); null otherwise: the
 * fake's reads give its avatars as `data:` URLs.
 */
export function ogStorageOrigin(): string | null {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  if (!url || !process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY) return null;
  try {
    return new URL(url).origin;
  } catch {
    return null;
  }
}

/** The public reads: Supabase with the publishable key, or keyless outside production the fake's fixture; null otherwise. */
async function publicReads(): Promise<Backend | null> {
  const db = publicDb();
  if (db !== null) {
    const url = process.env.NEXT_PUBLIC_SUPABASE_URL!;
    const key = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY!;
    if (live === null || live.url !== url || live.key !== key) {
      const { SupabaseBackend } = await import('../account/supabase/backend');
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
  /** The player's avatar as public_run gives it (their own storage avatar; the fake's reads give a `data:` URL), or null. */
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
/** An avatar's largest size: what the bucket stores at most (the upload rule's 64 KiB). */
const AVATAR_MAX_BYTES = AVATAR_BYTES_MAX;
/**
 * An avatar's largest side, as its header declares it: what the upload rule stores (256 px). The byte
 * cap bounds the file, not the picture: a small file can declare 30000 x 30000 px, which takes the card
 * seconds of CPU to draw.
 */
const AVATAR_MAX_PX = AVATAR_SIDE;
/**
 * A JPEG's most scans. libjpeg's progressive scripts use 10 (colour) or 6 (grey), and this leaves room
 * for tuned encoders. A decoder walks every block a scan covers, however few bytes the scan holds, so a
 * file of thousands of tiny scans (about 5,000 fit in 64 KiB) costs the card thousands of passes over
 * the picture.
 */
export const JPEG_SCANS_MAX = 32;
/** The fake's stored avatar, as its reads give it: the type and the base64 bytes. */
const DATA_AVATAR = /^data:(image\/(?:png|jpeg|webp));base64,([A-Za-z0-9+/]+={0,2})$/;

interface PictureSize {
  width: number;
  height: number;
}

const ascii = (b: Uint8Array, at: number, n: number) => String.fromCharCode(...b.subarray(at, at + n));
const be16 = (b: Uint8Array, at: number) => (b[at] << 8) | b[at + 1];
const le16 = (b: Uint8Array, at: number) => b[at] | (b[at + 1] << 8);
const le24 = (b: Uint8Array, at: number) => b[at] | (b[at + 1] << 8) | (b[at + 2] << 16);
const be32 = (b: Uint8Array, at: number) => ((b[at] << 24) | (b[at + 1] << 16) | (b[at + 2] << 8) | b[at + 3]) >>> 0;

/** PNG: the signature, then the IHDR chunk's width and height. */
function pngSize(b: Uint8Array): PictureSize | null {
  const signed = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a].every((x, i) => b[i] === x);
  return b.length >= 24 && signed && ascii(b, 12, 4) === 'IHDR' ? { width: be32(b, 16), height: be32(b, 20) } : null;
}

/**
 * JPEG: the markers walked from SOI through one frame header, baseline (SOF0) or progressive (SOF2),
 * and on to EOI, counting the scans: its size and the segments kept (below), or null past
 * JPEG_SCANS_MAX scans or with no EOI. Each scan's entropy-coded data is skipped up to the next marker:
 * a stuffed `FF 00`, a restart marker (RST0-7) and fill bytes are its data, not markers. Between
 * segments the walk is strict, because the card's decoders are not: they skip a stray byte, `FF 00` and
 * fill bytes there and read whatever follows, so a walk that took `FF 00 <length>` for a segment would
 * miss every scan behind it. Only fill bytes before a marker, a table (DQT, DHT), DRI, an APPn or COM
 * segment, the frame header, a scan after it, and EOI may stand there. Anything else (a stray byte,
 * `FF 00`, a restart marker or TEM outside a scan, DNL, DAC, JPGn, any other frame type, a second frame
 * header, another SOI, a scan or an end before the frame header) reads as no size.
 *
 * Kept: SOI, the tables and DRI, the frame header, each scan with its data, and EOI, each segment's
 * bytes as read. That is all the card hands its renderer (jpegDrawn): APPn and COM segments, and fill
 * bytes between segments, are dropped, so no byte the walk skipped by a length reaches a decoder. The
 * card draws through sharp (librsvg, zune-jpeg) when sharp loads, else resvg-wasm (jpeg-decoder), and
 * either may read such bytes as markers: zune reads an APP0 of length 6 one byte past its end, then the
 * markers inside the next segment. The segments keep their order, but for a frame header that would
 * come first, straight after SOI, where satori's own size probe never reads one: it follows the tables
 * before the first scan instead (the syntax allows tables before it).
 */
function jpegWalk(b: Uint8Array): { size: PictureSize; kept: Uint8Array[] } | null {
  if (b[0] !== 0xff || b[1] !== 0xd8) return null;
  let size: PictureSize | null = null;
  // A frame header that would come first, held back until the first scan (or EOI).
  let held: Uint8Array | null = null;
  const kept = [b.subarray(0, 2)];
  let scans = 0;
  let i = 2;
  while (i + 1 < b.length) {
    if (b[i] !== 0xff) return null;
    const m = b[i + 1];
    const frame = m === 0xc0 || m === 0xc2;
    const scan = m === 0xda;
    const dropped = m === 0xfe || (m >= 0xe0 && m <= 0xef);
    // A fill byte before a marker: the decoders skip it too.
    if (m === 0xff) i += 1;
    // The end, once a frame header was read.
    else if (m === 0xd9) {
      if (size === null) return null;
      if (held !== null) kept.push(held);
      kept.push(b.subarray(i, i + 2));
      return { size, kept };
    }
    // Besides those, only the tables (DHT, DQT) and DRI.
    else if (!frame && !scan && !dropped && m !== 0xc4 && m !== 0xdb && m !== 0xdd) return null;
    else {
      if (i + 3 >= b.length || be16(b, i + 2) < 2) return null;
      const at = i;
      if (frame) {
        // The one frame header: its length, the sample precision, then the height and the width.
        if (size !== null || i + 8 >= b.length) return null;
        size = { width: be16(b, i + 7), height: be16(b, i + 5) };
      }
      if (scan) {
        scans += 1;
        if (size === null || scans > JPEG_SCANS_MAX) return null;
      }
      i += 2 + be16(b, i + 2);
      // A scan's header is followed by its entropy-coded data, up to the next marker.
      if (scan) while (i + 1 < b.length && !segmentMarker(b, i)) i += 1;
      if (frame && kept.length === 1) held = b.subarray(at, i);
      else if (!dropped) {
        if (scan && held !== null) {
          kept.push(held);
          held = null;
        }
        kept.push(b.subarray(at, i));
      }
    }
  }
  return null;
}

/** A JPEG's size as its walk reads it (jpegWalk), or null. */
export function jpegSize(b: Uint8Array): PictureSize | null {
  return jpegWalk(b)?.size ?? null;
}

/** The JPEG a card hands its renderer: the segments its walk kept (jpegWalk), or null. */
function jpegDrawn(b: Uint8Array): Uint8Array | null {
  const walk = jpegWalk(b);
  return walk === null ? null : Buffer.concat(walk.kept);
}

/** Whether `b` at `at` is a marker that ends entropy-coded data: FF, then anything but 00 (stuffing), FF (fill) or RST0-7. */
function segmentMarker(b: Uint8Array, at: number): boolean {
  const m = b[at + 1];
  return b[at] === 0xff && m !== 0x00 && m !== 0xff && (m < 0xd0 || m > 0xd7);
}

/** WebP: `RIFF`, a size, `WEBP`, then the first chunk's canvas: lossy (VP8), lossless (VP8L) or extended (VP8X). */
function webpSize(b: Uint8Array): PictureSize | null {
  if (b.length < 16 || ascii(b, 0, 4) !== 'RIFF' || ascii(b, 8, 4) !== 'WEBP') return null;
  const chunk = ascii(b, 12, 4);
  // A key frame's start code, then 14-bit width and height.
  if (chunk === 'VP8 ' && b.length >= 30 && b[23] === 0x9d && b[24] === 0x01 && b[25] === 0x2a) return { width: le16(b, 26) & 0x3fff, height: le16(b, 28) & 0x3fff };
  // The signature byte, then width - 1 and height - 1 in 14 bits each.
  if (chunk === 'VP8L' && b.length >= 25 && b[20] === 0x2f) {
    const bits = (b[21] | (b[22] << 8) | (b[23] << 16) | (b[24] << 24)) >>> 0;
    return { width: (bits & 0x3fff) + 1, height: ((bits >>> 14) & 0x3fff) + 1 };
  }
  // Flags and reserved bytes, then the canvas's width - 1 and height - 1 in 24 bits each.
  if (chunk === 'VP8X' && b.length >= 30) return { width: le24(b, 24) + 1, height: le24(b, 27) + 1 };
  return null;
}

/** The pictures a card draws, each read from its own header: its size, or null when the bytes are not that picture. */
const AVATAR_TYPES: Record<string, (b: Uint8Array) => PictureSize | null> = { 'image/png': pngSize, 'image/jpeg': jpegSize, 'image/webp': webpSize };

/**
 * The bytes a card hands its renderer for a `type` picture, or null when it may not draw them: one of
 * AVATAR_TYPES whose header reads, 1 to AVATAR_MAX_PX a side. A JPEG is rebuilt from its walk
 * (jpegDrawn), and the rebuilt bytes are the ones read; a PNG or WebP goes as it is.
 */
function drawable(type: string, bytes: Uint8Array): Uint8Array | null {
  const picture = type === 'image/jpeg' ? jpegDrawn(bytes) : bytes;
  const size = picture !== null && Object.hasOwn(AVATAR_TYPES, type) ? AVATAR_TYPES[type](picture) : null;
  return size !== null && [size.width, size.height].every((n) => n >= 1 && n <= AVATAR_MAX_PX) ? picture : null;
}

const dataUri = (type: string, bytes: Uint8Array) => `data:${type};base64,${Buffer.from(bytes).toString('base64')}`;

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
  // No redirects: the project's storage answer only, never wherever it points.
  const res = await fetch(url, { signal, redirect: 'error', headers: { accept: 'image/png, image/jpeg, image/webp' } });
  if (!res.ok) return null;
  const type = (res.headers.get('content-type') ?? '').split(';')[0].trim().toLowerCase();
  if (!Object.hasOwn(AVATAR_TYPES, type)) return null;
  const bytes = await bodyUpTo(res, AVATAR_MAX_BYTES);
  const picture = bytes === null ? null : drawable(type, bytes);
  return picture === null ? null : dataUri(type, picture);
}

/**
 * The avatar as a data URI a card can draw: this project's own storage avatar fetched, only when the
 * raw URL is exactly one under `storageOrigin` (isStorageAvatar; ogStorageOrigin) and https (within
 * AVATAR_TIMEOUT_MS, at most AVATAR_MAX_BYTES), or the bytes of the fake's
 * `data:image/(png|jpeg|webp);base64,…` URL. No other URL is ever fetched: never one a player chose.
 * Either way the bytes must be the PNG, JPEG or WebP their type names, with a header that declares at
 * most AVATAR_MAX_PX a side (and a JPEG at most JPEG_SCANS_MAX scans, ended), and they are handed over
 * as drawable gives them: a JPEG rebuilt from its walk. Anything else, and any failure, is null: the
 * card then draws the handle's initial. Never rejects.
 */
export async function avatarSrc(url: string | null, storageOrigin: string | null): Promise<string | null> {
  if (url === null) return null;
  if (url.startsWith('data:')) {
    const m = DATA_AVATAR.exec(url);
    const picture = m === null ? null : drawable(m[1], Buffer.from(m[2], 'base64'));
    return m === null || picture === null ? null : dataUri(m[1], picture);
  }
  if (!isStorageAvatar(url, storageOrigin) || !url.startsWith('https://')) return null;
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
    return await Promise.race([fetchAvatar(url, ctl.signal).catch(() => null), late]);
  } finally {
    clearTimeout(timer);
    // An early return leaves the body unread; aborting after completion is harmless.
    ctl.abort();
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
