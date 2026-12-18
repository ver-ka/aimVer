import { ImageResponse } from 'next/og';
import { createElement } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { BOARDS, type Board } from '../account/boards';
import { FIXTURE_NOW, fixtureState } from '../account/fake/fixtures';
import { counted, ranked } from '../account/fake/state';
import { JPEG_SCANS_MAX, avatarSrc, jpegSize, loadOgData, loadRunOgData, memoized, ogStorageOrigin } from './og';

// Keyless, outside production: the share card reads the fake's fixture (pre-flight N14).

const state = fixtureState(FIXTURE_NOW);
const handleOf = (id: string) => state.profiles.find((p) => p.id === id)!.handle;

describe('loadOgData without keys', () => {
  beforeEach(() => {
    vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL', '');
    vi.stubEnv('NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY', '');
  });
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it("demo: handle, flag, setup cm/360 and every board's verified best with its rank", async () => {
    const d = await loadOgData('demo');
    const demo = state.profiles.find((p) => p.handle === 'demo')!;
    expect(d).not.toBeNull();
    expect(d!.handle).toBe('demo');
    expect(d!.country).toBe('us');
    expect(d!.cm360).toBe(demo.setup!.cm360);
    expect(d!.bests).toHaveLength(BOARDS.length);
    const grid30 = d!.bests.find((b) => b.board.drill === 'gridshot' && b.board.durationMs === 30_000)!;
    expect(grid30.rank).toBeLessThanOrEqual(3);
  });

  it("a supporter's name colour while active; a lapsed supporter's or a non-supporter's stored pick is none", async () => {
    const colour = (p: (typeof state.profiles)[number]) => loadOgData(p.handle).then((d) => d!.nameColour);
    const active = state.profiles.find((p) => p.nameColour === 'teal')!;
    expect(await colour(active)).toBe('teal');
    for (const id of ['rose', 'gold'] as const) expect(await colour(state.profiles.find((p) => p.nameColour === id)!)).toBeNull();
    expect((await loadOgData('demo'))!.nameColour).toBeNull();
  });

  it('a hidden setup card gives no cm/360', async () => {
    const d = await loadOgData('quiet');
    expect(d).not.toBeNull();
    expect(d!.cm360).toBeNull();
  });

  it('held and hidden runs never count; a banned player, an unknown or malformed handle is null', async () => {
    const held = state.runs.find((r) => r.held)!;
    const hidden = state.runs.find((r) => r.hidden)!;
    for (const run of [held, hidden]) {
      const d = await loadOgData(handleOf(run.userId));
      const best = d!.bests.find((b) => b.board.drill === run.summary.drill && b.board.durationMs === run.summary.durationMs)!;
      // Either run would be #1 with a score above every other.
      expect(best.score).toBeLessThan(run.summary.score);
    }
    const banned = state.profiles.find((p) => p.banned)!.handle;
    for (const h of [banned, 'nobody', 'DEMO', 'ab', '../demo', '']) expect(await loadOgData(h)).toBeNull();
  });

  it('in production without keys there is no data', async () => {
    vi.stubEnv('NODE_ENV', 'production');
    expect(await loadOgData('demo')).toBeNull();
  });
});

describe('loadOgData with the publishable key', () => {
  const URL_ = 'https://og.supabase.co';
  const KEY = 'sb_publishable_og';
  const ID = '11111111-1111-4111-8111-111111111111';
  const PAGE = {
    id: ID,
    handle: 'me_1',
    avatar_url: null,
    bio: '',
    country: 'se',
    socials: {},
    setup: { mouse: 'op1 8k', dpi: 800, cm360: 34, gameId: null },
    finder: null,
    // The database still sends these until it drops them: the app ignores them.
    banner: 'custom',
    banner_file: { ext: 'png', v: 1 },
    created_at: '2026-01-01T00:00:00+00:00',
    runs: 3,
    played_ms: 90000,
    drills: 1,
  };
  const BEST = { drill: 'gridshot', duration_ms: 30000, rank: 12, total: 400, run_id: ID, score: 9100, accuracy: 0.9, cm360: 34, at: '2026-01-02T00:00:00+00:00', has_log: false };

  /** Stubs the network: each request recorded and answered by `answer`. */
  function network(answer: (path: string) => { status: number; body: unknown }) {
    const sent: { path: string; body: unknown; headers: Headers }[] = [];
    vi.stubGlobal('fetch', async (input: RequestInfo | URL, init?: RequestInit) => {
      const req = new Request(input, init);
      const path = new URL(req.url).pathname;
      sent.push({ path, body: JSON.parse((await req.text()) || 'null'), headers: req.headers });
      const a = answer(path);
      return new Response(JSON.stringify(a.body), { status: a.status, headers: { 'content-type': 'application/json' } });
    });
    return sent;
  }

  beforeEach(() => {
    vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL', URL_);
    vi.stubEnv('NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY', KEY);
  });
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
  });

  it('reads profile_page then profile_bests, as anyone signed out', async () => {
    const sent = network((path) => ({ status: 200, body: path.endsWith('/profile_page') ? PAGE : [BEST] }));
    const got = await loadOgData('me_1');
    expect(got).toMatchObject({
      handle: 'me_1',
      country: 'se',
      cm360: 34,
      bests: [{ board: { drill: 'gridshot', durationMs: 30000 }, score: 9100, rank: 12 }],
    });
    // The share card carries no banner. The profile's first paint takes profile_page's `banner` only as
    // this player's banner path (so an old value, `custom`, is none), and never the old banner_file.
    expect(got).not.toHaveProperty('banner');
    expect(got?.initial).not.toHaveProperty('customUrl');
    expect(got?.initial?.page.profile.banner).toBeNull();
    expect(got?.initial?.page.profile).not.toHaveProperty('bannerFile');
    // The profile page's first paint: the same reads, as the browser maps them.
    expect(got?.initial?.page.profile).toMatchObject({ id: ID, handle: 'me_1', country: 'se' });
    expect(got?.initial?.bests).toEqual([expect.objectContaining({ board: { drill: 'gridshot', durationMs: 30000 }, score: 9100, rank: 12 })]);
    expect(sent.map((s) => [s.path, s.body])).toEqual([
      ['/rest/v1/rpc/profile_page', { p_handle: 'me_1' }],
      ['/rest/v1/rpc/profile_bests', { p_user: ID }],
    ]);
    for (const s of sent) expect(s.headers.get('apikey')).toBe(KEY);
  });

  it("the name colour as profile_page gives it: only with supporter, only one of the list", async () => {
    for (const [page, want] of [
      [{ ...PAGE, supporter: true, name_colour: 'teal' }, 'teal'],
      [{ ...PAGE, supporter: false, name_colour: 'teal' }, null],
      [{ ...PAGE, supporter: true, name_colour: 'red' }, null],
      [PAGE, null],
    ] as const) {
      network((path) => ({ status: 200, body: path.endsWith('/profile_page') ? page : [BEST] }));
      expect((await loadOgData('me_1'))?.nameColour).toBe(want);
    }
  });

  it('an unknown player is null; a failed read throws, never taken as unknown', async () => {
    network(() => ({ status: 200, body: null }));
    expect(await loadOgData('me_1')).toBeNull();
    network((path) => (path.endsWith('/profile_page') ? { status: 200, body: PAGE } : { status: 500, body: { message: 'down' } }));
    await expect(loadOgData('me_1')).rejects.toThrow('profile_bests');
    network(() => ({ status: 503, body: { message: 'down' } }));
    await expect(loadOgData('me_1')).rejects.toThrow('profile_page');
    vi.stubGlobal('fetch', () => Promise.reject(new TypeError('fetch failed')));
    await expect(loadOgData('me_1')).rejects.toThrow();
  });
});

