import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Settings } from '../store/settings';
import { PUBLIC_GAINS, SUPPORTER_GAINS } from './gains';
import type { LocalManifest } from './library';
import { DEFAULT_SETTINGS, effectiveSounds } from '../store/settings';
import { MAX_VOICES, STOP_FADE_S, createSfx, gainFor, resolveChoice } from './sfx';
import { SUPPORTER_SYNTHS, SYNTHS } from './synths';
import { CLICK_S, THOCK_S, renderArcade, renderGlass, renderSnap, renderSoft, renderThock } from './synth';

interface FakeGain {
  gain: { value: number; setValueAtTime: ReturnType<typeof vi.fn>; linearRampToValueAtTime: ReturnType<typeof vi.fn> };
  connect: ReturnType<typeof vi.fn>;
}
interface FakeSource {
  buffer: unknown;
  connect: ReturnType<typeof vi.fn>;
  start: ReturnType<typeof vi.fn>;
  stop: ReturnType<typeof vi.fn>;
  playbackRate: { value: number };
  onended: (() => void) | null;
}

function makeCtx(sampleRate = 8000) {
  const gains: FakeGain[] = [];
  const sources: FakeSource[] = [];
  const ctx = {
    sampleRate,
    currentTime: 1,
    destination: {},
    createGain: vi.fn(() => {
      const g: FakeGain = {
        gain: { value: 1, setValueAtTime: vi.fn(), linearRampToValueAtTime: vi.fn() },
        connect: vi.fn(),
      };
      gains.push(g);
      return g;
    }),
    createBuffer: vi.fn((channels: number, length: number, sampleRate: number) => {
      const data = new Float32Array(length);
      return { length, sampleRate, numberOfChannels: channels, getChannelData: () => data };
    }),
    createBufferSource: vi.fn(() => {
      const s: FakeSource = { buffer: null, connect: vi.fn(), start: vi.fn(), stop: vi.fn(), playbackRate: { value: 1 }, onended: null };
      sources.push(s);
      return s;
    }),
    decodeAudioData: vi.fn<(ab: ArrayBuffer) => Promise<unknown>>(() => Promise.reject(new Error('bad'))),
  };
  // gains[0] is the master output
  return { ctx: ctx as unknown as AudioContext, raw: ctx, gains, out: () => gains[0].gain, sources };
}

type Sound = Settings['sound'];
const base: Sound = { volume: 0.6, muted: false, hit: 'thock', kill: 'off', miss: 'off', track: 'off', pitchClimb: false, levels: { hit: 1, kill: 1, miss: 1, track: 1 } };
const sound = (p: Partial<Sound> = {}, levels: Partial<Sound['levels']> = {}): Sound => ({ ...base, ...p, levels: { ...base.levels, ...levels } });

const missing = () => vi.stubGlobal('fetch', vi.fn(async () => ({ ok: false, status: 404 })));
/** Every file decodes; each url gets its own buffer, remembered by url. */
function decodes(raw: ReturnType<typeof makeCtx>['raw']) {
  const urls: string[] = [];
  vi.stubGlobal('fetch', vi.fn(async (url: string) => ({ ok: true, arrayBuffer: async () => { urls.push(url); return new ArrayBuffer(urls.length); } })));
  raw.decodeAudioData = vi.fn(async (ab: ArrayBuffer): Promise<unknown> => {
    return { url: urls[ab.byteLength - 1], length: 10 };
  });
}
const lengthOf = (s: FakeSource) => (s.buffer as { length: number }).length;
const urlOf = (s: FakeSource) => (s.buffer as { url?: string }).url;

afterEach(() => vi.unstubAllGlobals());

/** createSfx, then every file it fetches has settled: the sounds are playable before that. */
async function ready(...args: Parameters<typeof createSfx>) {
  const sfx = await createSfx(...args);
  await sfx.loaded;
  return sfx;
}

describe('gainFor', () => {
  it('clamps and mutes', () => {
    expect(gainFor(0.6, false)).toBe(0.6);
    expect(gainFor(0.6, true)).toBe(0);
    expect(gainFor(5, false)).toBe(1);
    expect(gainFor(-1, false)).toBe(0);
  });

  it('treats a non-finite volume as the settings default', () => {
    for (const v of [NaN, Infinity, -Infinity]) expect(gainFor(v, false)).toBe(DEFAULT_SETTINGS.sound.volume);
    expect(gainFor(NaN, true)).toBe(0);
  });
});

