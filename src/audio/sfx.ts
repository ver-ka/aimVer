export type SfxName = 'hit' | 'move' | 'confirm' | 'back';
export interface Sfx {
  play(name: SfxName): void;
  setVolume(v: number): void;
  setMuted(m: boolean): void;
}

const NAMES: readonly SfxName[] = ['hit', 'move', 'confirm', 'back'];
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

/** `load` names the sounds fetched from /sfx; any other, or one that fails to load, is the synthesized fallback. */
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

  return {
    play(name) {
      const src = ctx.createBufferSource();
      src.buffer = buffers[name];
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
  };
}
