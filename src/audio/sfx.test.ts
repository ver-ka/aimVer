import { afterEach, describe, expect, it, vi } from 'vitest';
import { createSfx, gainFor } from './sfx';

function makeCtx() {
  const gain = { value: 1 };
  const sources: { buffer: unknown; connect: ReturnType<typeof vi.fn>; start: ReturnType<typeof vi.fn> }[] = [];
  const ctx = {
    sampleRate: 8000,
    destination: {},
    createGain: vi.fn(() => ({ gain, connect: vi.fn() })),
    createBuffer: vi.fn((channels: number, length: number, sampleRate: number) => {
      const data = new Float32Array(length);
      return { length, sampleRate, numberOfChannels: channels, getChannelData: () => data };
    }),
    createBufferSource: vi.fn(() => {
      const s = { buffer: null as unknown, connect: vi.fn(), start: vi.fn() };
      sources.push(s);
      return s;
    }),
    decodeAudioData: vi.fn((): Promise<unknown> => Promise.reject(new Error('bad'))),
  };
  return { ctx: ctx as unknown as AudioContext, raw: ctx, gain, sources };
}

afterEach(() => vi.unstubAllGlobals());

describe('gainFor', () => {
  it('clamps and mutes', () => {
    expect(gainFor(0.6, false)).toBe(0.6);
    expect(gainFor(0.6, true)).toBe(0);
    expect(gainFor(5, false)).toBe(1);
    expect(gainFor(-1, false)).toBe(0);
  });
});

describe('createSfx', () => {
  it('falls back to synthesized sounds when every file is 404', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => ({ ok: false, status: 404 })));
    const warn = vi.spyOn(console, 'warn');
    const error = vi.spyOn(console, 'error');
    const { ctx, sources } = makeCtx();
    const sfx = await createSfx(ctx);
    sfx.play('hit');
    expect(sources).toHaveLength(1);
    expect(sources[0].start).toHaveBeenCalledTimes(1);
    expect(sources[0].buffer).not.toBeNull();
    expect(warn).not.toHaveBeenCalled();
    expect(error).not.toHaveBeenCalled();
  });

  it('fetches only the sounds it is asked to load; the rest are the fallback', async () => {
    const f = vi.fn(async () => ({ ok: false, status: 404 }));
    vi.stubGlobal('fetch', f);
    const { ctx, sources } = makeCtx();
    const sfx = await createSfx(ctx, ['hit']);
    expect(f.mock.calls.map((c) => (c as unknown[])[0])).toEqual(['/sfx/hit.ogg']);
    sfx.play('confirm');
    expect(sources[0].buffer).not.toBeNull();
    f.mockClear();
    await createSfx(ctx);
    expect(f).toHaveBeenCalledTimes(4);
  });

  it('synthesizes a decaying low sine into the buffer', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => ({ ok: false, status: 404 })));
    const { ctx, sources } = makeCtx();
    const sfx = await createSfx(ctx);
    sfx.play('hit');
    const buf = sources[0].buffer as { length: number; getChannelData(c: number): Float32Array };
    expect(buf.length).toBe(Math.round(0.14 * 8000));
    const d = buf.getChannelData(0);
    const peak = (a: number, b: number) => Math.max(...Array.from(d.slice(a, b)).map(Math.abs));
    expect(peak(0, 200)).toBeGreaterThan(0.1);
    expect(peak(buf.length - 50, buf.length)).toBeLessThan(peak(0, 200));
  });

  it('falls back when fetch rejects or decode fails', async () => {
    const f = vi.fn()
      .mockRejectedValueOnce(new Error('net'))
      .mockResolvedValue({ ok: true, arrayBuffer: async () => new ArrayBuffer(4) });
    vi.stubGlobal('fetch', f);
    const { ctx, sources } = makeCtx();
    const sfx = await createSfx(ctx);
    (['hit', 'move', 'confirm', 'back'] as const).forEach((n) => sfx.play(n));
    expect(sources).toHaveLength(4);
    expect(sources.every((s) => s.buffer !== null)).toBe(true);
  });

  it('uses a decoded file when available', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => ({ ok: true, arrayBuffer: async () => new ArrayBuffer(4) })));
    const { ctx, raw, sources } = makeCtx();
    const decoded = { decoded: true };
    raw.decodeAudioData = vi.fn(async (): Promise<unknown> => decoded);
    const sfx = await createSfx(ctx);
    sfx.play('move');
    expect(sources[0].buffer).toBe(decoded);
  });

  it('applies volume and mute to the shared gain', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => ({ ok: false, status: 404 })));
    const { ctx, gain } = makeCtx();
    const sfx = await createSfx(ctx);
    sfx.setVolume(0.4);
    expect(gain.value).toBe(0.4);
    sfx.setMuted(true);
    expect(gain.value).toBe(0);
    sfx.setMuted(false);
    expect(gain.value).toBe(0.4);
  });
});