describe('loadRunOgData without keys', () => {
  const grid30: Board = { drill: 'gridshot', durationMs: 30000 };
  const demo = state.profiles.find((p) => p.handle === 'demo')!;
  const board = ranked(counted(state), grid30, null);
  const best = board.find((r) => r.userId === demo.id)!;

  beforeEach(() => {
    vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL', '');
    vi.stubEnv('NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY', '');
  });
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it("demo's best gridshot 30 s run: its numbers, with the rank and total of demo's bests row", async () => {
    const run = state.runs.find((r) => r.summary.id === best.runId)!;
    expect(await loadRunOgData(demo.id, best.runId)).toEqual({
      handle: 'demo',
      avatarUrl: null,
      drill: 'gridshot',
      durationMs: 30000,
      score: run.summary.score,
      accuracy: run.summary.accuracy,
      rank: { rank: best.rank, total: board.length },
    });
  });

  it("another counted run of demo's on that board holds no rank", async () => {
    const other = counted(state).find((r) => r.userId === demo.id && r.summary.drill === 'gridshot' && r.summary.durationMs === 30000 && r.summary.id !== best.runId)!;
    expect(other).toBeDefined();
    expect(await loadRunOgData(demo.id, other.summary.id)).toMatchObject({ handle: 'demo', score: other.summary.score, rank: null });
  });

  it("held and hidden runs, a banned player's run, and malformed ids are null", async () => {
    const held = state.runs.find((r) => r.held)!;
    const hidden = state.runs.find((r) => r.hidden)!;
    const bannedId = state.profiles.find((p) => p.banned)!.id;
    const banned = state.runs.find((r) => r.userId === bannedId)!;
    for (const r of [held, hidden, banned]) expect(await loadRunOgData(r.userId, r.summary.id)).toBeNull();
    for (const [u, id] of [
      ['demo', best.runId],
      [demo.id, 'x'],
      [demo.id, best.runId.toUpperCase()],
      ['', ''],
    ]) {
      expect(await loadRunOgData(u, id)).toBeNull();
    }
  });
});

describe('loadRunOgData with the publishable key', () => {
  const URL_ = 'https://og.supabase.co';
  const KEY = 'sb_publishable_og';
  const USER = '11111111-1111-4111-8111-111111111111';
  const RUN = '22222222-2222-4222-8222-222222222222';
  const SUMMARY = {
    id: RUN,
    at: '2026-01-02T00:00:00+00:00',
    drill: 'gridshot',
    durationMs: 30000,
    seed: 1,
    score: 9100,
    hits: 90,
    shots: 100,
    accuracy: 0.9,
    mouseId: 'mouse-1',
    mouseName: 'mouse',
    dpi: 800,
    cm360: 34,
    gameId: null,
    raw: true,
    rules: 5,
  };
  /** The player's avatar in this project's storage: the only kind a public read shows. */
  const AVATAR = `${URL_}/storage/v1/object/public/avatars/${USER}/avatar.webp?v=1`;
  const RUN_ROW = { handle: 'me_1', avatar_url: AVATAR, country: 'se', data: SUMMARY, log_path: null };
  const BEST = { drill: 'gridshot', duration_ms: 30000, rank: 12, total: 400, run_id: RUN, score: 9100, accuracy: 0.9, cm360: 34, at: '2026-01-02T00:00:00+00:00', has_log: false };

  function network(answer: (path: string) => { status: number; body: unknown }) {
    const sent: { path: string; body: unknown; headers: Headers }[] = [];
    vi.stubGlobal('fetch', async (input: RequestInfo | URL, init?: RequestInit) => {
      const req = new Request(input, init);
      const path = new URL(req.url).pathname;
      sent.push({ path, body: JSON.parse((await req.text()) || 'null'), headers: req.headers });
      const a = answer(path);
      return new Response(JSON.stringify(a.body), { status: a.status, headers: { 'content-type': 'application/json' } });
    });
    return sent;
  }

  beforeEach(() => {
    vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL', URL_);
    vi.stubEnv('NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY', KEY);
  });
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
  });

  it('reads public_run then profile_bests, as anyone signed out', async () => {
    const sent = network((path) => ({ status: 200, body: path.endsWith('/public_run') ? RUN_ROW : [BEST] }));
    expect(await loadRunOgData(USER, RUN)).toEqual({
      handle: 'me_1',
      avatarUrl: AVATAR,
      drill: 'gridshot',
      durationMs: 30000,
      score: 9100,
      accuracy: 0.9,
      rank: { rank: 12, total: 400 },
    });
    expect(sent.map((s) => [s.path, s.body])).toEqual([
      ['/rest/v1/rpc/public_run', { p_user: USER, p_id: RUN }],
      ['/rest/v1/rpc/profile_bests', { p_user: USER }],
    ]);
    for (const s of sent) expect(s.headers.get('apikey')).toBe(KEY);
  });

  it('no such run, or one off the boards, is null; a failed read throws, never taken as missing', async () => {
    const none = network(() => ({ status: 200, body: null }));
    expect(await loadRunOgData(USER, RUN)).toBeNull();
    expect(none.map((s) => s.path)).toEqual(['/rest/v1/rpc/public_run']);
    network((path) => ({ status: 200, body: path.endsWith('/public_run') ? { ...RUN_ROW, data: { ...SUMMARY, durationMs: 45000 } } : [BEST] }));
    expect(await loadRunOgData(USER, RUN)).toBeNull();
    network((path) => (path.endsWith('/public_run') ? { status: 200, body: RUN_ROW } : { status: 500, body: { message: 'down' } }));
    await expect(loadRunOgData(USER, RUN)).rejects.toThrow('profile_bests');
    network(() => ({ status: 503, body: { message: 'down' } }));
    await expect(loadRunOgData(USER, RUN)).rejects.toThrow('public_run');
  });
});