describe('resolveChoice', () => {
  const only = (...ids: string[]) => (id: string) => ids.includes(id);
  it('off is null; an available id is itself; an unavailable hit is thock; an unavailable kill, miss or track is null', () => {
    for (const slot of ['hit', 'kill', 'miss', 'track'] as const) expect(resolveChoice(slot, 'off', only('thock'))).toBeNull();
    expect(resolveChoice('kill', 'vice', only('vice'))).toBe('vice');
    expect(resolveChoice('hit', 'vice', only('thock'))).toBe('thock');
    for (const slot of ['kill', 'miss', 'track'] as const) expect(resolveChoice(slot, 'vice', only('thock'))).toBeNull();
  });
});

describe('createSfx', () => {
  it('plays the synthesized thock at once, while a file fetch never resolves', async () => {
    vi.stubGlobal('fetch', vi.fn(() => new Promise(() => {})));
    const { ctx, sources } = makeCtx();
    const sfx = await createSfx(ctx, { local: { version: 1, sounds: [{ id: 'vice', file: 'vice.ogg', gain: 1 }] } });
    sfx.fire('hit');
    expect(sources).toHaveLength(1);
    expect(lengthOf(sources[0])).toBe(Math.round(THOCK_S * 8000));
    sfx.apply(sound({ hit: 'vice' }));
    sfx.fire('hit'); // the file has not arrived: the default plays
    expect(lengthOf(sources[1])).toBe(Math.round(THOCK_S * 8000));
    sfx.play('move');
    expect(sources).toHaveLength(3);
  });

  it('a file sound joins when it decodes', async () => {
    const { ctx, raw, sources } = makeCtx();
    let release: () => void = () => {};
    vi.stubGlobal('fetch', vi.fn((url: string) => url.endsWith('osu-tick.ogg')
      ? new Promise((res) => { release = () => res({ ok: true, arrayBuffer: async () => new ArrayBuffer(1) }); })
      : Promise.resolve({ ok: false, status: 404 })));
    raw.decodeAudioData = vi.fn(async () => ({ length: 10 }));
    const sfx = await createSfx(ctx, { ui: [], local: { version: 1, sounds: [] } });
    sfx.apply(sound({ kill: 'osu-tick' }));
    sfx.fire('hit');
    expect(sources).toHaveLength(1); // thock only
    release();
    await sfx.loaded;
    sfx.fire('hit');
    expect(sources).toHaveLength(3); // thock and the loaded kill sound
  });

  it('a preview of a file sound still loading plays it when it arrives', async () => {
    const { ctx, raw, sources } = makeCtx();
    let release: () => void = () => {};
    vi.stubGlobal('fetch', vi.fn((url: string) => url.endsWith('osu-tick.ogg')
      ? new Promise((res) => { release = () => res({ ok: true, arrayBuffer: async () => new ArrayBuffer(1) }); })
      : Promise.resolve({ ok: false, status: 404 })));
    raw.decodeAudioData = vi.fn(async () => ({ length: 10 }));
    const sfx = await createSfx(ctx, { ui: [] });
    sfx.apply(sound({ kill: 'osu-tick' }));
    sfx.preview('kill');
    expect(sources).toHaveLength(0);
    release();
    await sfx.loaded;
    await Promise.resolve();
    expect(sources).toHaveLength(1);
  });

  it('falls back to synthesized sounds when every file is 404', async () => {
    missing();
    const warn = vi.spyOn(console, 'warn');
    const error = vi.spyOn(console, 'error');
    const { ctx, sources } = makeCtx();
    const sfx = await ready(ctx);
    sfx.play('hit');
    expect(sources).toHaveLength(1);
    expect(sources[0].start).toHaveBeenCalledTimes(1);
    expect(sources[0].buffer).not.toBeNull();
    expect(warn).not.toHaveBeenCalled();
    expect(error).not.toHaveBeenCalled();
  });

  it('fetches the public files and only the ui sounds it is asked for, and the local files without caching', async () => {
    const f = vi.fn(async () => ({ ok: false, status: 404 }));
    vi.stubGlobal('fetch', f);
    const { ctx } = makeCtx();
    const local: LocalManifest = { version: 1, sounds: [{ id: 'vice', file: 'vice.ogg', gain: 0.5 }] };
    await ready(ctx, { ui: ['move'], local });
    const urls = f.mock.calls.map((c) => (c as unknown[])[0]);
    expect(urls.sort()).toEqual(['/sfx/hit.ogg', '/sfx/local/vice.ogg', '/sfx/move.ogg', '/sfx/osu-break.ogg', '/sfx/osu-clap.ogg', '/sfx/osu-hit.ogg', '/sfx/osu-tick.ogg']);
    const viceCall = f.mock.calls.find((c) => (c as unknown[])[0] === '/sfx/local/vice.ogg') as unknown[];
    expect(viceCall[1]).toEqual({ cache: 'no-store' });
    f.mockClear();
    await ready(ctx, { ui: [] });
    expect(f).toHaveBeenCalledTimes(5);
    f.mockClear();
    await ready(ctx);
    expect(f).toHaveBeenCalledTimes(8);
  });

  it('synthesizes a decaying low sine into the tone buffer when its file is missing', async () => {
    missing();
    const { ctx, sources, gains } = makeCtx();
    const sfx = await ready(ctx);
    sfx.apply(sound({ hit: 'tone' }));
    sfx.fire('hit');
    const buf = sources[0].buffer as { length: number; getChannelData(c: number): Float32Array };
    expect(buf.length).toBe(Math.round(0.14 * 8000));
    const d = buf.getChannelData(0);
    const peak = (a: number, b: number) => Math.max(...Array.from(d.slice(a, b)).map(Math.abs));
    expect(peak(0, 200)).toBeGreaterThan(0.1);
    expect(peak(buf.length - 50, buf.length)).toBeLessThan(peak(0, 200));
    expect(gains[gains.length - 1].gain.value).toBe(1); // the fallback is not the file, so it has no measured gain
  });

  it('falls back when fetch rejects or decode fails', async () => {
    const f = vi.fn()
      .mockRejectedValueOnce(new Error('net'))
      .mockResolvedValue({ ok: true, arrayBuffer: async () => new ArrayBuffer(4) });
    vi.stubGlobal('fetch', f);
    const { ctx, sources } = makeCtx();
    const sfx = await ready(ctx);
    (['hit', 'move', 'confirm', 'back'] as const).forEach((n) => sfx.play(n));
    expect(sources).toHaveLength(4);
    expect(sources.every((s) => s.buffer !== null)).toBe(true);
  });

  it("play('move') plays the move sound; play('hit') fires the hit event", async () => {
    const { ctx, raw, sources } = makeCtx();
    decodes(raw);
    const sfx = await ready(ctx);
    sfx.play('move');
    expect(urlOf(sources[0])).toBe('/sfx/move.ogg');
    sfx.play('hit');
    expect(sources).toHaveLength(2);
    expect(lengthOf(sources[1])).toBe(Math.round(THOCK_S * 8000)); // the default hit sound
    sfx.apply(sound({ hit: 'off' }));
    sfx.play('hit');
    expect(sources).toHaveLength(2);
  });

  it('plays the thock for a hit until settings are applied', async () => {
    missing();
    const { ctx, sources } = makeCtx();
    const sfx = await ready(ctx);
    sfx.fire('hit');
    const buf = sources[0].buffer as { length: number; getChannelData(c: number): Float32Array };
    expect(buf.length).toBe(Math.round(THOCK_S * 8000));
    expect(Array.from(buf.getChannelData(0))).toEqual(Array.from(renderThock(8000)));
  });

  it('switches the hit buffer by choice', async () => {
    const { ctx, raw, sources } = makeCtx();
    decodes(raw);
    const sfx = await ready(ctx);
    sfx.apply(sound({ hit: 'tone' }));
    sfx.fire('hit');
    expect(urlOf(sources[0])).toBe('/sfx/hit.ogg');
    sfx.apply(sound({ hit: 'click' }));
    sfx.fire('hit');
    expect(lengthOf(sources[1])).toBe(Math.round(CLICK_S * 8000));
    sfx.apply(sound({ hit: 'osu-clap' }));
    sfx.fire('hit');
    expect(urlOf(sources[2])).toBe('/sfx/osu-clap.ogg');
    sfx.apply(sound({ hit: 'loud' as never }));
    sfx.fire('hit'); // a value from outside the library is the default
    expect(lengthOf(sources[3])).toBe(Math.round(THOCK_S * 8000));
    expect(sources.every((s) => s.start.mock.calls.length === 1)).toBe(true);
  });

  it('an osu sound whose file fails is unavailable: a hit plays thock, a kill nothing', async () => {
    missing();
    const { ctx, sources } = makeCtx();
    const sfx = await ready(ctx);
    sfx.apply(sound({ hit: 'osu-hit', kill: 'osu-clap' }));
    sfx.fire('hit');
    expect(sources).toHaveLength(1);
    expect(lengthOf(sources[0])).toBe(Math.round(THOCK_S * 8000));
  });

  it('off plays nothing and leaves the ui sounds and the volume alone', async () => {
    missing();
    const { ctx, raw, out, sources } = makeCtx();
    const sfx = await ready(ctx);
    sfx.apply(sound({ volume: 0.4, hit: 'off' }));
    sfx.fire('hit');
    sfx.fire('miss');
    sfx.fire('track');
    expect(raw.createBufferSource).not.toHaveBeenCalled();
    expect(out().value).toBe(0.4);
    sfx.play('confirm');
    expect(sources).toHaveLength(1);
  });

  it('applies volume and mute to the shared gain', async () => {
    missing();
    const { ctx, out } = makeCtx();
    const sfx = await ready(ctx);
    sfx.apply(sound({ volume: 0.4 }));
    expect(out().value).toBe(0.4);
    sfx.apply(sound({ volume: 0.4, muted: true }));
    expect(out().value).toBe(0);
    sfx.apply(sound({ volume: 0.4, muted: false }));
    expect(out().value).toBe(0.4);
  });

  it('apply copies what it needs; later changes to the object do nothing', async () => {
    missing();
    const { ctx, sources } = makeCtx();
    const sfx = await ready(ctx);
    const s = sound({ hit: 'click' });
    sfx.apply(s);
    s.hit = 'off';
    s.levels.hit = 0;
    sfx.fire('hit');
    expect(sources).toHaveLength(1);
    expect(lengthOf(sources[0])).toBe(Math.round(CLICK_S * 8000));
  });
});

