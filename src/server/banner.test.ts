import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { BANNER_BYTES_MAX, bannerRule, imageInfo } from '../account/bannerUpload';
import { fakeDeps, FakeServerStore } from '../account/fake/server';
import { emptyState, type FakeState } from '../account/fake/state';
import { apngOf, jpegOf, pngOf, webpOf, webpXOf } from '../account/testing';
import { BANNER_DAY_MAX, BANNER_GAP_MS, handleBanner, handleBannerDelete } from './banner';
import type { ServerDeps } from './store';

const bytes = (...xs: (number | string | Uint8Array)[]) =>
  new Uint8Array(xs.flatMap((x) => (typeof x === 'string' ? [...x].map((c) => c.charCodeAt(0)) : typeof x === 'number' ? [x] : [...x])));
const le32 = (n: number) => [n & 0xff, (n >>> 8) & 0xff, (n >>> 16) & 0xff, n >>> 24];
/** A lossy WebP's header: a key frame of `w` × `h`. */
const vp8 = (w: number, h: number, keyFrame = true) => bytes('RIFF', ...le32(30), 'WEBPVP8 ', ...le32(10), keyFrame ? 0x10 : 0x11, 0, 0, 0x9d, 0x01, 0x2a, w & 0xff, w >> 8, h & 0xff, h >> 8);
const vp8x = (w: number, h: number) => webpXOf(w, h);
/** Every strict prefix of `b`: a truncated file. */
const prefixes = (b: Uint8Array) => Array.from({ length: b.length }, (_, n) => b.subarray(0, n));

