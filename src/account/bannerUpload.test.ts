import { describe, expect, it } from 'vitest';
import { BANNER_BYTES_MAX, bannerFileOf, bannerOfPath, bannerPath, bannerPaths, bannerResOf, checkBanner } from './bannerUpload';
import { decodes, jpegOf, pngOf, webpOf } from './testing';

// The header rules themselves (bannerRule, imageInfo) are tested with the server's core, in
// src/server/banner.test.ts; here the client's check around them, and the paths.

const UID = '0b8f1c2e-1d2a-4c3b-9e8f-0123456789ab';
const blob = (b: Uint8Array | string, type = '') => new Blob([typeof b === 'string' ? b : new Uint8Array(b)], { type });

describe('checkBanner', () => {
  it('takes png, jpeg and webp by their bytes and headers, whatever the declared type says', async () => {
    for (const [b, ext, type] of [
      [pngOf(1500, 500), 'png', 'image/png'],
      [jpegOf(1500, 500), 'jpg', 'image/jpeg'],
      [webpOf(1500, 500), 'webp', 'image/webp'],
    ] as const) {
      expect(await checkBanner(new File([new Uint8Array(b)], 'x.gif', { type: 'image/gif' }), decodes(true))).toEqual({ ext, type, bytes: b });
    }
  });

  it('refuses what the header rule refuses, and an image that does not decode', async () => {
    expect(await checkBanner(blob('GIF89a\x01\x00\x01\x00', 'image/png'), decodes(true))).toBe('invalid');
    expect(await checkBanner(blob('<svg xmlns="http://www.w3.org/2000/svg"/>', 'image/png'), decodes(true))).toBe('invalid');
    expect(await checkBanner(blob(pngOf(3001, 10)), decodes(true))).toBe('too_large');
    expect(await checkBanner(blob(pngOf(10, 10)), decodes(false))).toBe('invalid');
    expect(await checkBanner(blob(new Uint8Array(0)), decodes(true))).toBe('invalid');
    expect(await checkBanner(null, decodes(true))).toBe('invalid');
  });

  it('a file past the limit is too large before its bytes are read', async () => {
    const big = blob(pngOf(10, 10, undefined, BANNER_BYTES_MAX + 1));
    let read = false;
    Object.defineProperty(big, 'arrayBuffer', { value: () => ((read = true), Promise.reject(new Error('read'))) });
    expect(await checkBanner(big, decodes(true))).toBe('too_large');
    expect(read).toBe(false);
  });

  it('outside a browser (no createImageBitmap) the header rule stands alone', async () => {
    expect(typeof createImageBitmap).toBe('undefined');
    expect(await checkBanner(blob(webpOf(800, 200)))).toMatchObject({ ext: 'webp' });
  });
});

describe('bannerResOf', () => {
  it('the route\'s answer as a call\'s', () => {
    expect(bannerResOf(200, { ext: 'png', v: 5 }, bannerFileOf)).toEqual({ ok: true, data: { ext: 'png', v: 5 } });
    expect(bannerResOf(200, { ext: 'gif', v: 5 }, bannerFileOf)).toEqual({ ok: false, error: 'failed' });
    expect(bannerResOf(400, { error: 'invalid' }, bannerFileOf)).toEqual({ ok: false, error: 'invalid' });
    expect(bannerResOf(400, { error: 'too_large' }, bannerFileOf)).toEqual({ ok: false, error: 'too_large' });
    expect(bannerResOf(413, { error: 'too_large' }, bannerFileOf)).toEqual({ ok: false, error: 'too_large' });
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