// Picture headers, just long enough to declare a size: what a card's checks read before anything draws.
const bytesBE = (n: number, k: number) => Array.from({ length: k }, (_, i) => (n >>> (8 * (k - 1 - i))) & 255);
const bytesLE = (n: number, k: number) => Array.from({ length: k }, (_, i) => (n >>> (8 * i)) & 255);
const ascii = (s: string) => [...s].map((c) => c.charCodeAt(0));
/** A PNG: the signature and an IHDR chunk. */
function png(w: number, h: number): Uint8Array {
  return new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, ...bytesBE(13, 4), ...ascii('IHDR'), ...bytesBE(w, 4), ...bytesBE(h, 4), 8, 6, 0, 0, 0, 0, 0, 0, 0]);
}
/** A 256 x 256 frame header of one component, of type `sof` (SOF2, progressive, unless given). */
const frame = (sof = 0xc2) => [0xff, sof, 0, 11, 8, ...bytesBE(256, 2), ...bytesBE(256, 2), 1, 1, 0x11, 0];
/** A JPEG of these parts between SOI and EOI. */
const jpegOf = (...parts: (readonly number[])[]) => new Uint8Array([0xff, 0xd8, ...parts.flat(), 0xff, 0xd9]);
/** A scan: its SOS header (one component, the whole spectrum), then two bytes of entropy-coded data. */
const SCAN = [0xff, 0xda, 0, 8, 1, 1, 0, 0, 63, 0, 0x12, 0x34];
/** A JPEG: SOI, a JFIF segment, a frame header of type `sof` (SOF0 baseline unless given), then one scan and EOI. */
function jpeg(w: number, h: number, sof = 0xc0): Uint8Array {
  const jfif = [0xff, 0xe0, 0, 16, ...ascii('JFIF'), 0, 1, 1, 0, 0, 1, 0, 1, 0, 0];
  const frame = [0xff, sof, 0, 17, 8, ...bytesBE(h, 2), ...bytesBE(w, 2), 3, 1, 0x22, 0, 2, 0x11, 1, 3, 0x11, 1];
  return new Uint8Array([0xff, 0xd8, ...jfif, ...frame, ...SCAN, 0xff, 0xd9]);
}
/**
 * A JPEG of `n` scans, each `scan`: SOI, a 256 x 256 frame header of type `sof` (SOF2, progressive,
 * unless given), the scans, then EOI unless `eoi` is false.
 */
function scanned(n: number, { sof = 0xc2, scan = SCAN, eoi = true }: { sof?: number; scan?: readonly number[]; eoi?: boolean } = {}): Uint8Array {
  const head = [0xff, 0xd8, ...frame(sof)];
  const out = new Uint8Array(head.length + n * scan.length + (eoi ? 2 : 0));
  out.set(head);
  for (let k = 0; k < n; k++) out.set(scan, head.length + k * scan.length);
  if (eoi) out.set([0xff, 0xd9], out.length - 2);
  return out;
}
/** A WebP: RIFF, WEBP, then one chunk. */
function webp(chunk: 'VP8 ' | 'VP8L' | 'VP8X', data: number[]): Uint8Array {
  const body = [...ascii('WEBP'), ...ascii(chunk), ...bytesLE(data.length, 4), ...data];
  return new Uint8Array([...ascii('RIFF'), ...bytesLE(body.length, 4), ...body]);
}
const vp8 = (w: number, h: number) => webp('VP8 ', [0, 0, 0, 0x9d, 0x01, 0x2a, ...bytesLE(w, 2), ...bytesLE(h, 2)]);
const vp8l = (w: number, h: number) => webp('VP8L', [0x2f, ...bytesLE((w - 1) | ((h - 1) << 14), 4)]);
const vp8x = (w: number, h: number) => webp('VP8X', [0, 0, 0, 0, ...bytesLE(w - 1, 3), ...bytesLE(h - 1, 3)]);
const dataUrl = (type: string, b: Uint8Array) => `data:${type};base64,${Buffer.from(b).toString('base64')}`;

