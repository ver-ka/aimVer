import { describe, expect, it } from 'vitest';
import {
  BANNER_BYTES_MAX,
  BANNER_ORIGINAL_BYTES_MAX,
  BANNER_EXTS,
  BANNER_TYPES,
  bannerOfPage,
  bannerOfPath,
  bannerOriginalRule,
  bannerPath,
  bannerPaths,
  bannerResOf,
  bannerRule,
  bannerUrlOf,
  checkBanner,
  encodeBannerVia,
  encodeSize,
  storageBannerUrl,
} from './bannerUpload';
import { apngOf, encodesTo, jpegOf, pngOf, webpOf, webpXOf } from './testing';

const UID = '0b8f1c2e-1d2a-4c3b-9e8f-0123456789ab';
const ORIGIN = 'https://abcdefghijklmnopqrst.supabase.co';
const blob = (b: Uint8Array | string, type = '') => new Blob([typeof b === 'string' ? b : new Uint8Array(b)], { type });
const text = (s: string) => new TextEncoder().encode(s);

describe('bannerRule: what the server stores', () => {
  it('a still WebP within 1500 × 500 passes, stored as image/webp', () => {
    const webp = webpOf(1500, 500);
    expect(bannerRule(webp)).toEqual({ ext: 'webp', type: 'image/webp', bytes: webp });
    expect(bannerRule(webpXOf(1200, 400))).toMatchObject({ ext: 'webp', type: BANNER_TYPES.webp });
    expect(bannerRule(webpOf(1, 1))).toMatchObject({ type: 'image/webp' });
  });

  it('a JPEG within 1500 × 500 passes too (a browser that writes no WebP), stored as image/jpeg: the type is the sniffed one', () => {
    const jpeg = jpegOf(1500, 500);
    expect(bannerRule(jpeg)).toEqual({ ext: 'jpg', type: 'image/jpeg', bytes: jpeg });
    expect(bannerRule(jpegOf(1501, 500))).toBe('too_large');
    const big = new Uint8Array(BANNER_BYTES_MAX + 1);
    big.set(jpeg);
    expect(bannerRule(big)).toBe('too_large');
  });

  it('past 1500 × 500 is too large', () => {
    expect(bannerRule(webpOf(1501, 500))).toBe('too_large');
    expect(bannerRule(webpOf(1500, 501))).toBe('too_large');
    expect(bannerRule(webpXOf(16_000_000, 1))).toBe('too_large');
  });

  it(`past ${BANNER_BYTES_MAX} bytes (512 KiB) is too large, before the header is read`, () => {
    expect(bannerRule(webpOf(1500, 500, BANNER_BYTES_MAX))).toMatchObject({ type: 'image/webp' });
    expect(bannerRule(webpOf(1500, 500, BANNER_BYTES_MAX + 1))).toBe('too_large');
    const junk = new Uint8Array(BANNER_BYTES_MAX + 1);
    expect(bannerRule(junk)).toBe('too_large');
  });

  it('an APNG, an animated WebP, a PNG, a GIF, an SVG, a cut header and an empty body are invalid', () => {
    expect(bannerRule(apngOf(20, 10))).toBe('invalid');
    expect(bannerRule(webpXOf(20, 10, true))).toBe('invalid');
    expect(bannerRule(pngOf(20, 10))).toBe('invalid');
    expect(bannerRule(text('GIF89a\x01\x00\x01\x00\x00\x00\x00'))).toBe('invalid');
    expect(bannerRule(text('<svg xmlns="http://www.w3.org/2000/svg" width="10" height="10"/>'))).toBe('invalid');
    expect(bannerRule(webpOf(20, 10).subarray(0, 24))).toBe('invalid');
    expect(bannerRule(new Uint8Array(0))).toBe('invalid');
  });
});

describe('bannerOriginalRule: the player\'s own file, before it is re-encoded', () => {
  it('PNG, JPEG or WebP, animated or not, up to 8 MiB and 6000 pixels a side', () => {
    expect(bannerOriginalRule(pngOf(3000, 1000))).toEqual({ width: 3000, height: 1000 });
    expect(bannerOriginalRule(jpegOf(6000, 2000))).toEqual({ width: 6000, height: 2000 });
    expect(bannerOriginalRule(webpXOf(400, 100, true))).toEqual({ width: 400, height: 100 });
    expect(bannerOriginalRule(apngOf(20, 10))).toEqual({ width: 20, height: 10 });
    expect(bannerOriginalRule(jpegOf(6001, 10))).toBe('too_large');
    expect(bannerOriginalRule(webpOf(10, 6001))).toBe('too_large');
    expect(bannerOriginalRule(webpOf(10, 10, BANNER_ORIGINAL_BYTES_MAX + 1))).toBe('too_large');
    expect(bannerOriginalRule(text('GIF89a\x01\x00\x01\x00\x00\x00\x00'))).toBe('invalid');
    expect(bannerOriginalRule(new Uint8Array(0))).toBe('invalid');
    expect(bannerOriginalRule(jpegOf(10, 0))).toBe('invalid');
  });
});

