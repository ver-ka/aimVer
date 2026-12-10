import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  AVATAR_BYTES_MAX,
  AVATAR_ORIGINAL_BYTES_MAX,
  AVATAR_TYPES,
  avatarOfPath,
  avatarOriginalRule,
  avatarPath,
  avatarPaths,
  avatarResOf,
  avatarRule,
  checkAvatar,
  encodeAvatar,
  isStorageAvatar,
  squareCrop,
  storageAvatarPath,
  storageAvatarUrl,
} from './avatarUpload';
import { apngOf, encodesTo, jpegOf, pngOf, webpOf, webpXOf } from './testing';

const UID = '0b8f1c2e-1d2a-4c3b-9e8f-0123456789ab';
const ORIGIN = 'https://abcdefghijklmnopqrst.supabase.co';
const blob = (b: Uint8Array | string, type = '') => new Blob([typeof b === 'string' ? b : new Uint8Array(b)], { type });

describe('avatarRule: what the server stores', () => {
  it('a 256 × 256 WebP or JPEG passes as its sniffed type', () => {
    const webp = webpOf(256, 256);
    expect(avatarRule(webp)).toEqual({ ext: 'webp', type: 'image/webp', bytes: webp });
    expect(avatarRule(webpXOf(256, 256))).toMatchObject({ ext: 'webp', type: 'image/webp' });
    const jpeg = jpegOf(256, 256);
    expect(avatarRule(jpeg)).toEqual({ ext: 'jpg', type: 'image/jpeg', bytes: jpeg });
    expect(AVATAR_TYPES).toEqual({ webp: 'image/webp', jpg: 'image/jpeg' });
  });

  it('a PNG, an animation, a GIF, an SVG, a cut header and an empty body are invalid', () => {
    expect(avatarRule(pngOf(256, 256))).toBe('invalid');
    expect(avatarRule(apngOf(256, 256))).toBe('invalid');
    expect(avatarRule(webpXOf(256, 256, true))).toBe('invalid');
    expect(avatarRule(blobBytes('GIF89a\x00\x01\x00\x01\x00\x00\x00\x00'))).toBe('invalid');
    expect(avatarRule(blobBytes('<svg xmlns="http://www.w3.org/2000/svg" width="256" height="256"/>'))).toBe('invalid');
    expect(avatarRule(webpOf(256, 256).subarray(0, 24))).toBe('invalid');
    expect(avatarRule(new Uint8Array(0))).toBe('invalid');
  });

  it('any size but exactly 256 × 256 is invalid', () => {
    for (const [w, h] of [
      [255, 256],
      [256, 255],
      [257, 256],
      [512, 512],
      [256, 128],
      [1, 1],
    ]) {
      expect(avatarRule(webpOf(w, h)), `${w}×${h}`).toBe('invalid');
      expect(avatarRule(jpegOf(w, h)), `jpeg ${w}×${h}`).toBe('invalid');
    }
  });

  it(`past ${AVATAR_BYTES_MAX} bytes is too large, before the header is read`, () => {
    expect(avatarRule(webpOf(256, 256, AVATAR_BYTES_MAX))).toMatchObject({ ext: 'webp' });
    expect(avatarRule(webpOf(256, 256, AVATAR_BYTES_MAX + 1))).toBe('too_large');
    // No image at all, but too many bytes: the size answers first.
    expect(avatarRule(new Uint8Array(AVATAR_BYTES_MAX + 1))).toBe('too_large');
  });
});

/** A string's char codes as bytes. */
function blobBytes(s: string): Uint8Array {
  return new Uint8Array([...s].map((c) => c.charCodeAt(0)));
}