describe('avatarSrc', () => {
  const PNG = png(256, 256);
  const ORIGIN = 'https://abcdefghijklmnopqrst.supabase.co';
  const ID = '0b8f1c2e-1d2a-4c3b-9e8f-0123456789ab';
  /** This project's storage avatar: the one kind of URL a card fetches. */
  const AT = `${ORIGIN}/storage/v1/object/public/avatars/${ID}/avatar.webp?v=1`;

  function answer(body: BodyInit | Uint8Array, type: string) {
    // A copy of a view's bytes is a body on its own buffer.
    const sent = body instanceof Uint8Array ? Uint8Array.from(body) : body;
    const fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      void input;
      void init;
      return new Response(sent, { status: 200, headers: { 'content-type': type } });
    });
    vi.stubGlobal('fetch', fetch);
    return fetch;
  }

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.useRealTimers();
  });

  it("avatarSrc fetches only this project's storage avatars", async () => {
    const fetch = answer(PNG, 'image/png');
    for (const url of [
      'https://cdn.discordapp.com/avatars/412345678901234567/ab12.png',
      // The report's crafted URL: its parsed path is the bucket's, its raw string is not this project's.
      `https://cdn.discordapp.com/storage/v1/object/public/x/../avatars/${ID}/avatar.webp`,
      `https://tsrqponmlkjihgfedcba.supabase.co/storage/v1/object/public/avatars/${ID}/avatar.webp?v=1`,
    ]) {
      expect(await avatarSrc(url, ORIGIN), url).toBeNull();
    }
    expect(fetch).not.toHaveBeenCalled();
    expect(await avatarSrc(AT, ORIGIN)).toBe(dataUrl('image/png', PNG));
    expect(fetch.mock.calls.map((c) => c[0])).toEqual([AT]);
    // The fake's reads (no storage origin): its data: URL alone.
    fetch.mockClear();
    expect(await avatarSrc(AT, null)).toBeNull();
    expect(fetch).not.toHaveBeenCalled();
    const fake = dataUrl('image/jpeg', jpeg(256, 256));
    expect(await avatarSrc(fake, null)).not.toBeNull();
  });

  it('a PNG answer becomes a data URI', async () => {
    const fetch = answer(PNG, 'image/png');
    expect(await avatarSrc(AT, ORIGIN)).toBe(`data:image/png;base64,${Buffer.from(PNG).toString('base64')}`);
    expect(fetch.mock.calls[0][0]).toBe(AT);
  });

  it('a page, a picture past 64 KiB, a refused answer, and plain http are null', async () => {
    answer('<html></html>', 'text/html');
    expect(await avatarSrc(AT, ORIGIN)).toBeNull();
    const big = new Uint8Array(65_537);
    big.set(PNG);
    answer(big, 'image/png');
    expect(await avatarSrc(AT, ORIGIN)).toBeNull();
    // Exactly the limit passes.
    answer(big.subarray(0, 65_536), 'image/png');
    expect(await avatarSrc(AT, ORIGIN)).toMatch(/^data:image\/png;base64,/);
    // Bytes that are not the picture the answer names.
    answer(PNG, 'image/jpeg');
    expect(await avatarSrc(AT, ORIGIN)).toBeNull();
    vi.stubGlobal('fetch', vi.fn(async () => new Response('gone', { status: 404, headers: { 'content-type': 'image/png' } })));
    expect(await avatarSrc(AT, ORIGIN)).toBeNull();
    vi.stubGlobal('fetch', vi.fn(() => Promise.reject(new TypeError('fetch failed'))));
    expect(await avatarSrc(AT, ORIGIN)).toBeNull();
    const fetch = answer(PNG, 'image/png');
    expect(await avatarSrc(AT.replace('https:', 'http:'), ORIGIN)).toBeNull();
    // Even under a storage origin of plain http (a local project), https alone is fetched.
    const local = 'http://127.0.0.1:54321';
    expect(await avatarSrc(AT.replace(ORIGIN, local), local)).toBeNull();
    expect(await avatarSrc(null, ORIGIN)).toBeNull();
    expect(await avatarSrc('not a url', ORIGIN)).toBeNull();
    expect(fetch).not.toHaveBeenCalled();
  });

  it("the fake's data: URL as it is; any other data: URL null", async () => {
    const fetch = answer(PNG, 'image/png');
    const fake = dataUrl('image/png', PNG);
    expect(await avatarSrc(fake, ORIGIN)).toBe(fake);
    for (const bad of [
      'data:text/html,<b>x</b>',
      'data:image/svg+xml;base64,AAAA',
      'data:image/png,raw',
      'data:image/png;base64,<>',
      // Bytes that are no picture, or not the one named.
      'data:image/webp;base64,AAAA',
      dataUrl('image/jpeg', PNG),
    ]) {
      expect(await avatarSrc(bad, ORIGIN), bad).toBeNull();
    }
    expect(fetch).not.toHaveBeenCalled();
  });

  it('a picture whose header declares more than 256 px a side is refused; 256 x 256 draws', async () => {
    const cases: [string, string, Uint8Array, boolean][] = [
      ['png 30000 x 30000', 'image/png', png(30000, 30000), false],
      ['png 257 x 256', 'image/png', png(257, 256), false],
      ['png 256 x 257', 'image/png', png(256, 257), false],
      ['png 256 x 256', 'image/png', png(256, 256), true],
      ['png 0 x 10', 'image/png', png(0, 10), false],
      ['jpeg 12000 x 12000', 'image/jpeg', jpeg(12000, 12000), false],
      ['jpeg 257 x 256', 'image/jpeg', jpeg(257, 256), false],
      ['jpeg 256 x 256', 'image/jpeg', jpeg(256, 256), true],
      ['progressive jpeg 257 x 256', 'image/jpeg', jpeg(257, 256, 0xc2), false],
      ['progressive jpeg 256 x 256', 'image/jpeg', jpeg(256, 256, 0xc2), true],
    ];
    for (const [name, type, bytes, draws] of cases) {
      // A JPEG reaches the renderer rebuilt, without its JFIF segment (bytes 2 to 20).
      const drawn = type === 'image/jpeg' ? new Uint8Array([...bytes.subarray(0, 2), ...bytes.subarray(20)]) : bytes;
      answer(bytes, type);
      expect(await avatarSrc(AT, ORIGIN), `${name} fetched`).toBe(draws ? dataUrl(type, drawn) : null);
      // The fake's data: URL is held to the same limit.
      expect(await avatarSrc(dataUrl(type, bytes), ORIGIN), `${name} as data:`).toBe(draws ? dataUrl(type, drawn) : null);
    }
  });

  it('a WebP is never drawn: the renderer draws none, so the card draws the initial', async () => {
    // Neither of next/og's render paths (sharp's librsvg, resvg-wasm) draws a WebP embedded in the SVG.
    for (const [name, bytes] of [['vp8', vp8(256, 256)], ['vp8l', vp8l(256, 256)], ['vp8x', vp8x(256, 256)], ['vp8l 16 x 16', vp8l(16, 16)]] as const) {
      const fetch = answer(bytes, 'image/webp');
      expect(await avatarSrc(AT, ORIGIN), `${name} fetched`).toBeNull();
      expect(fetch).toHaveBeenCalledTimes(1);
      expect(await avatarSrc(dataUrl('image/webp', bytes), null), `${name} as data:`).toBeNull();
    }
  });

  it('a header that cannot be read is refused', async () => {
    const cut = png(256, 256).subarray(0, 23);
    const noIhdr = png(256, 256);
    noIhdr.set(ascii('IDAT'), 12);
    // A JPEG with no frame header before its scan, one of another frame type (SOF1), and one cut short.
    const scanFirst = new Uint8Array([0xff, 0xd8, 0xff, 0xda, 0, 8, 1, 1, 0, 0, 63, 0]);
    for (const [name, type, bytes] of [
      ['png cut short', 'image/png', cut],
      ['png without IHDR', 'image/png', noIhdr],
      ['jpeg scan first', 'image/jpeg', scanFirst],
      ['jpeg sof1', 'image/jpeg', jpeg(16, 16, 0xc1)],
      ['jpeg cut in its frame header', 'image/jpeg', jpeg(16, 16).subarray(0, 28)],
      ['jpeg magic alone', 'image/jpeg', new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0x6e, 0x6f])],
    ] as const) {
      answer(bytes, type);
      expect(await avatarSrc(AT, ORIGIN), name).toBeNull();
    }
  });

  it('aborts the request on an early return, so the body is not left open', async () => {
    let signal: AbortSignal | undefined;
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        void input;
        signal = init?.signal ?? undefined;
        return new Response('gone', { status: 404, headers: { 'content-type': 'image/png' } });
      }),
    );
    expect(await avatarSrc(AT, ORIGIN)).toBeNull();
    expect(signal?.aborted).toBe(true);
  });

  it('a fetch with no answer in 2000 ms is null', async () => {
    vi.useFakeTimers();
    let aborted = false;
    vi.stubGlobal(
      'fetch',
      vi.fn(
        (input: RequestInfo | URL, init?: RequestInit) =>
          new Promise<Response>(() => {
            void input;
            init?.signal?.addEventListener('abort', () => (aborted = true));
          }),
      ),
    );
    const got = avatarSrc(AT, ORIGIN);
    await vi.advanceTimersByTimeAsync(1999);
    expect(aborted).toBe(false);
    await vi.advanceTimersByTimeAsync(1);
    expect(await got).toBeNull();
    // The request itself is given up, not left running.
    expect(aborted).toBe(true);
  });
});