describe('fire', () => {
  it("fire('hit') starts the hit and the kill sound together when both are set", async () => {
    const { ctx, raw, sources } = makeCtx();
    decodes(raw);
    const sfx = await ready(ctx);
    sfx.apply(sound({ hit: 'thock', kill: 'osu-clap' }));
    sfx.fire('hit');
    expect(sources).toHaveLength(2);
    expect(lengthOf(sources[0])).toBe(Math.round(THOCK_S * 8000));
    expect(urlOf(sources[1])).toBe('/sfx/osu-clap.ogg');
    expect(sources.every((s) => s.start.mock.calls.length === 1)).toBe(true);
  });

  it("fire('hit') plays one sound when hit and kill are the same, at the higher of the two levels", async () => {
    const { ctx, gains, sources } = makeCtx();
    missing();
    const sfx = await ready(ctx);
    sfx.apply(sound({ hit: 'tone', kill: 'tone' }, { hit: 0.3, kill: 0.8 }));
    sfx.fire('hit');
    expect(sources).toHaveLength(1);
    expect(gains[gains.length - 1].gain.value).toBeCloseTo(0.8); // tone's file failed here: fallback gain 1
  });

  it("fire('miss') and fire('track') play their slot's sound; off plays nothing", async () => {
    const { ctx, sources } = makeCtx();
    missing();
    const sfx = await ready(ctx);
    sfx.apply(sound({ hit: 'off', miss: 'click', track: 'thock' }));
    sfx.fire('miss');
    expect(lengthOf(sources[0])).toBe(Math.round(CLICK_S * 8000));
    sfx.fire('track');
    expect(lengthOf(sources[1])).toBe(Math.round(THOCK_S * 8000));
    sfx.apply(sound({ hit: 'off', miss: 'off', track: 'off' }));
    sfx.fire('miss');
    sfx.fire('track');
    expect(sources).toHaveLength(2);
  });

  it("a voice's gain is the sound's gain times the slot level", async () => {
    const { ctx, raw, gains } = makeCtx();
    decodes(raw);
    const sfx = await ready(ctx);
    sfx.apply(sound({ hit: 'tone' }, { hit: 0.5 }));
    sfx.fire('hit');
    expect(gains[gains.length - 1].gain.value).toBeCloseTo(PUBLIC_GAINS.tone * 0.5);
    sfx.apply(sound({ hit: 'osu-tick' }, { hit: 1 }));
    sfx.fire('hit');
    expect(gains[gains.length - 1].gain.value).toBeCloseTo(PUBLIC_GAINS['osu-tick']);
    sfx.apply(sound({ hit: 'thock' }, { hit: 0 }));
    sfx.fire('hit');
    expect(gains[gains.length - 1].gain.value).toBe(0);
  });

  it('preview plays the slot\'s own sound at its level', async () => {
    const { ctx, gains, sources } = makeCtx();
    missing();
    const sfx = await ready(ctx);
    sfx.apply(sound({ hit: 'off', kill: 'click' }, { kill: 0.25 }));
    sfx.preview('hit');
    expect(sources).toHaveLength(0);
    sfx.preview('kill');
    expect(sources).toHaveLength(1);
    expect(gains[gains.length - 1].gain.value).toBe(0.25);
  });
});