describe('avatarOriginalRule: the player\'s own file', () => {
  it('png, jpeg or webp, animated or not, at most 8 MiB and 6000 px a side', () => {
    expect(avatarOriginalRule(pngOf(300, 200))).toEqual({ width: 300, height: 200 });
    expect(avatarOriginalRule(jpegOf(6000, 4000))).toEqual({ width: 6000, height: 4000 });
    expect(avatarOriginalRule(webpXOf(6000, 6000, true))).toEqual({ width: 6000, height: 6000 });
    expect(avatarOriginalRule(apngOf(100, 30))).toEqual({ width: 100, height: 30 });
    expect(avatarOriginalRule(webpXOf(6001, 10))).toBe('too_large');
    expect(avatarOriginalRule(jpegOf(10, 6001))).toBe('too_large');
    expect(avatarOriginalRule(webpOf(10, 10, AVATAR_ORIGINAL_BYTES_MAX + 1))).toBe('too_large');
    expect(avatarOriginalRule(webpOf(10, 10, AVATAR_ORIGINAL_BYTES_MAX))).toEqual({ width: 10, height: 10 });
    expect(avatarOriginalRule(blobBytes('GIF89a\x10\x00\x10\x00\x00\x00\x00'))).toBe('invalid');
    expect(avatarOriginalRule(pngOf(0, 10))).toBe('invalid');
    expect(avatarOriginalRule(new Uint8Array(0))).toBe('invalid');
  });
});

describe('squareCrop', () => {
  it('the centred square of the shorter side', () => {
    expect(squareCrop(400, 300)).toEqual({ sx: 50, sy: 0, side: 300 });
    expect(squareCrop(300, 400)).toEqual({ sx: 0, sy: 50, side: 300 });
    expect(squareCrop(256, 256)).toEqual({ sx: 0, sy: 0, side: 256 });
    expect(squareCrop(301, 300)).toEqual({ sx: 0, sy: 0, side: 300 });
  });
});

describe('checkAvatar', () => {
  it('checks the player\'s file by its bytes, then sends what the re-encoding gives, held to the server\'s rule', async () => {
    const encoded = webpOf(256, 256);
    let given: Blob | null = null;
    const encode = async (b: Blob) => ((given = b), encoded);
    const original = jpegOf(4000, 3000);
    expect(await checkAvatar(new File([new Uint8Array(original)], 'x.gif', { type: 'image/gif' }), encode)).toEqual({ ext: 'webp', type: 'image/webp', bytes: encoded });
    expect(given!.type).toBe('image/jpeg');
    expect(new Uint8Array(await given!.arrayBuffer())).toEqual(original);
    // A JPEG where the browser writes no WebP.
    expect(await checkAvatar(blob(pngOf(300, 200)), encodesTo(jpegOf(256, 256)))).toMatchObject({ ext: 'jpg', type: 'image/jpeg' });
  });

  it('refuses what the original rule or the server rule refuses, and what does not decode', async () => {
    const encode = encodesTo(webpOf(256, 256));
    expect(await checkAvatar(null, encode)).toBe('invalid');
    expect(await checkAvatar(blob(new Uint8Array(0)), encode)).toBe('invalid');
    expect(await checkAvatar(blob('GIF89a\x01\x00\x01\x00', 'image/png'), encode)).toBe('invalid');
    expect(await checkAvatar(blob(webpXOf(6001, 10)), encode)).toBe('too_large');
    expect(await checkAvatar(blob(pngOf(10, 10)), encodesTo(null))).toBe('invalid');
    expect(await checkAvatar(blob(pngOf(10, 10)), encodesTo(webpOf(255, 256)))).toBe('invalid');
    expect(await checkAvatar(blob(pngOf(10, 10)), encodesTo(pngOf(256, 256)))).toBe('invalid');
    expect(await checkAvatar(blob(pngOf(10, 10)), encodesTo(webpOf(256, 256, AVATAR_BYTES_MAX + 1)))).toBe('too_large');
  });

  it('a file past 8 MiB is too large before its bytes are read', async () => {
    const big = blob(webpOf(10, 10, AVATAR_ORIGINAL_BYTES_MAX + 1));
    let read = false;
    Object.defineProperty(big, 'arrayBuffer', { value: () => ((read = true), Promise.reject(new Error('read'))) });
    expect(await checkAvatar(big, encodesTo(webpOf(256, 256)))).toBe('too_large');
    expect(read).toBe(false);
  });
});