/**
 * Real encoders' files of one 16 x 16 noise picture, made for these tests: libjpeg-turbo 3.2.0's cjpeg
 * (`-quality 85 -sample 1x1 -restart 1B`, progressive and baseline: a restart marker after every MCU,
 * stuffed FF 00 bytes, a DRI segment), sharp 0.35.6's progressive and mozjpeg output of the same
 * picture, and macOS ImageIO's (`sips`, quality 92: JFIF and Exif segments, then the frame header
 * before its tables, a DRI segment). Each draws on the card.
 */
const REAL: [string, string[]][] = [
  ['cjpeg progressive, restart markers', [
    '/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAAUDBAQEAwUEBAQFBQUGBwwIBwcHBw8LCwkMEQ8SEhEPERETFhwXExQaFRERGCEYGh0dHx8fExciJCIeJBweHx7/',
    '2wBDAQUFBQcGBw4ICA4eFBEUHh4eHh4eHh4eHh4eHh4eHh4eHh4eHh4eHh4eHh4eHh4eHh4eHh4eHh4eHh4eHh4eHh7/wgARCAAQABADAREAAhEBAxEB/8QA',
    'FwAAAwEAAAAAAAAAAAAAAAAAAQIDBP/EABYBAQEBAAAAAAAAAAAAAAAAAAMEAf/dAAQAAf/aAAwDAQACEAMQAAABz0n/AP/QeTP/0TVv/9KYN//EABkQAQAD',
    'AQEAAAAAAAAAAAAAAAMBAiESFP/aAAgBAQABBQJA7H//0E2P/9GBp5//0ntn/8QAJBEAAQQBAwMFAAAAAAAAAAAAAQIDESEAMUFhEhNRBDJxkbH/2gAIAQMB',
    'AT8BLxbbD5gcSPr8+SADn//Qd9N2ytKBNmYskJNxrBBrbkRef//RdfbbW2UIBIu9/d4FagmTAuYk5//Sjtv9K0lR3BMjxxoRe99VxGf/xAAmEQABAwMDAgcA',
    'AAAAAAAAAAABAgMREiExAEFRIiMyQmFxgZHR/9oACAECAQE/AVPlJbcLvSab2x7jByR+VHX/0OpbYbzSLjex2JHhzSN580Gf/9FaXO5UbgD0EC9+PscwNf/S',
    'CVLIcUkSJVzEEcH4AjM1a//EACcQAAIAAwYGAwAAAAAAAAAAAAECAxESACExQWGhBBMiMlFxsfDx/9oACAEBAAY/Ao3OSbq1wM559W4xvx9W/9A8RGqAJFLS',
    'pAMvo+NP/9FTEqCP2SiZ+Nrf/9KKUYBHuJC06jL9t//EABsQAQACAwEBAAAAAAAAAAAAAAERITFBUWEA/9oACAEBAAE/IQG0KvdCTa5DwOB//9BU1a/s1Ucp',
    'ZiDY+f/RUiqsjiOb4Epzv//Sx0VXWOqfYYGtn//aAAwDAQACAAMAAAAQ/wD/0H//0R//0v8A/8QAGREBAQEBAQEAAAAAAAAAAAAAAREhMQBB/9oACAEDAQE/',
    'EOkujsMFCtEaZLCDn//QaRMFIjCkUHIhcPn/0a0IcbH0MRSGgAp//9KQAigBrpkgNSOF+f/EABoRAQEBAAMBAAAAAAAAAAAAAAERIQAxQWH/2gAIAQIBAT8Q',
    'CBDA6GIBHMBFSY5f/9BFh6xGeiR6NUKg5v/RHqtOBfAcVLptDX//0pjxTutJUDaDCoRef//EABkQAQADAQEAAAAAAAAAAAAAAAEAESExQf/aAAgBAQABPxDQ',
    'F2SAXw5dCCwwf//QBCzg0yrWqvAtiP/Rtkt0Beh6JD2HqP/SyCJNaqmzFRgroh//2Q==',
  ]],
  ['cjpeg baseline, restart markers', [
    '/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAAUDBAQEAwUEBAQFBQUGBwwIBwcHBw8LCwkMEQ8SEhEPERETFhwXExQaFRERGCEYGh0dHx8fExciJCIeJBweHx7/',
    '2wBDAQUFBQcGBw4ICA4eFBEUHh4eHh4eHh4eHh4eHh4eHh4eHh4eHh4eHh4eHh4eHh4eHh4eHh4eHh4eHh4eHh4eHh7/wAARCAAQABADAREAAhEBAxEB/8QA',
    'HwAAAQUBAQEBAQEAAAAAAAAAAAECAwQFBgcICQoL/8QAtRAAAgEDAwIEAwUFBAQAAAF9AQIDAAQRBRIhMUEGE1FhByJxFDKBkaEII0KxwRVS0fAkM2JyggkK',
    'FhcYGRolJicoKSo0NTY3ODk6Q0RFRkdISUpTVFVWV1hZWmNkZWZnaGlqc3R1dnd4eXqDhIWGh4iJipKTlJWWl5iZmqKjpKWmp6ipqrKztLW2t7i5usLDxMXG',
    'x8jJytLT1NXW19jZ2uHi4+Tl5ufo6erx8vP09fb3+Pn6/8QAHwEAAwEBAQEBAQEBAQAAAAAAAAECAwQFBgcICQoL/8QAtREAAgECBAQDBAcFBAQAAQJ3AAEC',
    'AxEEBSExBhJBUQdhcRMiMoEIFEKRobHBCSMzUvAVYnLRChYkNOEl8RcYGRomJygpKjU2Nzg5OkNERUZHSElKU1RVVldYWVpjZGVmZ2hpanN0dXZ3eHl6goOE',
    'hYaHiImKkpOUlZaXmJmaoqOkpaanqKmqsrO0tba3uLm6wsPExcbHyMnK0tPU1dbX2Nna4uPk5ebn6Onq8vP09fb3+Pn6/90ABAAB/9oADAMBAAIRAxEAPwCh',
    'qGhreaLrS63ZvLf293sjhnabzSA0gS53sQ7sTLEWWQmQDzCrj5Y19Opjp05YfESxS9nJU/eSj8KdmlKKtCbXNKNlZtq3uqrIwljJ4fDwx0+SGrThzRutE3FN',
    'u6afK3a3PKMYzaT0/9CbUGEkM3iDWzcwxzzxLa3RgFrBFM0G52dkcEuyYjdyu1cExsuf3flNVK+Gjh2ub2UPei2nO0ZbQlKNvZ/E6UXdyUndVFCfMsXlrw0q',
    '1OhHmXNLmUbylKFOTcuVXmozjNKK+BJpc8HFOR//0XR6JZN4ftpNSe4gsr53ez8rUGIEh27YeTt+YxkgIrL8r8t1b1K1LEr6x7WT54wi3ooRUY+972j5bXav',
    'zRvrLli3d1isfhsPXw8qNGEpRvN8y1lb2m6hFqNuaM5OU1GN5KSipSv/AP/Sg1+6/c6pNZ3McNnfhI5pYLV7UbdhkgJHlNuPBLFHCyKMbeQy8UKVStKGJq0o',
    '80VKpf43FxlDVcs2kteWMXBWmpOpZps7eRYfHKnWpyqySvKMpKUVq46u0LKMormvaVpe099QcT//2Q==',
  ]],
  ['sharp progressive', [
    '/9j/2wBDAAUDBAQEAwUEBAQFBQUGBwwIBwcHBw8LCwkMEQ8SEhEPERETFhwXExQaFRERGCEYGh0dHx8fExciJCIeJBweHx7/2wBDAQUFBQcGBw4ICA4eFBEU',
    'Hh4eHh4eHh4eHh4eHh4eHh4eHh4eHh4eHh4eHh4eHh4eHh4eHh4eHh4eHh4eHh4eHh7/wgARCAAQABADASIAAhEBAxEB/8QAFgABAQEAAAAAAAAAAAAAAAAA',
    'BAID/8QAFQEBAQAAAAAAAAAAAAAAAAAAAAH/2gAMAwEAAhADEAAAATrnJf/EABkQAQADAQEAAAAAAAAAAAAAAAMBAiESFP/aAAgBAQABBQJA7FNiBp53tn//',
    'xAAaEQABBQEAAAAAAAAAAAAAAAACAAERIcFR/9oACAEDAQE/AWESqZyt4v/EABoRAAICAwAAAAAAAAAAAAAAAAEhAAQSUfD/2gAIAQIBAT8BsZFPi9z/xAAn',
    'EAACAAMGBgMAAAAAAAAAAAABAgMREgAhMUFhoQQTIjJRcbHw8f/aAAgBAQAGPwKNzkm6tcDOefVuMb8fVjxEaoAkUtKkAy+j40UxKgj9komfja0UowCPcSFp',
    '1GX7b//EABsQAQACAwEBAAAAAAAAAAAAAAERITFBUWEA/9oACAEBAAE/IQG0KvdCTa5DwOAqatf2aqOUsxBsfFIqrI4jm+BKc7x0VXWOqfYYGtn/2gAMAwEA',
    'AgADAAAAEJv/xAAXEQEBAQEAAAAAAAAAAAAAAAABIRFB/9oACAEDAQE/ENR6CG2mqHEQceN//8QAGhEBAQACAwAAAAAAAAAAAAAAAREhMQBBUf/aAAgBAgEB',
    'PxAvXRtvgyoMgzWxXfP/xAAZEAEAAwEBAAAAAAAAAAAAAAABABEhMUH/2gAIAQEAAT8Q0BdkgF8OXQgsMAIWcGmVa1V4FsRbJboC9D0SHsPUZBEmtVTZiowV',
    '0Q//2Q==',
  ]],
  ['sharp mozjpeg', [
    '/9j/2wBDAAUFBQUFBQUGBgUICAcICAsKCQkKCxEMDQwNDBEaEBMQEBMQGhcbFhUWGxcpIBwcICkvJyUnLzkzMzlHREddXX3/2wBDAQUFBQUFBQUGBgUICAcI',
    'CAsKCQkKCxEMDQwNDBEaEBMQEBMQGhcbFhUWGxcpIBwcICkvJyUnLzkzMzlHREddXX3/wgARCAAQABADASIAAhEBAxEB/8QAFgABAQEAAAAAAAAAAAAAAAAA',
    'BAMF/8QAFQEBAQAAAAAAAAAAAAAAAAAAAQL/2gAMAwEAAhADEAAAAAaszNf/xAAhEAACAgIBBAMAAAAAAAAAAAABAgMEBRJBABMhIhEjQv/aAAgBAQABPwC1',
    'iRaoZoZKqz24bWqRSmXuEBnCWN2Id2JkUsr+4GxDcdWW3SbK5IyxpLNCtewYxWhjmeHZ2dkYEuy+juRqv4I4XE1WxlZ7jSx1rbu1bt2mIEh+NYfJ19ingKCv',
    'g9ZKx9eUkrzpHXthElkihesNdDJCSO22x5Yq2rrx1//EABwRAQEAAgIDAAAAAAAAAAAAAAECAxEABRIiMf/aAAgBAgEBPwDsTPdErm0xZZXk6Gyb9lsHYOvn',
    'P//EAB0RAAMAAQUBAAAAAAAAAAAAAAECAxMAERIiQUL/2gAIAQMBAT8AWUa5ENhRg005bE4y6diSF+vVGv/Z',
  ]],
  ['ImageIO (sips) baseline', [
    '/9j/4AAQSkZJRgABAQAASABIAAD/4QBMRXhpZgAATU0AKgAAAAgAAYdpAAQAAAABAAAAGgAAAAAAA6ABAAMAAAABAAEAAKACAAQAAAABAAAAEKADAAQAAAAB',
    'AAAAEAAAAAD/wAARCAAQABADASIAAhEBAxEB/8QAHwAAAQUBAQEBAQEAAAAAAAAAAAECAwQFBgcICQoL/8QAtRAAAgEDAwIEAwUFBAQAAAF9AQIDAAQRBRIh',
    'MUEGE1FhByJxFDKBkaEII0KxwRVS0fAkM2JyggkKFhcYGRolJicoKSo0NTY3ODk6Q0RFRkdISUpTVFVWV1hZWmNkZWZnaGlqc3R1dnd4eXqDhIWGh4iJipKT',
    'lJWWl5iZmqKjpKWmp6ipqrKztLW2t7i5usLDxMXGx8jJytLT1NXW19jZ2uHi4+Tl5ufo6erx8vP09fb3+Pn6/8QAHwEAAwEBAQEBAQEBAQAAAAAAAAECAwQF',
    'BgcICQoL/8QAtREAAgECBAQDBAcFBAQAAQJ3AAECAxEEBSExBhJBUQdhcRMiMoEIFEKRobHBCSMzUvAVYnLRChYkNOEl8RcYGRomJygpKjU2Nzg5OkNERUZH',
    'SElKU1RVVldYWVpjZGVmZ2hpanN0dXZ3eHl6goOEhYaHiImKkpOUlZaXmJmaoqOkpaanqKmqsrO0tba3uLm6wsPExcbHyMnK0tPU1dbX2Nna4uPk5ebn6Onq',
    '8vP09fb3+Pn6/9sAQwABAQEBAQECAQECAwICAgMEAwMDAwQEBAQEBAQEBQQEBAQEBAUFBQUFBQUFBgYGBgYGCAgICAgICAgICAgICAgI/9sAQwEBAQECAgIE',
    'AgIECQYFBgkJCQkJCQkJCQkJCQkJCQkJCQkJCQkJCQkJCQkJCQkJCQkJCQkJCQkJCQkJCQkJCQkJ/90ABAAB/9oADAMBAAIRAxEAPwDzPxh8DYfF/wAMfiBb',
    '/GvR5r3xNo+teRbWOoyav9udEmvks/ES3k80N3e3Mz6hYvcwahM9+kf2t4LtD9nsIfbPGE8d/pl/+0D8amvrC01XUbGPSNYazi0TS7TUrnRxc3lzeT2V/DLJ',
    'eXFmI7G+vGtjb2qiSTTbm3EoNll2XwR8G3Hwg0fUfiPNe6b4f8VXFzPon2TW5nVL2RrfyNIYTObYrcSWcjwJZW1xb4juAZrjAln474veKVXTvGWteDtRgsNB',
    '8WLbWd9d6fpt1oqGI2jajoDyodJuRcyAK8lxJZ3qwX1soiMCiSO4g6PFehmeIrqhN1bONTnU3NtJ1Y06z9pKdaEXzU4TVP8AhNOcakqi/eHThcowOLVXC1MQ',
    'qs4yp0+a0n7KVSilVcpRpuKVZScZ0acVbkm4pwqSU//Z',
  ]],
];