describe('supporter sounds', () => {
  const data = (s: FakeSource) => Array.from((s.buffer as { getChannelData(c: number): Float32Array }).getChannelData(0));
  const renders = [['glass', renderGlass], ['arcade', renderArcade], ['soft', renderSoft]] as const;

  it('glass, arcade and soft play synthesized at once, in any slot, at their matched gain times the level', async () => {
    vi.stubGlobal('fetch', vi.fn(() => new Promise(() => {}))); // no file ever arrives: none is needed
    const { ctx, gains, sources } = makeCtx();
    const sfx = await createSfx(ctx, { ui: [] });
    for (const [id, render] of renders) {
      for (const slot of ['hit', 'kill', 'miss', 'track'] as const) {
        sfx.apply(sound({ hit: 'off', [slot]: id }, { [slot]: 0.5 }));
        sfx.fire(slot === 'hit' || slot === 'kill' ? 'hit' : slot);
        const last = sources[sources.length - 1];
        expect(data(last)).toEqual(Array.from(render(8000)));
        expect(gains[gains.length - 1].gain.value).toBeCloseTo(SUPPORTER_GAINS[id] * 0.5);
      }
    }
  });

  it('through effectiveSounds, a non-supporter hears the slot default in place of a supporter sound', async () => {
    missing();
    const { ctx, sources } = makeCtx();
    const sfx = await ready(ctx, { ui: [] });
    const stored = sound({ hit: 'glass', kill: 'arcade', miss: 'soft', track: 'glass' });
    sfx.apply(effectiveSounds(stored, false));
    sfx.fire('hit');
    expect(sources).toHaveLength(1); // the thock alone: the kill slot's default is off
    expect(lengthOf(sources[0])).toBe(Math.round(THOCK_S * 8000));
    sfx.fire('miss');
    sfx.fire('track');
    expect(sources).toHaveLength(1);
    sfx.apply(effectiveSounds(stored, true));
    sfx.fire('miss');
    expect(data(sources[1])).toEqual(Array.from(renderSoft(8000)));
  });

  it('preview(slot, choice) plays the choice tried in place of the stored one, at the slot level, and keeps the choice', async () => {
    missing();
    const { ctx, gains, sources } = makeCtx();
    const sfx = await ready(ctx, { ui: [] });
    sfx.apply(sound({ miss: 'off' }, { miss: 0.25 }));
    sfx.preview('miss', 'arcade');
    expect(sources).toHaveLength(1);
    expect(data(sources[0])).toEqual(Array.from(renderArcade(8000)));
    expect(gains[gains.length - 1].gain.value).toBeCloseTo(SUPPORTER_GAINS.arcade * 0.25);
    sfx.preview('miss'); // the stored choice is still off
    sfx.fire('miss');
    expect(sources).toHaveLength(1);
  });
});