describe('imageInfo: the type by its first bytes, the size from its own header', () => {
  it('png: the IHDR chunk first, then the chunks to the first IDAT', () => {
    expect(imageInfo(pngOf(1500, 500))).toEqual({ ext: 'png', width: 1500, height: 500, animated: false });
    const png = pngOf(20, 10);
    // IHDR not first, of another length, or cut short.
    const notFirst = png.slice();
    notFirst.set(bytes('IDAT'), 12);
    expect(imageInfo(notFirst)).toBeNull();
    const longer = png.slice();
    longer[11] = 14;
    expect(imageInfo(longer)).toBeNull();
    // Cut before IDAT's chunk header: no IDAT seen, cut short.
    for (const p of prefixes(png.subarray(0, 41))) expect(imageInfo(p), `png cut at ${p.length}`).toBeNull();
    expect(imageInfo(png.subarray(0, 41))).toEqual({ ext: 'png', width: 20, height: 10, animated: false });
    // IEND before any IDAT, or a chunk that runs past the end.
    expect(imageInfo(bytes(png.subarray(0, 33), 0, 0, 0, 0, 'IEND', 0xae, 0x42, 0x60, 0x82))).toBeNull();
    expect(imageInfo(bytes(png.subarray(0, 33), 0x7f, 0, 0, 0, 'tEXt'))).toBeNull();
  });

  it('animation: an acTL chunk before IDAT (APNG) and the VP8X animation flag', () => {
    expect(imageInfo(apngOf(20, 10))).toMatchObject({ ext: 'png', animated: true });
    // After IDAT an acTL is no animation control a decoder reads.
    expect(imageInfo(apngOf(20, 10, true))).toMatchObject({ ext: 'png', animated: false });
    expect(imageInfo(webpXOf(20, 10, true))).toMatchObject({ ext: 'webp', animated: true });
    expect(imageInfo(webpXOf(20, 10))).toMatchObject({ ext: 'webp', animated: false });
    // Other VP8X flags (ICC, alpha, EXIF, XMP) are no animation.
    const flags = webpXOf(20, 10);
    flags[20] = 0x3c;
    expect(imageInfo(flags)).toMatchObject({ animated: false });
  });

  it('jpeg: the first start of frame, past other segments and fill bytes; not a table or the scan', () => {
    expect(imageInfo(jpegOf(1500, 500))).toEqual({ ext: 'jpg', width: 1500, height: 500, animated: false });
    const exif = bytes(0xff, 0xe1, 0x00, 0x08, 'Exif', 0, 0);
    // A huffman table (C4), restarts and fill bytes come before the frame.
    const dht = bytes(0xff, 0xc4, 0x00, 0x03, 0x00);
    const fill = bytes(0xff, 0xff, 0xff, 0xfe, 0x00, 0x04, 0x61, 0x62);
    expect(imageInfo(jpegOf(640, 200, [exif, dht, fill, bytes(0xff, 0xd0)]))).toMatchObject({ ext: 'jpg', width: 640, height: 200 });
    // Progressive (SOF2).
    const progressive = jpegOf(300, 100);
    progressive[progressive.indexOf(0xc0, 18)] = 0xc2;
    expect(imageInfo(progressive)).toMatchObject({ ext: 'jpg', width: 300, height: 100 });
    // The scan or the end before any frame; a segment too short; a byte where a marker should be.
    expect(imageInfo(bytes(0xff, 0xd8, 0xff, 0xda, 0x00, 0x02, 0xff, 0xd9))).toBeNull();
    expect(imageInfo(bytes(0xff, 0xd8, 0xff, 0xd9))).toBeNull();
    expect(imageInfo(bytes(0xff, 0xd8, 0xff, 0xe0, 0x00, 0x01, 0xff, 0xc0))).toBeNull();
    expect(imageInfo(bytes(0xff, 0xd8, 0xff, 0xe0, 0x00, 0x02, 0x41, 0xff, 0xc0))).toBeNull();
    // A segment that claims to run past the end.
    expect(imageInfo(bytes(0xff, 0xd8, 0xff, 0xe0, 0x7f, 0xff, 0, 0))).toBeNull();
    const full = jpegOf(1500, 500);
    const frameEnd = full.indexOf(0xc0, 18) + 8;
    for (const p of prefixes(full.subarray(0, frameEnd))) expect(imageInfo(p), `jpeg cut at ${p.length}`).toBeNull();
  });

  it('webp: lossless (VP8L), lossy key frames (VP8) and extended (VP8X); nothing else first', () => {
    expect(imageInfo(webpOf(1500, 500))).toEqual({ ext: 'webp', width: 1500, height: 500, animated: false });
    expect(imageInfo(vp8(1200, 400))).toEqual({ ext: 'webp', width: 1200, height: 400, animated: false });
    expect(imageInfo(vp8x(3000, 1000))).toEqual({ ext: 'webp', width: 3000, height: 1000, animated: false });
    // An inter frame, a VP8 without its start code, a VP8L of another signature or version, another chunk first.
    expect(imageInfo(vp8(1200, 400, false))).toBeNull();
    const noStart = vp8(10, 10);
    noStart[23] = 0;
    expect(imageInfo(noStart)).toBeNull();
    const sig = webpOf(10, 10);
    sig[20] = 0x2e;
    expect(imageInfo(sig)).toBeNull();
    const version = webpOf(10, 10);
    version[24] |= 0x20;
    expect(imageInfo(version)).toBeNull();
    const alph = webpOf(10, 10);
    alph.set(bytes('ALPH'), 12);
    expect(imageInfo(alph)).toBeNull();
    for (const b of [webpOf(10, 10).subarray(0, 25), vp8(10, 10), vp8x(10, 10)]) {
      for (const p of prefixes(b)) expect(imageInfo(p), `webp cut at ${p.length}`).toBeNull();
    }
  });

  it('svg, gif, bmp and html are none of the three', () => {
    for (const b of [
      bytes('<svg xmlns="http://www.w3.org/2000/svg" width="10" height="10"/>'),
      bytes('<?xml version="1.0"?><svg/>'),
      bytes('GIF89a', 0x10, 0, 0x10, 0, 0, 0, 0),
      bytes('GIF87a', 1, 0, 1, 0, 0, 0, 0),
      bytes('BM', 0, 0, 0, 0, 0, 0, 0, 0, 54, 0, 0, 0),
      bytes('<!doctype html><script>alert(1)</script>'),
      bytes('RIFF', 0, 0, 0, 0, 'WAVEfmt '),
    ]) {
      expect(imageInfo(b)).toBeNull();
    }
  });

  it('polyglots: only a file that starts as one of the three, with its header whole, passes, as that type', () => {
    // An image header behind other bytes is no image.
    expect(imageInfo(bytes('<svg>', pngOf(10, 10)))).toBeNull();
    expect(imageInfo(bytes('GIF89a', 1, 0, 1, 0, 0, 0, 0, pngOf(10, 10)))).toBeNull();
    // A signature followed by markup and no header.
    expect(imageInfo(bytes(0x89, 'PNG', 0x0d, 0x0a, 0x1a, 0x0a, '<svg onload="alert(1)">'))).toBeNull();
    expect(imageInfo(bytes(0xff, 0xd8, 0xff, '<script>alert(1)</script>'))).toBeNull();
    expect(imageInfo(bytes('RIFF', 0, 0, 0, 0, 'WEBP<html><script>alert(1)</script>'))).toBeNull();
    // A whole PNG with markup after it is a PNG, and is stored as image/png alone.
    const tail = bytes(pngOf(10, 10), '<html><script>alert(1)</script></html>');
    expect(bannerRule(tail)).toMatchObject({ ext: 'png', type: 'image/png' });
  });
});