describe('jpegSize', () => {
  const SIZE = { width: 256, height: 256 };
  /** A scan of one AC coefficient (Ss = Se = 1) with one byte of data: the report's attack, scan after scan. */
  const ONE_AC = [0xff, 0xda, 0, 8, 1, 1, 0, 1, 1, 0, 0x00];

  it('jpegSize counts the scans', () => {
    expect(JPEG_SCANS_MAX).toBe(32);
    // The own-bucket version of the report's attack: as many scans as fit the bucket's 64 KiB.
    const attack = scanned(5000, { scan: ONE_AC });
    expect(attack.length).toBeLessThan(65_536);
    const rows: [string, Uint8Array, typeof SIZE | null][] = [
      ['10 scans', scanned(10), SIZE],
      ['32 scans', scanned(32), SIZE],
      ['33 scans', scanned(33), null],
      ['baseline SOF0 with 1 scan', scanned(1, { sof: 0xc0 }), SIZE],
      ['5,000 one-AC scans in under 64 KiB', attack, null],
      ['no EOI after the last scan', scanned(10, { eoi: false }), null],
    ];
    for (const [name, bytes, size] of rows) expect(jpegSize(bytes), name).toEqual(size);
  });

  it("jpegSize refuses scans hidden behind the bytes the card's decoder skips between segments", () => {
    // The decoder skips a stray byte, FF 00 and fill bytes between segments and reads what follows.
    // 40 scans, each hidden one way: either refused, or counted.
    const HIDDEN = Array.from({ length: 40 }, () => SCAN).flat();
    /** A segment length reaching over the `n` bytes after it. */
    const over = (n: number) => bytesBE(2 + n, 2);
    const rows: [string, Uint8Array][] = [
      ['FF 00 <length> after the frame header', jpegOf(frame(), [0xff, 0x00, ...over(HIDDEN.length)], HIDDEN)],
      ['fill bytes, then 00 <length>', jpegOf(frame(), [0xff, 0xff, 0xff, 0x00, ...over(HIDDEN.length)], HIDDEN)],
      ['stray bytes before the scans', jpegOf(frame(), [0x12, 0x34], HIDDEN)],
      ['a DNL segment after the first scan, its length covering them', jpegOf(frame(), SCAN, [0xff, 0xdc, ...over(HIDDEN.length)], HIDDEN)],
      ["a restart marker in the first scan's data, then them", jpegOf(frame(), SCAN, [0xff, 0xd0], HIDDEN)],
      ["FF 00 <length> in the first scan's data, then them", jpegOf(frame(), SCAN, [0xff, 0x00, ...over(HIDDEN.length)], HIDDEN)],
      [
        'FF 00 <length> before the frame header, over a frame and its scans, then a 256 px frame of one scan',
        jpegOf([0xff, 0x00, ...over(frame().length + HIDDEN.length)], frame(), HIDDEN, frame(0xc0), SCAN),
      ],
    ];
    for (const [name, bytes] of rows) expect(jpegSize(bytes), name).toBeNull();
    // The segments the decoder reads or skips by their own length (DHT, DQT, DRI, APP15, COM), and fill
    // bytes before a marker, pass between scans.
    const between = [[0xff, 0xc4, 0, 4, 0, 0], [0xff, 0xff, 0xdb, 0, 4, 0, 0], [0xff, 0xdd, 0, 4, 0, 1], [0xff, 0xef, 0, 4, 1, 2], [0xff, 0xfe, 0, 4, 1, 2]];
    expect(jpegSize(jpegOf(frame(), SCAN, ...between, SCAN))).toEqual(SIZE);
  });

  it("jpegSize reads real encoders' files: libjpeg-turbo progressive and baseline with restart markers, sharp, mozjpeg, ImageIO", () => {
    for (const [name, parts] of REAL) {
      const bytes = new Uint8Array(Buffer.from(parts.join(''), 'base64'));
      expect(jpegSize(bytes), name).toEqual({ width: 16, height: 16 });
      expect(jpegSize(bytes.subarray(0, bytes.length - 2)), `${name} without EOI`).toBeNull();
    }
  });

  it('jpegSize skips stuffing and restart markers', () => {
    // Entropy-coded bytes as an encoder writes them: a stuffed FF 00, each restart marker RST0 to
    // RST7, and a fill byte before the next marker (the next scan's SOS, or EOI after the last).
    const entropy = [0x12, 0xff, 0x00, 0x34, ...[0xd0, 0xd1, 0xd2, 0xd3, 0xd4, 0xd5, 0xd6, 0xd7].flatMap((rst) => [0x56, 0xff, rst]), 0x78, 0xff];
    expect(jpegSize(scanned(10, { scan: [...SCAN.slice(0, 10), ...entropy] }))).toEqual(SIZE);
  });
});