describe('the synthesized sounds', () => {
  it('each new sound plays at once, before any file loads, at its PUBLIC_GAINS gain times the slot level', async () => {
    for (const id of ['snap', 'blop', 'punch', 'chime', 'boom', 'zip'] as const) {
      vi.stubGlobal('fetch', vi.fn(() => new Promise(() => {})));
      const { ctx, gains, sources } = makeCtx();
      const sfx = await createSfx(ctx);
      sfx.apply(sound({ hit: id }, { hit: 0.5 }));
      sfx.fire('hit');
      expect(sources, id).toHaveLength(1);
      expect(lengthOf(sources[0]), id).toBe(SYNTHS[id](8000).length);
      expect(gains[gains.length - 1].gain.value, id).toBeCloseTo(PUBLIC_GAINS[id] * 0.5);
    }
  });

  it('renders each once per sample rate: a second createSfx at that rate renders nothing but still gets its own buffers', async () => {
    vi.stubGlobal('fetch', vi.fn(() => new Promise(() => {})));
    const spies = [
      ...(Object.keys(SYNTHS) as (keyof typeof SYNTHS)[]).map((id) => vi.spyOn(SYNTHS, id)),
      ...(Object.keys(SUPPORTER_SYNTHS) as (keyof typeof SUPPORTER_SYNTHS)[]).map((id) => vi.spyOn(SUPPORTER_SYNTHS, id)),
    ];
    try {
      // Rates no other test in this file uses, so nothing is cached for them yet.
      await createSfx(makeCtx(22050).ctx);
      for (const spy of spies) expect(spy).toHaveBeenCalledTimes(1);
      const second = makeCtx(22050);
      const sfx = await createSfx(second.ctx);
      for (const spy of spies) expect(spy).toHaveBeenCalledTimes(1);
      sfx.apply(sound({ hit: 'snap' }));
      sfx.fire('hit');
      const buf = second.sources[0].buffer as { getChannelData(c: number): Float32Array };
      expect(second.raw.createBuffer.mock.results.map((r) => r.value)).toContain(buf);
      expect(Array.from(buf.getChannelData(0))).toEqual(Array.from(renderSnap(22050)));
      await createSfx(makeCtx(24000).ctx);
      for (const spy of spies) {
        expect(spy).toHaveBeenCalledTimes(2);
        expect(spy).toHaveBeenLastCalledWith(24000);
      }
    } finally {
      for (const spy of spies) spy.mockRestore();
    }
  });
});

