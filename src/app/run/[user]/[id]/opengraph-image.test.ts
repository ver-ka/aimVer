import { crc32, deflateSync } from 'node:zlib';
import { describe, expect, it, vi } from 'vitest';
import { avatarSrc, type RunOgData } from '../../../../server/og';
import { CARD_CACHE, WORDMARK_CACHE } from '../../../og/ice';
import Image from './opengraph-image';

// The run's share image as drawn: the reads stubbed, the avatar's own checks (avatarSrc) as they are.

const reads = vi.hoisted(() => ({ data: null as RunOgData | null }));
vi.mock('../../../../server/og', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../../../server/og')>()),
  loadRunOgData: async () => reads.data,
}));

const params = Promise.resolve({ user: '11111111-1111-4111-8111-111111111111', id: '22222222-2222-4222-8222-222222222222' });
const DATA: RunOgData = { handle: 'demo', avatarUrl: null, drill: 'gridshot', durationMs: 30000, score: 41250, accuracy: 0.934, rank: { rank: 2, total: 400 } };
/** A 1 x 1 PNG. */
const PIXEL = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';
/**
 * A JPEG whose markers read (SOI, a 16 x 16 baseline frame header, one scan's header, EOI), with nothing
 * a decoder can read as its scan's data.
 */
const BROKEN = `data:image/jpeg;base64,${Buffer.concat([
  Buffer.from([0xff, 0xd8, 0xff, 0xc0, 0, 17, 8, 0, 16, 0, 16, 3, 1, 0x22, 0, 2, 0x11, 1, 3, 0x11, 1]),
  Buffer.from([0xff, 0xda, 0, 8, 1, 1, 0, 0, 63, 0]),
  Buffer.from('not a picture at all'),
  Buffer.from([0xff, 0xd9]),
]).toString('base64')}`;
/** A whole grey PNG, `w` x `h` px: one that draws, its size aside. */
function greyPng(w: number, h: number): string {
  const chunk = (type: string, data: Buffer) => {
    const body = Buffer.concat([Buffer.from(type, 'ascii'), data]);
    const out = Buffer.alloc(body.length + 8);
    out.writeUInt32BE(data.length, 0);
    body.copy(out, 4);
    out.writeUInt32BE(crc32(body), body.length + 4);
    return out;
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0);
  ihdr.writeUInt32BE(h, 4);
  ihdr.set([8, 0, 0, 0, 0], 8);
  // Each row: filter byte 0, then a grey byte per pixel.
  const rows = Buffer.alloc((w + 1) * h, 0x80);
  for (let y = 0; y < h; y++) rows[y * (w + 1)] = 0;
  const png = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk('IHDR', ihdr), chunk('IDAT', deflateSync(rows)), chunk('IEND', Buffer.alloc(0))]);
  return `data:image/png;base64,${png.toString('base64')}`;
}

async function drawn(data: RunOgData | null): Promise<{ cache: string | null; type: string | null; png: Buffer }> {
  reads.data = data;
  const res = await Image({ params });
  return { cache: res.headers.get('cache-control'), type: res.headers.get('content-type'), png: Buffer.from(await res.arrayBuffer()) };
}

describe('the run share image', () => {
  it('the card with its avatar; an avatar the renderer cannot read draws the initial instead, never a broken answer', async () => {
    const initial = await drawn(DATA);
    expect(initial).toMatchObject({ cache: CARD_CACHE, type: 'image/png' });
    expect([...initial.png.subarray(0, 4)]).toEqual([0x89, 0x50, 0x4e, 0x47]);

    const pictured = await drawn({ ...DATA, avatarUrl: PIXEL });
    expect(pictured.cache).toBe(CARD_CACHE);
    expect(pictured.png.equals(initial.png)).toBe(false);

    // Its markers pass the avatar's own checks, so it reaches the renderer, which cannot read it.
    expect(await avatarSrc(BROKEN, null)).toBe(BROKEN);
    const broken = await drawn({ ...DATA, avatarUrl: BROKEN });
    expect(broken).toMatchObject({ cache: CARD_CACHE, type: 'image/png' });
    expect(broken.png.equals(initial.png)).toBe(true);
  });

  it('an avatar over 256 px a side is never drawn: the initial instead', async () => {
    const initial = await drawn(DATA);
    // At the limit the picture draws; one pixel past it, the card is the initial's.
    expect((await drawn({ ...DATA, avatarUrl: greyPng(256, 1) })).png.equals(initial.png)).toBe(false);
    const over = await drawn({ ...DATA, avatarUrl: greyPng(257, 1) });
    expect(over).toMatchObject({ cache: CARD_CACHE, type: 'image/png' });
    expect(over.png.equals(initial.png)).toBe(true);
  });

  it('a WebP avatar is never drawn (no render path of next/og draws one): the initial instead', async () => {
    const initial = await drawn(DATA);
    // A lossless WebP of 256 x 256: RIFF, WEBP, one VP8L chunk (signature byte, then width - 1 and height - 1).
    const chunk = Buffer.from([0x2f, 0xff, 0xff, 0x3f, 0x00]);
    const body = Buffer.concat([Buffer.from('WEBPVP8L', 'ascii'), Buffer.from([chunk.length, 0, 0, 0]), chunk, Buffer.from([0])]);
    const riff = Buffer.concat([Buffer.from('RIFF', 'ascii'), Buffer.from([body.length, 0, 0, 0]), body]);
    const webp = `data:image/webp;base64,${riff.toString('base64')}`;
    expect(await avatarSrc(webp, null)).toBeNull();
    const card = await drawn({ ...DATA, avatarUrl: webp });
    expect(card).toMatchObject({ cache: CARD_CACHE, type: 'image/png' });
    expect(card.png.equals(initial.png)).toBe(true);
    // And the initial is what the card draws for no avatar: a picture changes it.
    expect((await drawn({ ...DATA, avatarUrl: PIXEL })).png.equals(initial.png)).toBe(false);
  });

  it('no run to show: the wordmark, kept a day', async () => {
    const wordmark = await drawn(null);
    expect(wordmark).toMatchObject({ cache: WORDMARK_CACHE, type: 'image/png' });
    expect([...wordmark.png.subarray(0, 4)]).toEqual([0x89, 0x50, 0x4e, 0x47]);
  });
});