describe('the JPEG a card hands its renderer', () => {
  /** One component's quantization table: 64 ones. */
  const DQT = [0xff, 0xdb, 0, 0x43, 0, ...Array<number>(64).fill(1)];
  /** Huffman tables DC 0 and AC 0, each one 1-bit code for symbol 0. */
  const DHT = [0xff, 0xc4, 0, 0x26, 0, 1, ...Array<number>(15).fill(0), 0, 0x10, 1, ...Array<number>(15).fill(0), 0];
  /** The DC scan of one component, one byte of data. */
  const DC = [0xff, 0xda, 0, 8, 1, 1, 0, 0, 0, 0, 0x00];
  /** The bytes avatarSrc hands the renderer for `bytes` as the fake's data: URL. */
  async function handed(bytes: Uint8Array): Promise<Uint8Array | null> {
    const src = await avatarSrc(dataUrl('image/jpeg', bytes), null);
    return src === null ? null : new Uint8Array(Buffer.from(src.slice(src.indexOf(',') + 1), 'base64'));
  }

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('an APP0 of length 6, then a COM holding 99 scans (what zune-jpeg misreads): neither reaches the renderer', async () => {
    // Sharp's renderer (librsvg, zune-jpeg) reads an APP0 of length 6 one byte past its end, then the
    // scans inside the COM: 100 decoded where the walk counts one.
    const ONE_AC = [0xff, 0xda, 0, 8, 1, 1, 0, 1, 1, 0, 0x00];
    const hidden = Array.from({ length: 99 }, () => ONE_AC).flat();
    const file = jpegOf(DQT, frame(), DHT, [0xff, 0xe0, 0, 6, 0, 0, 0, 0], [0xff, 0xfe, ...bytesBE(2 + hidden.length, 2)], hidden, DC);
    expect(file.length).toBe(1238);
    expect(jpegSize(file)).toEqual({ width: 256, height: 256 });
    // The tables and the frame header as they came, then the one scan.
    const sent = jpegOf(DQT, frame(), DHT, DC);
    expect(await handed(file)).toEqual(sent);
    // Fetched from storage, the same.
    const ORIGIN = 'https://abcdefghijklmnopqrst.supabase.co';
    vi.stubGlobal('fetch', vi.fn(async () => new Response(Uint8Array.from(file), { status: 200, headers: { 'content-type': 'image/jpeg' } })));
    expect(await avatarSrc(`${ORIGIN}/storage/v1/object/public/avatars/0b8f1c2e-1d2a-4c3b-9e8f-0123456789ab/avatar.jpg?v=1`, ORIGIN)).toBe(dataUrl('image/jpeg', sent));
  });

  it('APPn and COM segments, their payloads, and fill bytes between segments never reach the renderer', async () => {
    const jfif = [0xff, 0xe0, 0, 16, ...ascii('JFIF'), 0, 1, 1, 0, 0, 1, 0, 1, 0, 0];
    const exif = [0xff, 0xe1, 0, 14, ...ascii('Exif'), 0, 0, ...SCAN.slice(0, 6)];
    const adobe = [0xff, 0xee, 0, 14, ...ascii('Adobe'), 0, 100, 0, 0, 0, 0, 1];
    const com = [0xff, 0xfe, 0, 16, ...SCAN, 0xff, 0xd9];
    const file = jpegOf(jfif, exif, adobe, com, [0xff, 0xff], DQT, frame(), DHT, DC, com, [0xff], DC);
    expect(await handed(file)).toEqual(jpegOf(DQT, frame(), DHT, DC, DC));
    // ImageIO's order: a frame header that would come first, straight after SOI, follows the tables
    // before the first scan instead, because satori's own size probe never reads the first segment as one.
    const dri = [0xff, 0xdd, 0, 4, 0, 1];
    expect(await handed(jpegOf(jfif, exif, frame(), DHT, DQT, dri, DC, DHT, DC))).toEqual(jpegOf(DHT, DQT, dri, frame(), DC, DHT, DC));
    // With no table, it stays first; with no scan, it comes before EOI.
    expect(await handed(jpegOf(jfif, frame(), SCAN))).toEqual(jpegOf(frame(), SCAN));
    expect(await handed(jpegOf(com, frame(), DQT))).toEqual(jpegOf(DQT, frame()));
  });

  it("real encoders' files, rebuilt, draw the same picture through the card's renderer", async () => {
    // The card's own renderer: sharp (librsvg, zune-jpeg) when it loads, else resvg-wasm (jpeg-decoder).
    const draw = async (src: string | null) =>
      Buffer.from(
        await new ImageResponse(
          createElement('div', { style: { display: 'flex', width: 16, height: 16, background: '#fff' } }, src === null ? null : createElement('img', { src, width: 16, height: 16 })),
          { width: 16, height: 16 },
        ).arrayBuffer(),
      );
    const blank = await draw(null);
    const changed: string[] = [];
    for (const [name, parts] of REAL) {
      const file = new Uint8Array(Buffer.from(parts.join(''), 'base64'));
      const src = await avatarSrc(dataUrl('image/jpeg', file), null);
      expect(src, name).not.toBeNull();
      if (src !== dataUrl('image/jpeg', file)) changed.push(name);
      const original = await draw(dataUrl('image/jpeg', file));
      expect(original.equals(blank), `${name} draws`).toBe(false);
      expect((await draw(src)).equals(original), `${name} rebuilt draws the same`).toBe(true);
    }
    // sharp writes no APPn segment; cjpeg writes JFIF, and ImageIO JFIF and Exif before its frame header.
    expect(changed).toEqual(['cjpeg progressive, restart markers', 'cjpeg baseline, restart markers', 'ImageIO (sips) baseline']);
  });
});