describe('avatar paths', () => {
  it('one name a type under the player\'s id, read back; anything else is no avatar\'s', () => {
    expect(avatarPath(UID, 'webp')).toBe(`${UID}/avatar.webp`);
    expect(avatarPaths(UID)).toEqual([`${UID}/avatar.webp`, `${UID}/avatar.jpg`]);
    for (const p of avatarPaths(UID)) expect(avatarPath(avatarOfPath(p)!.userId, avatarOfPath(p)!.ext)).toBe(p);
    for (const p of [
      `${UID}/avatar.png`,
      `${UID}/other.webp`,
      `${UID}/avatar.webp.png`,
      `../${UID}/avatar.webp`,
      `${UID}/../avatar.webp`,
      `x/${UID}/avatar.webp`,
      `${UID.toUpperCase()}/avatar.webp`,
      `${UID}/avatar.jpeg`,
      'avatar.webp',
      '',
    ]) {
      expect(avatarOfPath(p), p).toBeNull();
    }
  });
});

describe('storageAvatarUrl and isStorageAvatar', () => {
  it('the public URL of the file under the project\'s origin, ?v= its upload time', () => {
    const url = storageAvatarUrl(ORIGIN, UID, 'webp', 1764849600123);
    expect(url).toBe(`${ORIGIN}/storage/v1/object/public/avatars/${UID}/avatar.webp?v=1764849600123`);
    expect(isStorageAvatar(url, ORIGIN)).toBe(true);
    expect(isStorageAvatar(storageAvatarUrl(ORIGIN, UID, 'jpg', 1), ORIGIN)).toBe(true);
    // The origin as configured, with a trailing slash.
    expect(isStorageAvatar(url, `${ORIGIN}/`)).toBe(true);
  });

  it('refuses another host, another path, another type, a non-uuid, and anything after the version', () => {
    const good = `${ORIGIN}/storage/v1/object/public/avatars/${UID}/avatar.webp?v=1`;
    expect(isStorageAvatar(good, null)).toBe(false);
    expect(isStorageAvatar(good, 'https://zzzzzzzzzzzzzzzzzzzz.supabase.co')).toBe(false);
    expect(isStorageAvatar(good, 'not a url')).toBe(false);
    for (const url of [
      good.replace(ORIGIN, 'https://zzzzzzzzzzzzzzzzzzzz.supabase.co'),
      good.replace(ORIGIN, 'http://abcdefghijklmnopqrst.supabase.co'),
      good.replace(ORIGIN, `${ORIGIN}.evil.com`),
      good.replace('https://', 'https://user@'),
      good.replace('.supabase.co', '.supabase.co:444'),
      good.replace('avatar.webp', 'avatar.png'),
      good.replace('avatar.webp', 'other.webp'),
      good.replace('/avatars/', '/other/'),
      good.replace(UID, 'not-a-uuid'),
      good.replace(UID, UID.toUpperCase()),
      good.replace(UID, `${UID}/..`),
      `${good}&x`,
      `${good}#x`,
      good.replace('?v=1', '?v=1x'),
      good.replace('?v=1', '?v='),
      good.replace('?v=1', '?v=1234567890123456'),
      good.replace('?v=1', ''),
      good.replace('?v=1', '?w=1'),
      ` ${good}`,
      `${good}\n`,
    ]) {
      expect(isStorageAvatar(url, ORIGIN), url).toBe(false);
    }
  });

  it('storageAvatarPath takes only the exact raw URL', () => {
    expect(storageAvatarPath(`${ORIGIN}/storage/v1/object/public/avatars/${UID}/avatar.webp?v=1`, ORIGIN)).toBe(`${UID}/avatar.webp`);
    expect(storageAvatarPath(storageAvatarUrl(ORIGIN, UID, 'jpg', 1764849600123), ORIGIN)).toBe(`${UID}/avatar.jpg`);
    // The report's crafted URLs: each one's parsed path is the bucket's, and none is taken.
    const crafted = [
      `https://cdn.discordapp.com/storage/v1/object/public/x/../avatars/${UID}/avatar.webp`,
      `https://cdn.discordapp.com/storage/v1/object/public/x/%2e%2e/avatars/${UID}/avatar.webp`,
      `https://cdn.discordapp.com/storage/v1/object/public/x\\..\\avatars/${UID}/avatar.webp`,
      `https://cdn.discordapp.com/storage/v1/object/public/x/.\t./avatars/${UID}/avatar.webp`,
    ];
    for (const url of crafted) expect(new URL(url).pathname, url).toBe(`/storage/v1/object/public/avatars/${UID}/avatar.webp`);
    for (const url of [
      ...crafted,
      `${ORIGIN}/storage/v1/object/public/x/../avatars/${UID}/avatar.webp?v=1`,
      `https://tsrqponmlkjihgfedcba.supabase.co/storage/v1/object/public/avatars/${UID}/avatar.webp?v=1`,
      `${ORIGIN}/storage/v1/object/public/avatars/${UID}/avatar.webp`,
      `${ORIGIN}/storage/v1/object/public/avatars/${UID}/avatar.webp?v=1&x=2`,
      `${ORIGIN}/storage/v1/object/public/avatars/${UID.toUpperCase()}/avatar.webp?v=1`,
      null,
    ]) {
      expect(storageAvatarPath(url, ORIGIN), String(url)).toBeNull();
    }
    expect(storageAvatarPath(`${ORIGIN}/storage/v1/object/public/avatars/${UID}/avatar.webp?v=1`, null)).toBeNull();
  });
});