describe('encodeSize: scaled down to fit 1500 × 500, never up', () => {
  it('keeps the aspect, rounds, and never goes under 1 pixel', () => {
    expect(encodeSize(1500, 500)).toEqual({ width: 1500, height: 500 });
    expect(encodeSize(3000, 1000)).toEqual({ width: 1500, height: 500 });
    expect(encodeSize(6000, 1000)).toEqual({ width: 1500, height: 250 });
    expect(encodeSize(1000, 2000)).toEqual({ width: 250, height: 500 });
    expect(encodeSize(300, 100)).toEqual({ width: 300, height: 100 });
    expect(encodeSize(6000, 1)).toEqual({ width: 1500, height: 1 });
  });
});

describe('encodeBannerVia: a WebP, or a JPEG where the browser writes no WebP', () => {
  it('asks for a WebP first, at encodeSize and BANNER_QUALITY; a JPEG only when that gives none', async () => {
    const asked: string[] = [];
    const webp = webpOf(10, 10);
    const jpeg = jpegOf(10, 10);
    const drawn = (writes: readonly string[]) =>
      (async (_f: Blob, plan: (w: number, h: number) => { width: number; height: number }, quality: number, type: 'image/jpeg' | 'image/webp' = 'image/jpeg') => {
        asked.push(`${type} ${quality} ${JSON.stringify(plan(3000, 1000))}`);
        return writes.includes(type) ? (type === 'image/webp' ? webp : jpeg) : null;
      }) as Parameters<typeof encodeBannerVia>[0];
    expect(await encodeBannerVia(drawn(['image/webp', 'image/jpeg']))(blob('x'))).toBe(webp);
    expect(asked).toEqual([`image/webp 0.85 ${JSON.stringify({ sx: 0, sy: 0, sw: 3000, sh: 1000, width: 1500, height: 500 })}`]);
    asked.length = 0;
    expect(await encodeBannerVia(drawn(['image/jpeg']))(blob('x'))).toBe(jpeg);
    expect(asked.map((a) => a.split(' ')[0])).toEqual(['image/webp', 'image/jpeg']);
    expect(await encodeBannerVia(drawn([]))(blob('x'))).toBeNull();
  });
});

describe('checkBanner: the client\'s check, re-encoding and the server\'s rule again', () => {
  it('re-encodes a file the original rule takes and holds the result to bannerRule', async () => {
    const out = webpOf(1500, 500);
    expect(await checkBanner(blob(pngOf(3000, 1000), 'image/png'), encodesTo(out))).toEqual({ ext: 'webp', type: 'image/webp', bytes: out });
    // A JPEG re-encoding (the fallback) passes as a JPEG; a PNG one, or one that does not decode, is invalid.
    const jpeg = jpegOf(30, 10);
    expect(await checkBanner(blob(pngOf(30, 10)), encodesTo(jpeg))).toEqual({ ext: 'jpg', type: 'image/jpeg', bytes: jpeg });
    expect(await checkBanner(blob(pngOf(30, 10)), encodesTo(pngOf(30, 10)))).toBe('invalid');
    expect(await checkBanner(blob(pngOf(30, 10)), encodesTo(null))).toBe('invalid');
    expect(await checkBanner(blob(pngOf(30, 10)), encodesTo(webpXOf(30, 10, true)))).toBe('invalid');
  });

  it('refuses what is no image, empty, or too large before re-encoding it', async () => {
    let called = 0;
    const encode = async () => {
      called++;
      return webpOf(10, 10);
    };
    expect(await checkBanner('nope', encode)).toBe('invalid');
    expect(await checkBanner(blob(''), encode)).toBe('invalid');
    expect(await checkBanner(blob('not an image'), encode)).toBe('invalid');
    expect(await checkBanner(blob(webpOf(6001, 10)), encode)).toBe('too_large');
    expect(await checkBanner(blob(new Uint8Array(BANNER_ORIGINAL_BYTES_MAX + 1)), encode)).toBe('too_large');
    expect(called).toBe(0);
  });

  it('outside a browser the file goes as it is: a WebP or a JPEG within the limits passes, a PNG does not', async () => {
    expect(await checkBanner(blob(webpOf(1500, 500)))).toMatchObject({ type: 'image/webp' });
    expect(await checkBanner(blob(jpegOf(1500, 500)))).toMatchObject({ ext: 'jpg', type: 'image/jpeg' });
    expect(await checkBanner(blob(pngOf(30, 10)))).toBe('invalid');
  });
});