describe('ogStorageOrigin', () => {
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it("is the project's origin while the public reads are Supabase's, and none for the fake's", () => {
    vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL', 'https://og.supabase.co/');
    vi.stubEnv('NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY', 'sb_publishable_og');
    expect(ogStorageOrigin()).toBe('https://og.supabase.co');
    vi.stubEnv('NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY', '');
    expect(ogStorageOrigin()).toBeNull();
    vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL', '');
    vi.stubEnv('NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY', 'sb_publishable_og');
    expect(ogStorageOrigin()).toBeNull();
  });
});

describe('memoized', () => {
  function rig(max = 3) {
    let t = 0;
    const calls: string[] = [];
    let fail = false;
    const get = memoized(
      async (k: string) => {
        calls.push(k);
        if (fail) throw new Error('down');
        return `${k}@${t}`;
      },
      { ttlMs: 60_000, max, now: () => t },
    );
    return { get, calls, tick: (ms: number) => (t += ms), failing: (f: boolean) => (fail = f) };
  }

  it('keeps an answer for the TTL, then asks again', async () => {
    const r = rig();
    expect(await r.get('a')).toBe('a@0');
    r.tick(59_999);
    expect(await r.get('a')).toBe('a@0');
    r.tick(1);
    expect(await r.get('a')).toBe('a@60000');
    expect(r.calls).toEqual(['a', 'a']);
  });

  it('keeps null answers too, but never a throw', async () => {
    const r = rig();
    r.failing(true);
    await expect(r.get('a')).rejects.toThrow('down');
    r.failing(false);
    expect(await r.get('a')).toBe('a@0');
    expect(r.calls).toEqual(['a', 'a']);
  });

  it('holds at most `max` keys, dropping the oldest', async () => {
    const r = rig(2);
    await r.get('a');
    await r.get('b');
    await r.get('c');
    await r.get('b');
    await r.get('a');
    expect(r.calls).toEqual(['a', 'b', 'c', 'a']);
  });
});