describe('encodeAvatar', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('asks the browser for JPEG, never WebP, on a cleared #1b2230 square', async () => {
    const calls: string[] = [];
    class Canvas {
      constructor(readonly width: number, readonly height: number) {}
      getContext() {
        return {
          set fillStyle(v: string) { calls.push(`fillStyle ${v}`); },
          fillRect: (x: number, y: number, w: number, h: number) => calls.push(`fillRect ${x} ${y} ${w} ${h}`),
          drawImage: (...a: number[]) => calls.push(`drawImage ${a.slice(1).join(' ')}`),
        };
      }
      async convertToBlob({ type }: { type: string }) {
        calls.push(`convert ${type}`);
        return new Blob([new Uint8Array([1])], { type });
      }
    }
    vi.stubGlobal('createImageBitmap', async () => ({ width: 400, height: 300, close() {} }));
    vi.stubGlobal('OffscreenCanvas', Canvas);
    expect(await encodeAvatar(blob(pngOf(400, 300), 'image/png'))).toEqual(new Uint8Array([1]));
    expect(calls).toEqual(['fillStyle #1b2230', 'fillRect 0 0 256 256', 'drawImage 50 0 300 300 0 0 256 256', 'convert image/jpeg']);
  });
});

describe('avatarResOf', () => {
  const urlOf = (b: unknown) => (typeof b === 'object' && b !== null && typeof (b as { url?: unknown }).url === 'string' ? (b as { url: string }).url : null);

  it('the route\'s answer as a call\'s', () => {
    expect(avatarResOf(200, { url: 'u' }, urlOf)).toEqual({ ok: true, data: 'u' });
    expect(avatarResOf(200, { nope: 1 }, urlOf)).toEqual({ ok: false, error: 'failed' });
    expect(avatarResOf(400, { error: 'invalid' }, urlOf)).toEqual({ ok: false, error: 'invalid' });
    expect(avatarResOf(413, { error: 'too_large' }, urlOf)).toEqual({ ok: false, error: 'too_large' });
    expect(avatarResOf(429, { error: 'too_fast' }, urlOf)).toEqual({ ok: false, error: 'too_fast' });
    for (const [status, body] of [
      [401, { error: 'unauthorised' }],
      [403, { error: 'refused' }],
      [500, { error: 'failed' }],
      [502, null],
    ] as const) {
      expect(avatarResOf(status, body, urlOf)).toEqual({ ok: false, error: 'failed' });
    }
  });
});
