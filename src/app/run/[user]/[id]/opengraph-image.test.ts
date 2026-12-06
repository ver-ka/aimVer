import { describe, expect, it, vi } from 'vitest';
import type { RunOgData } from '../../../../server/og';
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
/** A JPEG's first bytes, then nothing a decoder can read. */
const BROKEN = `data:image/jpeg;base64,${Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.from('not a picture at all')]).toString('base64')}`;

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

    const broken = await drawn({ ...DATA, avatarUrl: BROKEN });
    expect(broken).toMatchObject({ cache: CARD_CACHE, type: 'image/png' });
    expect(broken.png.equals(initial.png)).toBe(true);
  });

  it('no run to show: the wordmark, kept a day', async () => {
    const wordmark = await drawn(null);
    expect(wordmark).toMatchObject({ cache: WORDMARK_CACHE, type: 'image/png' });
    expect([...wordmark.png.subarray(0, 4)]).toEqual([0x89, 0x50, 0x4e, 0x47]);
  });
});