describe('where a banner is stored and read from', () => {
  it('one name a format, both a player\'s; only those names are a banner\'s', () => {
    expect(BANNER_EXTS).toEqual(['webp', 'jpg']);
    expect(bannerPath(UID, 'webp')).toBe(`${UID}/banner.webp`);
    expect(bannerPath(UID, 'jpg')).toBe(`${UID}/banner.jpg`);
    expect(bannerPaths(UID)).toEqual([`${UID}/banner.webp`, `${UID}/banner.jpg`]);
    expect(bannerOfPath(`${UID}/banner.webp`)).toEqual({ userId: UID, ext: 'webp' });
    expect(bannerOfPath(`${UID}/banner.jpg`)).toEqual({ userId: UID, ext: 'jpg' });
    for (const p of [`${UID}/banner.png`, `${UID}/banner.jpeg`, `${UID}/avatar.webp`, `${UID.toUpperCase()}/banner.webp`, `x/${UID}/banner.webp`, `${UID}/banner.webp?v=1`, 'banner.webp']) {
      expect(bannerOfPath(p), p).toBeNull();
    }
  });

  it('storageBannerUrl: the project\'s origin, the bucket, the path and ?v=', () => {
    expect(storageBannerUrl(ORIGIN, UID, 'webp', 1733313600000)).toBe(`${ORIGIN}/storage/v1/object/public/banners/${UID}/banner.webp?v=1733313600000`);
    expect(storageBannerUrl(`${ORIGIN}/some/path`, UID, 'jpg', 5)).toBe(`${ORIGIN}/storage/v1/object/public/banners/${UID}/banner.jpg?v=5`);
  });

  it('bannerUrlOf: none without an origin, a uuid, a format of the list or a whole stamp', () => {
    expect(bannerUrlOf(ORIGIN, UID, 'jpg', 5)).toBe(storageBannerUrl(ORIGIN, UID, 'jpg', 5));
    expect(bannerUrlOf(null, UID, 'webp', 5)).toBeNull();
    expect(bannerUrlOf(ORIGIN, 'nope', 'webp', 5)).toBeNull();
    expect(bannerUrlOf(ORIGIN, UID, 'png', 5)).toBeNull();
    expect(bannerUrlOf(ORIGIN, UID, null, 5)).toBeNull();
    expect(bannerUrlOf(ORIGIN, UID, 'webp', 1.5)).toBeNull();
  });

  it('bannerOfPage: profile_page\'s banner for this player as a URL; anything else none', () => {
    expect(bannerOfPage(`${UID}/banner.webp?v=1733313600000`, UID, ORIGIN)).toBe(storageBannerUrl(ORIGIN, UID, 'webp', 1733313600000));
    expect(bannerOfPage(`${UID}/banner.jpg?v=7`, UID, ORIGIN)).toBe(storageBannerUrl(ORIGIN, UID, 'jpg', 7));
    const other = '1b8f1c2e-1d2a-4c3b-9e8f-0123456789ab';
    for (const v of [
      null,
      undefined,
      7,
      '',
      `${other}/banner.webp?v=1`,
      `${UID}/banner.png?v=1`,
      `${UID}/banner.jpeg?v=1`,
      `${UID}/banner.gif?v=1`,
      `${other}/banner.jpg?v=1`,
      `${UID}/banner.webp`,
      `${UID}/banner.webp?v=`,
      `${UID}/banner.webp?v=1&x=2`,
      `${UID}/banner.webp?v=1234567890123456`,
      `../${UID}/banner.webp?v=1`,
      `https://evil.example/${UID}/banner.webp?v=1`,
    ]) {
      expect(bannerOfPage(v, UID, ORIGIN), String(v)).toBeNull();
    }
    expect(bannerOfPage(`${UID}/banner.webp?v=1`, UID, null)).toBeNull();
    expect(bannerOfPage(`${UID}/banner.webp?v=1`, UID, 'not a url')).toBeNull();
  });
});

describe('bannerResOf: a banner route\'s answer as a call\'s', () => {
  it('200 the stamp and the stored format; the refusals as themselves; anything else failed', () => {
    expect(bannerResOf(200, { v: 5, ext: 'webp' })).toEqual({ ok: true, data: { v: 5, ext: 'webp' } });
    expect(bannerResOf(200, { v: 5, ext: 'jpg' })).toEqual({ ok: true, data: { v: 5, ext: 'jpg' } });
    expect(bannerResOf(200, { v: 5 })).toEqual({ ok: false, error: 'failed' });
    expect(bannerResOf(200, { v: 5, ext: 'png' })).toEqual({ ok: false, error: 'failed' });
    expect(bannerResOf(200, { v: 'x', ext: 'webp' })).toEqual({ ok: false, error: 'failed' });
    expect(bannerResOf(200, { v: 5, ext: 'webp', error: 'invalid' })).toEqual({ ok: false, error: 'invalid' });
    for (const error of ['invalid', 'too_large', 'too_fast', 'not_supporter'] as const) {
      expect(bannerResOf(400, { error })).toEqual({ ok: false, error });
    }
    expect(bannerResOf(403, { error: 'refused' })).toEqual({ ok: false, error: 'failed' });
    expect(bannerResOf(401, { error: 'unauthorised' })).toEqual({ ok: false, error: 'failed' });
    expect(bannerResOf(500, null)).toEqual({ ok: false, error: 'failed' });
  });
});
