import { describe, expect, it } from 'vitest';
import {
  BANNER_BYTES_MAX,
  BANNER_HEIGHT_MAX,
  BANNER_WIDTH_MAX,
  bannerFileOf,
  bannerOwner,
  bannerPath,
  checkBanner,
  sniffBanner,
  type DecodeImage,
} from './bannerUpload';
import { headerSize, pngOf } from './testing';

const bytes = (...xs: (number | string)[]) => new Uint8Array(xs.flatMap((x) => (typeof x === 'string' ? [...x].map((c) => c.charCodeAt(0)) : [x])));
const PNG = bytes(0x89, 'PNG', 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13);
const JPEG = bytes(0xff, 0xd8, 0xff, 0xe0, 0, 0x10, 'JFIF', 0);
const WEBP = bytes('RIFF', 0x24, 0, 0, 0, 'WEBPVP8 ');
const GIF = bytes('GIF89a', 1, 0, 1, 0, 0, 0);
const SVG = bytes('<svg xmlns="h');
const UID = '0b8f1c2e-1d2a-4c3b-9e8f-0123456789ab';

/** A decoder that answers `size` for anything. */
const sized = (width: number, height: number): DecodeImage => async () => ({ width, height });
const blob = (b: Uint8Array, type = '') => new Blob([new Uint8Array(b)], { type });

describe('sniffBanner', () => {
  it('knows png, jpeg and webp by their first bytes, and nothing else', () => {
    expect(sniffBanner(PNG)).toBe('png');
    expect(sniffBanner(JPEG)).toBe('jpg');
    expect(sniffBanner(WEBP)).toBe('webp');
    for (const b of [GIF, SVG, bytes('RIFF', 0, 0, 0, 0, 'WAVE'), bytes(0xff, 0xd8), bytes(0x89, 'PNG'), new Uint8Array(0)]) expect(sniffBanner(b)).toBeNull();
  });
});

describe('checkBanner', () => {
  it('takes png, jpeg and webp by their bytes, whatever the name or the declared type says', async () => {
    for (const [b, ext, type] of [
      [PNG, 'png', 'image/png'],
      [JPEG, 'jpg', 'image/jpeg'],
      [WEBP, 'webp', 'image/webp'],
    ] as const) {
      const got = await checkBanner(new File([new Uint8Array(b)], 'x.gif', { type: 'image/gif' }), sized(1500, 500));
      expect(got).toEqual({ ext, type, bytes: b });
    }
  });

  it('refuses gif and svg however they are named or typed, and what does not decode', async () => {
    expect(await checkBanner(new File([new Uint8Array(GIF)], 'x.png', { type: 'image/png' }), sized(10, 10))).toBe('invalid');
    expect(await checkBanner(new File([new Uint8Array(SVG)], 'x.webp', { type: 'image/webp' }), sized(10, 10))).toBe('invalid');
    expect(await checkBanner(blob(PNG), async () => null)).toBe('invalid');
    expect(await checkBanner(blob(PNG), sized(0, 10))).toBe('invalid');
    expect(await checkBanner(blob(new Uint8Array(0)), sized(10, 10))).toBe('invalid');
    expect(await checkBanner(null, sized(10, 10))).toBe('invalid');
    expect(await checkBanner('banner.png', sized(10, 10))).toBe('invalid');
  });

  it(`holds a file to ${BANNER_BYTES_MAX} bytes and ${BANNER_WIDTH_MAX} × ${BANNER_HEIGHT_MAX} pixels`, async () => {
    const at = (n: number) => {
      const b = new Uint8Array(n);
      b.set(PNG);
      return blob(b);
    };
    expect(await checkBanner(at(BANNER_BYTES_MAX), sized(10, 10))).not.toBeTypeOf('string');
    expect(await checkBanner(at(BANNER_BYTES_MAX + 1), sized(10, 10))).toBe('too_large');
    expect(await checkBanner(blob(PNG), sized(BANNER_WIDTH_MAX, BANNER_HEIGHT_MAX))).not.toBeTypeOf('string');
    expect(await checkBanner(blob(PNG), sized(BANNER_WIDTH_MAX + 1, 10))).toBe('too_large');
    expect(await checkBanner(blob(PNG), sized(10, BANNER_HEIGHT_MAX + 1))).toBe('too_large');
  });

  it('the decoder is given the bytes under their sniffed type', async () => {
    let seen: Blob | null = null;
    await checkBanner(blob(WEBP, 'image/png'), async (b) => {
      seen = b;
      return { width: 1, height: 1 };
    });
    expect(seen!.type).toBe('image/webp');
    expect(new Uint8Array(await seen!.arrayBuffer())).toEqual(WEBP);
  });

  it('a real png through the test decoder', async () => {
    expect(await checkBanner(blob(pngOf(1500, 500)), headerSize)).toMatchObject({ ext: 'png' });
    expect(await checkBanner(blob(pngOf(3001, 20)), headerSize)).toBe('too_large');
    expect(await checkBanner(blob(pngOf(30, 20, undefined, BANNER_BYTES_MAX + 1)), headerSize)).toBe('too_large');
  });
});

describe('paths and files', () => {
  it('a path is the player id and one known extension', () => {
    expect(bannerPath(UID, 'webp')).toBe(`${UID}/banner.webp`);
    expect(bannerOwner(`${UID}/banner.jpg`)).toBe(UID);
    for (const p of [`${UID}/banner.gif`, `${UID}/x/banner.png`, `${UID}/banner.png.svg`, `x/banner.png`, `${UID.toUpperCase()}/banner.png`]) expect(bannerOwner(p)).toBeNull();
  });

  it('a stored file reads back only with a known extension and a whole-ms time', () => {
    expect(bannerFileOf({ ext: 'png', v: 1764800000123 })).toEqual({ ext: 'png', v: 1764800000123 });
    for (const v of [null, 'png', { ext: 'gif', v: 1 }, { ext: 'png', v: 1.5 }, { ext: 'png', v: -1 }, { ext: 'png', v: '1' }, { ext: '../x', v: 1 }]) expect(bannerFileOf(v)).toBeNull();
  });
});
