import { afterEach, describe, expect, it, vi } from 'vitest';
import { encodeDrawn, imageInfo } from './image';
import { apngOf, jpegOf, pngOf, webpOf, webpXOf } from './testing';

const blob = (b: Uint8Array | string, type = '') => new Blob([typeof b === 'string' ? b : new Uint8Array(b)], { type });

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
    expect(imageInfo(tail)).toMatchObject({ ext: 'png' });
  });
});

describe('encodeDrawn: the browser\'s re-encoding', () => {
  /** A browser that writes `writes` (and gives PNG for any other type), recording each canvas call. */
  function browser(writes: string[]) {
    const calls: string[] = [];
    class Canvas {
      constructor(readonly width: number, readonly height: number) {}
      getContext() {
        return {
          set fillStyle(v: string) { calls.push(`fillStyle ${v}`); },
          fillRect: (x: number, y: number, w: number, h: number) => calls.push(`fillRect ${x} ${y} ${w} ${h}`),
          drawImage: () => calls.push('drawImage'),
        };
      }
      async convertToBlob({ type }: { type: string }) {
        calls.push(`convert ${type}`);
        return new Blob([new Uint8Array([1])], { type: writes.includes(type) ? type : 'image/png' });
      }
    }
    vi.stubGlobal('createImageBitmap', async () => ({ width: 40, height: 20, close() {} }));
    vi.stubGlobal('OffscreenCanvas', Canvas);
    return calls;
  }
  const plan = (w: number, h: number) => ({ sx: 0, sy: 0, sw: w, sh: h, width: 10, height: 10 });

  afterEach(() => vi.unstubAllGlobals());

  it('it fills the canvas with the ice background, draws, and encodes JPEG', async () => {
    const calls = browser(['image/jpeg']);
    expect(await encodeDrawn(blob('x'), plan, 0.85)).toEqual(new Uint8Array([1]));
    expect(calls).toEqual(['fillStyle #1b2230', 'fillRect 0 0 10 10', 'drawImage', 'convert image/jpeg']);
  });

  it('asked for WebP (a banner), it draws on a clear canvas and encodes WebP; a browser that writes none answers null', async () => {
    const calls = browser(['image/webp']);
    expect(await encodeDrawn(blob('x'), plan, 0.85, 'image/webp')).toEqual(new Uint8Array([1]));
    expect(calls).toEqual(['drawImage', 'convert image/webp']);
    vi.unstubAllGlobals();
    browser(['image/jpeg']);
    expect(await encodeDrawn(blob('x'), plan, 0.85, 'image/webp')).toBeNull();
  });
});