describe('bannerRule', () => {
  it(`holds an image to ${BANNER_BYTES_MAX} bytes and 1500 × 500 pixels, to at least 1 × 1, and to one frame`, () => {
    expect(bannerRule(pngOf(1500, 500))).toMatchObject({ ext: 'png' });
    expect(bannerRule(pngOf(1501, 500))).toBe('too_large');
    expect(bannerRule(pngOf(1500, 501))).toBe('too_large');
    expect(bannerRule(vp8x(16_000_000, 1))).toBe('too_large');
    const huge = pngOf(10, 10);
    huge.set([0xff, 0xff, 0xff, 0xff], 16);
    expect(bannerRule(huge)).toBe('too_large');
    expect(bannerRule(pngOf(0, 10))).toBe('invalid');
    expect(bannerRule(jpegOf(10, 0))).toBe('invalid');
    // pngOf pads to 12 bytes past minBytes (its padding chunk's frame): exactly the limit.
    const atLimit = pngOf(10, 10, undefined, BANNER_BYTES_MAX - 12);
    expect(atLimit.length).toBe(BANNER_BYTES_MAX);
    expect(bannerRule(atLimit)).toMatchObject({ ext: 'png' });
    expect(bannerRule(pngOf(10, 10, undefined, BANNER_BYTES_MAX - 11))).toBe('too_large');
    expect(bannerRule(new Uint8Array(0))).toBe('invalid');
    expect(bannerRule(apngOf(20, 10))).toBe('invalid');
    expect(bannerRule(webpXOf(20, 10, true))).toBe('invalid');
    expect(bannerRule(webpXOf(20, 10))).toMatchObject({ ext: 'webp' });
  });
});

const ME = '00000000-0000-4000-8000-000000000001';
const NOW = Date.parse('2026-12-04T12:00:00.000Z');

