import { afterEach, describe, expect, it, vi } from 'vitest';
import type { HitSound, MenuSound } from '../store/settings';
import { createSfx, gainFor } from './sfx';
import { CLICK_S, THOCK_S, renderArcade, renderGlass, renderMenu, renderSoft, renderThock } from './synth';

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

  it('synthesizes a decaying low sine into the tone buffer when its file is missing', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => ({ ok: false, status: 404 })));
    const { ctx, sources } = makeCtx();
    const sfx = await createSfx(ctx);
    sfx.setHit('tone');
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

  it('plays the thock for a hit until another sound is chosen', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => ({ ok: false, status: 404 })));
    const { ctx, sources } = makeCtx();
    const sfx = await createSfx(ctx);
    sfx.play('hit');
    const buf = sources[0].buffer as { length: number; getChannelData(c: number): Float32Array };
    expect(buf.length).toBe(Math.round(THOCK_S * 8000));
    expect(Array.from(buf.getChannelData(0))).toEqual(Array.from(renderThock(8000)));
  });

  it('switches the hit buffer by choice; other sounds are unaffected', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => ({ ok: true, arrayBuffer: async () => new ArrayBuffer(4) })));
    const { ctx, raw, sources } = makeCtx();
    const decoded = { decoded: true };
    raw.decodeAudioData = vi.fn(async (): Promise<unknown> => decoded);
    const sfx = await createSfx(ctx, ['hit']);
    const lengthOf = (i: number) => (sources[i].buffer as { length: number }).length;

    sfx.setHit('tone');
    sfx.play('hit');
    expect(sources[0].buffer).toBe(decoded);
    sfx.setHit('click');
    sfx.play('hit');
    expect(lengthOf(1)).toBe(Math.round(CLICK_S * 8000));
    sfx.setHit('thock');
    sfx.play('hit');
    expect(lengthOf(2)).toBe(Math.round(THOCK_S * 8000));
    // a value from outside the list is the default
    sfx.setHit('loud' as HitSound);
    sfx.play('hit');
    expect(lengthOf(3)).toBe(Math.round(THOCK_S * 8000));
    sfx.setHit('constructor' as HitSound);
    sfx.play('hit');
    expect(lengthOf(4)).toBe(Math.round(THOCK_S * 8000));
    expect(sources.every((s) => s.start.mock.calls.length === 1)).toBe(true);
  });

  it('plays the supporter packs\' hit sounds by name', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => ({ ok: false, status: 404 })));
    const { ctx, sources } = makeCtx();
    const sfx = await createSfx(ctx);
    const data = (i: number) => Array.from((sources[i].buffer as { getChannelData(c: number): Float32Array }).getChannelData(0));
    const packs = [['glass', renderGlass], ['arcade', renderArcade], ['soft', renderSoft]] as const;
    packs.forEach(([name, render], i) => {
      sfx.setHit(name);
      sfx.play('hit');
      expect(data(i)).toEqual(Array.from(render(8000)));
    });
  });

  it('setMenu plays a pack\'s own move, confirm and back; default is the files (or their fallback) again; the hit is unaffected', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => ({ ok: true, arrayBuffer: async () => new ArrayBuffer(4) })));
    const { ctx, raw, sources } = makeCtx();
    const decoded = { decoded: true };
    raw.decodeAudioData = vi.fn(async (): Promise<unknown> => decoded);
    const sfx = await createSfx(ctx);
    const last = () => sources[sources.length - 1].buffer as { getChannelData(c: number): Float32Array };
    const data = () => Array.from(last().getChannelData(0));

    for (const pack of ['glass', 'arcade', 'soft'] as const) {
      sfx.setMenu(pack);
      for (const n of ['move', 'confirm', 'back'] as const) {
        sfx.play(n);
        expect(data()).toEqual(Array.from(renderMenu(pack, n, 8000)));
      }
      sfx.play('hit');
      expect(data()).toEqual(Array.from(renderThock(8000)));
    }
    sfx.setMenu('default');
    sfx.play('confirm');
    expect(sources[sources.length - 1].buffer).toBe(decoded);
    // a value from outside the list is the default
    sfx.setMenu('arcade');
    sfx.setMenu('loud' as MenuSound);
    sfx.play('back');
    expect(sources[sources.length - 1].buffer).toBe(decoded);
    sfx.setMenu('constructor' as MenuSound);
    sfx.play('move');
    expect(sources[sources.length - 1].buffer).toBe(decoded);
  });

  it('off plays nothing for a hit and leaves the other sounds and the volume alone', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => ({ ok: false, status: 404 })));
    const { ctx, raw, gain, sources } = makeCtx();
    const sfx = await createSfx(ctx);
    sfx.setVolume(0.4);
    sfx.setHit('off');
    sfx.play('hit');
    sfx.play('hit');
    expect(sources).toHaveLength(0);
    expect(raw.createBufferSource).not.toHaveBeenCalled();
    expect(gain.value).toBe(0.4);
    sfx.play('confirm');
    expect(sources).toHaveLength(1);
    sfx.setHit('thock');
    sfx.play('hit');
    expect(sources).toHaveLength(2);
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