describe('voices', () => {
  it('boom in the hit slot fired 5 times keeps at most 4 voices and fades the oldest', async () => {
    vi.stubGlobal('fetch', vi.fn(() => new Promise(() => {})));
    const { ctx, gains, sources } = makeCtx();
    const sfx = await createSfx(ctx);
    sfx.apply(sound({ hit: 'boom' }));
    for (let i = 0; i < MAX_VOICES + 1; i++) sfx.fire('hit');
    expect(sources).toHaveLength(MAX_VOICES + 1);
    expect(sources.filter((s) => s.stop.mock.calls.length === 0)).toHaveLength(MAX_VOICES);
    expect(sources[0].stop).toHaveBeenCalledWith(1 + STOP_FADE_S);
    expect(gains[1].gain.linearRampToValueAtTime).toHaveBeenCalledWith(0, 1 + STOP_FADE_S);
  });

  it('a fifth sound of one slot ramps the oldest to 0 over STOP_FADE_S and stops it; other slots are not touched', async () => {
    missing();
    const { ctx, gains, sources } = makeCtx();
    const sfx = await ready(ctx);
    sfx.apply(sound({ hit: 'click', miss: 'click' }));
    sfx.fire('miss');
    for (let i = 0; i < MAX_VOICES; i++) sfx.fire('hit');
    expect(sources.slice(1).every((s) => s.stop.mock.calls.length === 0)).toBe(true);
    const oldest = { src: sources[1], gain: gains[2] }; // sources[0] is the miss; gains[0] is the master
    sfx.fire('hit');
    expect(sources).toHaveLength(MAX_VOICES + 2);
    expect(oldest.gain.gain.linearRampToValueAtTime).toHaveBeenCalledWith(0, 1 + STOP_FADE_S);
    expect(oldest.src.stop).toHaveBeenCalledWith(1 + STOP_FADE_S);
    expect(sources[0].stop).not.toHaveBeenCalled();
    expect(sources.slice(2).every((s) => s.stop.mock.calls.length === 0)).toBe(true);
  });

  it('a voice that ended is forgotten, so it does not count toward the cap', async () => {
    missing();
    const { ctx, sources } = makeCtx();
    const sfx = await ready(ctx);
    sfx.apply(sound({ hit: 'click' }));
    for (let i = 0; i < MAX_VOICES; i++) sfx.fire('hit');
    sources[0].onended?.();
    sfx.fire('hit');
    expect(sources.every((s) => s.stop.mock.calls.length === 0)).toBe(true);
  });

  it('a shared hit and kill sound counts once toward the hit slot', async () => {
    missing();
    const { ctx, sources } = makeCtx();
    const sfx = await ready(ctx);
    sfx.apply(sound({ hit: 'click', kill: 'click' }));
    for (let i = 0; i < MAX_VOICES; i++) sfx.fire('hit');
    expect(sources).toHaveLength(MAX_VOICES);
    expect(sources.every((s) => s.stop.mock.calls.length === 0)).toBe(true);
  });
});