describe('handleBanner and handleBannerDelete', () => {
  let state: FakeState;
  let deps: ServerDeps;
  const me = () => state.profiles.find((p) => p.id === ME)!;
  const stored = () => Object.keys(state.banners).sort();
  /** Moves the fake's clock (which the slot is kept on) past the slot. */
  const wait = (ms = BANNER_GAP_MS) => void (state = { ...state, skewMs: state.skewMs + ms });

  // The fake's clock is Date.now() + skewMs: pinned, so only wait() moves it (a slow machine's real
  // milliseconds never slip a check past the slot's end).
  afterEach(() => {
    vi.useRealTimers();
  });

  beforeEach(async () => {
    vi.useFakeTimers({ now: NOW, toFake: ['Date'] });
    state = emptyState();
    state.users.push({ id: ME, avatarUrl: null });
    state.profiles.push({
      id: ME,
      handle: 'me',
      avatarUrl: null,
      bio: '',
      country: null,
      socials: {},
      setup: null,
      finder: null,
      bannerChoice: 'custom',
      createdAt: new Date(NOW).toISOString(),
      showSetup: true,
      showFinder: true,
      handleChangedAt: null,
      banned: false,
    });
    const base = await fakeDeps(
      () => state,
      (s) => void (state = s),
    );
    deps = { ...base, now: () => NOW };
  });

  it('stores the image at the player\'s name for its sniffed type, stamps the profile, and answers the file', async () => {
    const png = pngOf(1500, 500);
    expect(await handleBanner(deps, ME, png)).toEqual({ status: 200, body: { ext: 'png', v: NOW } });
    expect(stored()).toEqual([`${ME}/banner.png`]);
    expect(state.banners[`${ME}/banner.png`].type).toBe('image/png');
    expect(Buffer.from(state.banners[`${ME}/banner.png`].data, 'base64')).toEqual(Buffer.from(png));
    expect(me().bannerStamp).toEqual({ ext: 'png', v: NOW });

    // Replaced by another type: one file a player, the stamp moved.
    wait();
    deps = { ...deps, now: () => NOW + 5000 };
    expect(await handleBanner(deps, ME, jpegOf(800, 200))).toEqual({ status: 200, body: { ext: 'jpg', v: NOW + 5000 } });
    expect(stored()).toEqual([`${ME}/banner.jpg`]);
    expect(state.banners[`${ME}/banner.jpg`].type).toBe('image/jpeg');
    expect(me().bannerStamp).toEqual({ ext: 'jpg', v: NOW + 5000 });
  });

  it('refuses no player, no handle, a banned player and a hidden banner before reading the image', async () => {
    const png = pngOf(10, 10);
    expect(await handleBanner(deps, null, png)).toEqual({ status: 401, body: { error: 'unauthorised' } });
    expect(await handleBanner(deps, 'nobody', png)).toEqual({ status: 401, body: { error: 'unauthorised' } });
    for (const over of [{ banned: true }, { bannerHidden: true }]) {
      state.profiles = [{ ...me(), ...over }];
      expect(await handleBanner(deps, ME, png)).toEqual({ status: 403, body: { error: 'refused' } });
    }
    state.profiles = [];
    expect(await handleBanner(deps, ME, new Uint8Array(0))).toEqual({ status: 403, body: { error: 'refused' } });
    expect(stored()).toEqual([]);
  });

  it('refuses what the rule refuses: 400 invalid or too large (pixels), 413 too large (bytes)', async () => {
    expect(await handleBanner(deps, ME, bytes('GIF89a', 1, 0, 1, 0, 0, 0, 0))).toEqual({ status: 400, body: { error: 'invalid' } });
    expect(await handleBanner(deps, ME, bytes('<svg xmlns="http://www.w3.org/2000/svg"/>'))).toEqual({ status: 400, body: { error: 'invalid' } });
    expect(await handleBanner(deps, ME, pngOf(10, 10).subarray(0, 30))).toEqual({ status: 400, body: { error: 'invalid' } });
    expect(await handleBanner(deps, ME, pngOf(1501, 10))).toEqual({ status: 400, body: { error: 'too_large' } });
    expect(await handleBanner(deps, ME, apngOf(20, 10))).toEqual({ status: 400, body: { error: 'invalid' } });
    expect(await handleBanner(deps, ME, webpXOf(20, 10, true))).toEqual({ status: 400, body: { error: 'invalid' } });
    expect(await handleBanner(deps, ME, pngOf(10, 10, undefined, BANNER_BYTES_MAX + 1))).toEqual({ status: 413, body: { error: 'too_large' } });
    expect(stored()).toEqual([]);
    expect(me().bannerStamp).toBeUndefined();
    // A refused upload takes no slot.
    expect(me().bannerBusyUntil).toBeUndefined();
    expect((await handleBanner(deps, ME, pngOf(10, 10))).status).toBe(200);
  });

  it('a write or removal that fails answers 500 and leaves the stamp as it was', async () => {
    await handleBanner(deps, ME, pngOf(10, 10));
    class Failing extends FakeServerStore {
      fail: 'put' | 'remove' = 'put';
      override async putBanner(path: string, b: Uint8Array, type: string) {
        return this.fail === 'put' ? false : super.putBanner(path, b, type);
      }
      override async removeBanners(paths: readonly string[]) {
        return this.fail === 'remove' ? [] : super.removeBanners(paths);
      }
    }
    const store = new Failing(
      () => state,
      (s) => void (state = s),
    );
    const failing = { ...deps, store, now: () => NOW + 1000 };
    wait();
    expect(await handleBanner(failing, ME, webpOf(10, 10))).toEqual({ status: 500, body: { error: 'failed' } });
    store.fail = 'remove';
    wait();
    expect(await handleBanner(failing, ME, webpOf(10, 10))).toEqual({ status: 500, body: { error: 'failed' } });
    expect(me().bannerStamp).toEqual({ ext: 'png', v: NOW });
    wait();
    expect(await handleBannerDelete(failing, ME)).toEqual({ status: 500, body: { error: 'failed' } });
    // The stamp goes first, so it shows no more even then.
    expect(me().bannerStamp).toBeNull();
  });

  it('delete removes every name and the stamp; none stored is no error; signed out is refused', async () => {
    await handleBanner(deps, ME, pngOf(10, 10));
    expect(await handleBannerDelete(deps, null)).toEqual({ status: 401, body: { error: 'unauthorised' } });
    wait();
    expect(await handleBannerDelete(deps, ME)).toEqual({ status: 200, body: { removed: true } });
    expect(stored()).toEqual([]);
    expect(me().bannerStamp).toBeNull();
    wait();
    expect(await handleBannerDelete(deps, ME)).toEqual({ status: 200, body: { removed: true } });
  });

  it(`rate limit: one upload every ${BANNER_GAP_MS / 1000} s; a removal holds the slot too, so the two never overlap`, async () => {
    expect((await handleBanner(deps, ME, pngOf(10, 10))).status).toBe(200);
    // Within the slot: neither another upload nor a removal (which could race the upload).
    expect(await handleBanner(deps, ME, jpegOf(10, 10))).toEqual({ status: 429, body: { error: 'too_fast' } });
    expect(await handleBannerDelete(deps, ME)).toEqual({ status: 429, body: { error: 'too_fast' } });
    expect(stored()).toEqual([`${ME}/banner.png`]);
    wait(BANNER_GAP_MS - 1);
    expect((await handleBanner(deps, ME, jpegOf(10, 10))).status).toBe(429);
    wait(1);
    expect(await handleBannerDelete(deps, ME)).toEqual({ status: 200, body: { removed: true } });
    // The removal held the slot: an upload waits it out too.
    expect((await handleBanner(deps, ME, jpegOf(10, 10))).status).toBe(429);
    wait();
    expect((await handleBanner(deps, ME, jpegOf(10, 10))).status).toBe(200);
  });

  it(`rate limit: ${BANNER_DAY_MAX} uploads a UTC day; removals neither count nor reset it; the next day starts over`, async () => {
    // Start a UTC day afresh.
    const midnight = Date.parse('2026-12-05T00:00:00.000Z');
    state = { ...state, skewMs: midnight - Date.now() + 1000 };
    for (let i = 0; i < BANNER_DAY_MAX; i++) {
      expect((await handleBanner(deps, ME, pngOf(10, 10))).status, `upload ${i + 1}`).toBe(200);
      wait();
      if (i === 5) {
        expect((await handleBannerDelete(deps, ME)).status).toBe(200);
        wait();
      }
    }
    expect(me().bannerDayCount).toBe(BANNER_DAY_MAX);
    expect(await handleBanner(deps, ME, pngOf(10, 10))).toEqual({ status: 429, body: { error: 'too_fast' } });
    // A removal is still allowed, and changes nothing of the count.
    expect((await handleBannerDelete(deps, ME)).status).toBe(200);
    wait();
    expect((await handleBanner(deps, ME, pngOf(10, 10))).status).toBe(429);
    expect(me().bannerDayCount).toBe(BANNER_DAY_MAX);
    // The next UTC day.
    state = { ...state, skewMs: midnight + 86_400_000 - Date.now() + 1000 };
    expect((await handleBanner(deps, ME, pngOf(10, 10))).status).toBe(200);
    expect([me().bannerDay, me().bannerDayCount]).toEqual(['2026-12-06', 1]);
  });
});
