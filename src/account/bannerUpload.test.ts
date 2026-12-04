import { describe, expect, it } from 'vitest';
import {
  BANNER_BYTES_MAX,
  ORIGINAL_BYTES_MAX,
  bannerFileOf,
  bannerOfPath,
  bannerPath,
  bannerPaths,
  bannerResOf,
  checkBanner,
  encodeSize,
  originalRule,
} from './bannerUpload';
import { apngOf, encodesTo, jpegOf, pngOf, webpOf, webpXOf } from './testing';

// The server's rule itself (bannerRule, imageInfo) is tested with the server's core, in
// src/server/banner.test.ts; here the client's check around it, and the paths.

const UID = '0b8f1c2e-1d2a-4c3b-9e8f-0123456789ab';
const blob = (b: Uint8Array | string, type = '') => new Blob([typeof b === 'string' ? b : new Uint8Array(b)], { type });

describe('checkBanner', () => {
  it('checks the player\'s file by its bytes, then sends what the re-encoding gives, held to the server\'s rule', async () => {
    const encoded = webpOf(1500, 500);
    let given: Blob | null = null;
    const encode = async (b: Blob) => ((given = b), encoded);
    // A JPEG twice the server's size, typed as something else: taken, and sent as the WebP.
    const original = jpegOf(3000, 1000);
    expect(await checkBanner(new File([new Uint8Array(original)], 'x.gif', { type: 'image/gif' }), encode)).toEqual({ ext: 'webp', type: 'image/webp', bytes: encoded });
    expect(given!.type).toBe('image/jpeg');
    expect(new Uint8Array(await given!.arrayBuffer())).toEqual(original);
  });

  it('the player\'s file: no png, jpeg or webp by its bytes is invalid; past 1 MiB or 3000 × 1000 too large; an animation is fine (one frame is kept)', async () => {
    const encode = encodesTo(webpOf(10, 10));
    expect(await checkBanner(blob('GIF89a\x01\x00\x01\x00', 'image/png'), encode)).toBe('invalid');
    expect(await checkBanner(blob('<svg xmlns="http://www.w3.org/2000/svg"/>', 'image/png'), encode)).toBe('invalid');
    expect(await checkBanner(blob(new Uint8Array(0)), encode)).toBe('invalid');
    expect(await checkBanner(null, encode)).toBe('invalid');
    expect(await checkBanner(blob(pngOf(3001, 10)), encode)).toBe('too_large');
    expect(await checkBanner(blob(jpegOf(10, 1001)), encode)).toBe('too_large');
    expect(originalRule(webpXOf(1000, 300, true))).toMatchObject({ ext: 'webp' });
    expect(originalRule(apngOf(100, 30))).toMatchObject({ ext: 'png' });
    expect(await checkBanner(blob(apngOf(100, 30)), encode)).toMatchObject({ ext: 'webp' });
  });

  it('what does not decode is invalid; a re-encoding the server would refuse is refused here first', async () => {
    expect(await checkBanner(blob(pngOf(10, 10)), encodesTo(null))).toBe('invalid');
    expect(await checkBanner(blob(pngOf(10, 10)), encodesTo(webpOf(1501, 10)))).toBe('too_large');
    expect(await checkBanner(blob(pngOf(10, 10)), encodesTo(pngOf(10, 10, undefined, BANNER_BYTES_MAX)))).toBe('too_large');
  });

  it('a file past 1 MiB is too large before its bytes are read', async () => {
    const big = blob(pngOf(10, 10, undefined, ORIGINAL_BYTES_MAX));
    let read = false;
    Object.defineProperty(big, 'arrayBuffer', { value: () => ((read = true), Promise.reject(new Error('read'))) });
    expect(await checkBanner(big, encodesTo(webpOf(10, 10)))).toBe('too_large');
    expect(read).toBe(false);
  });

  it('outside a browser (no createImageBitmap) the file goes as it is, to the server\'s rule', async () => {
    expect(typeof createImageBitmap).toBe('undefined');
    expect(await checkBanner(blob(webpOf(800, 200)))).toMatchObject({ ext: 'webp', bytes: webpOf(800, 200) });
    expect(await checkBanner(blob(jpegOf(3000, 1000)))).toBe('too_large');
  });

  it('the re-encoding scales down to fit 1500 × 500, its aspect kept, and never up', () => {
    expect(encodeSize(3000, 1000)).toEqual({ width: 1500, height: 500 });
    expect(encodeSize(3000, 500)).toEqual({ width: 1500, height: 250 });
    expect(encodeSize(1000, 1000)).toEqual({ width: 500, height: 500 });
    expect(encodeSize(800, 200)).toEqual({ width: 800, height: 200 });
    expect(encodeSize(3000, 1)).toEqual({ width: 1500, height: 1 });
  });
});

describe('bannerResOf', () => {
  it('the route\'s answer as a call\'s', () => {
    expect(bannerResOf(200, { ext: 'png', v: 5 }, bannerFileOf)).toEqual({ ok: true, data: { ext: 'png', v: 5 } });
    expect(bannerResOf(200, { ext: 'gif', v: 5 }, bannerFileOf)).toEqual({ ok: false, error: 'failed' });
    expect(bannerResOf(400, { error: 'invalid' }, bannerFileOf)).toEqual({ ok: false, error: 'invalid' });
    expect(bannerResOf(400, { error: 'too_large' }, bannerFileOf)).toEqual({ ok: false, error: 'too_large' });
    expect(bannerResOf(413, { error: 'too_large' }, bannerFileOf)).toEqual({ ok: false, error: 'too_large' });
    expect(bannerResOf(429, { error: 'too_fast' }, bannerFileOf)).toEqual({ ok: false, error: 'too_fast' });
    for (const [status, body] of [
      [401, { error: 'unauthorised' }],
      [403, { error: 'refused' }],
      [500, { error: 'failed' }],
      [503, { error: 'unconfigured' }],
      [502, null],
    ] as const) {
      expect(bannerResOf(status, body, bannerFileOf)).toEqual({ ok: false, error: 'failed' });
    }
  });
});

describe('paths and files', () => {
  it('a path is the player id and one known extension', () => {
    expect(bannerPath(UID, 'webp')).toBe(`${UID}/banner.webp`);
    expect(bannerPaths(UID)).toEqual([`${UID}/banner.png`, `${UID}/banner.jpg`, `${UID}/banner.webp`]);
    expect(bannerOfPath(`${UID}/banner.jpg`)).toEqual({ userId: UID, ext: 'jpg' });
    for (const p of [`${UID}/banner.gif`, `${UID}/x/banner.png`, `${UID}/banner.png.svg`, `x/banner.png`, `${UID.toUpperCase()}/banner.png`]) expect(bannerOfPath(p)).toBeNull();
  });

  it('a stored file reads back only with a known extension and a whole-ms time', () => {
    expect(bannerFileOf({ ext: 'png', v: 1764800000123 })).toEqual({ ext: 'png', v: 1764800000123 });
    for (const v of [null, 'png', { ext: 'gif', v: 1 }, { ext: 'png', v: 1.5 }, { ext: 'png', v: -1 }, { ext: 'png', v: '1' }, { ext: '../x', v: 1 }]) expect(bannerFileOf(v)).toBeNull();
  });
});