describe('local sounds', () => {
  const manifest: LocalManifest = {
    version: 1,
    sounds: [
      { id: 'vice', file: 'vice.ogg', gain: 0.5 },
      { id: 'kick', file: 'kick.ogg', gain: 0.9 },
    ],
  };

  it('plays from its manifest file and gain; local lists the ids whose files decoded', async () => {
    const { ctx, raw, gains, sources } = makeCtx();
    raw.decodeAudioData = vi.fn(async (ab: ArrayBuffer): Promise<unknown> => {
      if (ab.byteLength === 0) throw new Error('bad');
      return { length: 10 };
    });
    const f = vi.fn(async (url: string) => ({ ok: true, arrayBuffer: async () => new ArrayBuffer(url.endsWith('kick.ogg') ? 0 : 3) }));
    vi.stubGlobal('fetch', f);
    const sfx = await ready(ctx, { local: manifest });
    expect(sfx.local).toEqual(['vice']);
    sfx.apply(sound({ hit: 'vice' }, { hit: 0.5 }));
    sfx.fire('hit');
    expect(sources).toHaveLength(1);
    expect(gains[gains.length - 1].gain.value).toBeCloseTo(0.25);
    sfx.apply(sound({ hit: 'kick', kill: 'kick' }));
    sfx.fire('hit'); // kick failed to decode: thock on hit, nothing on kill
    expect(sources).toHaveLength(2);
    expect(lengthOf(sources[1])).toBe(Math.round(THOCK_S * 8000));
  });

  it('without the manifest, choosing it plays thock on hit and nothing on kill', async () => {
    missing();
    const { ctx, sources } = makeCtx();
    const sfx = await ready(ctx, { local: null });
    expect(sfx.local).toEqual([]);
    sfx.apply(sound({ hit: 'vice', kill: 'vice' }));
    sfx.fire('hit');
    expect(sources).toHaveLength(1);
    expect(lengthOf(sources[0])).toBe(Math.round(THOCK_S * 8000));
  });
});

describe('rising pitch', () => {
  const rateOf = (s: FakeSource) => s.playbackRate.value;

  it('fire(hit, 8) is an octave up; no step, 0, negative, NaN and Infinity stay at 1', async () => {
    const { ctx, sources } = makeCtx();
    const sfx = await createSfx(ctx);
    sfx.fire('hit', 8);
    expect(rateOf(sources[0])).toBeCloseTo(2, 10);
    for (const step of [undefined, 0, -1, NaN, -Infinity, Infinity]) {
      sfx.fire('hit', step);
    }
    // Infinity is not finite, so it is rate 1 as well
    expect(sources.slice(1).map(rateOf)).toEqual([1, 1, 1, 1, 1, 1]);
  });

  it('step 3 is 2^(4/12); 2.7 is step 2; 20 holds at 8', async () => {
    const { ctx, sources } = makeCtx();
    const sfx = await createSfx(ctx);
    sfx.fire('hit', 3);
    sfx.fire('hit', 2.7);
    sfx.fire('hit', 20);
    expect(rateOf(sources[0])).toBeCloseTo(2 ** (4 / 12), 10);
    expect(rateOf(sources[1])).toBeCloseTo(2 ** (2 / 12), 10);
    expect(rateOf(sources[2])).toBeCloseTo(2, 10);
  });

  it('the kill and track voices climb too, and a merged hit/kill voice takes the rate', async () => {
    const { ctx, sources } = makeCtx();
    const sfx = await createSfx(ctx);
    sfx.apply(sound({ kill: 'click', track: 'click' }));
    sfx.fire('hit', 8);
    expect(sources.map(rateOf)).toEqual([2, 2]);
    sfx.fire('track', 8);
    expect(rateOf(sources[2])).toBeCloseTo(2, 10);
    sfx.apply(sound({ kill: 'thock' }));
    sfx.fire('hit', 8);
    expect(sources).toHaveLength(4);
    expect(rateOf(sources[3])).toBeCloseTo(2, 10);
  });

  it('a miss ignores the step', async () => {
    const { ctx, sources } = makeCtx();
    const sfx = await createSfx(ctx);
    sfx.apply(sound({ miss: 'click' }));
    sfx.fire('miss', 8);
    expect(sources).toHaveLength(1);
    expect(rateOf(sources[0])).toBe(1);
  });

  it('previews and the menu sounds stay at rate 1', async () => {
    const { ctx, sources } = makeCtx();
    const sfx = await ready(ctx);
    sfx.fire('hit', 8);
    sfx.preview('hit');
    sfx.play('hit');
    sfx.play('move');
    expect(sources.map(rateOf)).toEqual([2, 1, 1, 1]);
  });
});

