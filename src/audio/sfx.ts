import type { HitSound, MenuSound } from '../store/settings';
import { renderArcade, renderClick, renderGlass, renderMenu, renderSoft, renderThock, type MenuName, type SynthPack } from './synth';

export type SfxName = 'hit' | 'move' | 'confirm' | 'back';
export interface Sfx {
  /** 'hit' plays the sound chosen with setHit (thock until then; nothing for 'off'). */
  play(name: SfxName): void;
  setVolume(v: number): void;
  setMuted(m: boolean): void;
  setHit(h: HitSound): void;
  /** The pack move, confirm and back come from: 'default' (the /sfx files or their fallback) until then. */
  setMenu(pack: MenuSound): void;
}

const NAMES: readonly SfxName[] = ['hit', 'move', 'confirm', 'back'];
const MENU_NAMES: readonly MenuName[] = ['move', 'confirm', 'back'];
const PACKS: readonly SynthPack[] = ['glass', 'arcade', 'soft'];
const DEFAULT_VOLUME = 0.6;
const ATTACK_S = 0.004;
const DECAY_RATE = 6; // envelope = exp(-DECAY_RATE * t / duration)

interface Synth {
  from: number;
  to: number;
  seconds: number;
}

const HIT: Synth = { from: 196, to: 98, seconds: 0.14 };
const UI: Synth = { from: 110, to: 82, seconds: 0.08 };

export function gainFor(volume: number, muted: boolean): number {
  if (muted) return 0;
  return Math.min(1, Math.max(0, volume));
}

function toBuffer(ctx: AudioContext, samples: Float32Array): AudioBuffer {
  const buffer = ctx.createBuffer(1, samples.length, ctx.sampleRate);
  buffer.getChannelData(0).set(samples);
  return buffer;
}

function synthesize(ctx: AudioContext, s: Synth): AudioBuffer {
  const rate = ctx.sampleRate;
  const length = Math.max(1, Math.round(s.seconds * rate));
  const buffer = ctx.createBuffer(1, length, rate);
  const data = buffer.getChannelData(0);
  let phase = 0;
  for (let i = 0; i < length; i++) {
    const t = i / rate;
    const k = t / s.seconds;
    const freq = s.from * Math.pow(s.to / s.from, k);
    phase += (2 * Math.PI * freq) / rate;
    const attack = Math.min(1, t / ATTACK_S);
    data[i] = Math.sin(phase) * Math.exp(-DECAY_RATE * k) * attack * 0.8;
  }
  return buffer;
}

async function loadFile(ctx: AudioContext, name: SfxName): Promise<AudioBuffer | null> {
  try {
    const res = await fetch(`/sfx/${name}.ogg`);
    if (!res.ok) return null;
    return await ctx.decodeAudioData(await res.arrayBuffer());
  } catch {
    return null;
  }
}

/**
 * `load` names the sounds fetched from /sfx; any other, or one that fails to load, is the synthesized
 * fallback. The file `hit` is the 'tone' hit sound; 'thock', 'click' and the supporter packs' sounds
 * (hit, move, confirm, back for each) are rendered here, once, so playing any of them is a buffer
 * source start.
 */
export async function createSfx(ctx: AudioContext, load: readonly SfxName[] = NAMES): Promise<Sfx> {
  const out = ctx.createGain();
  out.connect(ctx.destination);
  let volume = DEFAULT_VOLUME;
  let muted = false;
  const apply = () => {
    out.gain.value = gainFor(volume, muted);
  };
  apply();

  const loaded = await Promise.all(NAMES.map((n) => (load.includes(n) ? loadFile(ctx, n) : null)));
  const buffers = {} as Record<SfxName, AudioBuffer>;
  NAMES.forEach((n, i) => {
    buffers[n] = loaded[i] ?? synthesize(ctx, n === 'hit' ? HIT : UI);
  });
  const hits: Record<HitSound, AudioBuffer | null> = {
    thock: toBuffer(ctx, renderThock(ctx.sampleRate)),
    tone: buffers.hit,
    click: toBuffer(ctx, renderClick(ctx.sampleRate)),
    off: null,
    glass: toBuffer(ctx, renderGlass(ctx.sampleRate)),
    arcade: toBuffer(ctx, renderArcade(ctx.sampleRate)),
    soft: toBuffer(ctx, renderSoft(ctx.sampleRate)),
  };
  let hit: AudioBuffer | null = hits.thock;
  // A pack's menu sounds are rendered the first time it is chosen: the play pages never play them.
  const menus: Partial<Record<SynthPack, Record<MenuName, AudioBuffer>>> = {};
  const defaultMenu = { move: buffers.move, confirm: buffers.confirm, back: buffers.back };
  const menuOf = (pack: SynthPack) => {
    const made = menus[pack];
    if (made) return made;
    const next = {} as Record<MenuName, AudioBuffer>;
    for (const n of MENU_NAMES) next[n] = toBuffer(ctx, renderMenu(pack, n, ctx.sampleRate));
    menus[pack] = next;
    return next;
  };
  let menu = defaultMenu;

  return {
    play(name) {
      const buffer = name === 'hit' ? hit : menu[name];
      if (buffer === null) return;
      const src = ctx.createBufferSource();
      src.buffer = buffer;
      src.connect(out);
      src.start();
    },
    setVolume(v) {
      volume = v;
      apply();
    },
    setMuted(m) {
      muted = m;
      apply();
    },
    setHit(h) {
      hit = Object.prototype.hasOwnProperty.call(hits, h) ? hits[h] : hits.thock;
    },
    setMenu(pack) {
      const p = PACKS.find((k) => k === pack);
      menu = p === undefined ? defaultMenu : menuOf(p);
    },
  };
}