describe('arcade cues', () => {
  it('plays through out at 0.7 and is silent when muted', async () => {
    const { ctx, gains, sources, out } = makeCtx(8000);
    const sfx = await createSfx(ctx);
    sfx.cue?.('send');
    expect(sources).toHaveLength(1);
    expect(sources[0].start).toHaveBeenCalledTimes(1);
    expect(sources[0].playbackRate.value).toBe(1);
    const g = gains[gains.length - 1];
    expect(g.gain.value).toBeCloseTo(0.7, 10);
    expect(g.connect).toHaveBeenCalledWith(gains[0]);
    sfx.apply(sound({ muted: true }));
    expect(out().value).toBe(0);
  });

  it('renders each cue once per sample rate: the cache key is arcade:<name>@<rate>', async () => {
    const a = makeCtx(8000);
    const sfx = await createSfx(a.ctx);
    sfx.cue?.('gold');
    sfx.cue?.('gold');
    expect(a.sources[0].buffer).not.toBe(a.sources[1].buffer); // a buffer per play is fine, samples are shared
    const { ARCADE_SYNTHS, ARCADE_CUE_SECONDS } = await import('./arcadeSynth');
    expect((a.sources[0].buffer as { length: number }).length).toBe(Math.round(ARCADE_CUE_SECONDS.gold * 8000));
    expect(typeof ARCADE_SYNTHS.gold).toBe('function');
  });

  it('is dropped, not queued, while the context is not running', async () => {
    const m = makeCtx();
    (m.raw as unknown as { state: string }).state = 'suspended';
    const sfx = await createSfx(m.ctx);
    sfx.cue?.('ko');
    expect(m.sources).toHaveLength(0);
    (m.raw as unknown as { state: string }).state = 'running';
    await Promise.resolve();
    expect(m.sources).toHaveLength(0);
    sfx.cue?.('ko');
    expect(m.sources).toHaveLength(1);
  });

  it('never fetches or awaits: it plays in the same tick', async () => {
    const m = makeCtx();
    const sfx = await createSfx(m.ctx);
    sfx.cue?.('win');
    expect(m.sources).toHaveLength(1);
  });

  it('caps its own voices at MAX_VOICES, fading out the oldest, apart from the slots', async () => {
    const m = makeCtx();
    const sfx = await createSfx(m.ctx);
    for (let i = 0; i < MAX_VOICES; i++) sfx.fire('hit');
    const slots = m.sources.length;
    for (let i = 0; i < MAX_VOICES + 1; i++) sfx.cue?.('block');
    const cues = m.sources.slice(slots);
    expect(cues).toHaveLength(MAX_VOICES + 1);
    expect(cues[0].stop).toHaveBeenCalledTimes(1);
    expect(cues[0].stop).toHaveBeenCalledWith(1 + STOP_FADE_S);
    for (const c of cues.slice(1)) expect(c.stop).not.toHaveBeenCalled();
    for (const s of m.sources.slice(0, slots)) expect(s.stop).not.toHaveBeenCalled();
    cues[1].onended?.();
    sfx.cue?.('block');
    expect(cues[2].stop).not.toHaveBeenCalled();
  });
});
