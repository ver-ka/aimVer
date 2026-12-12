import { DEFAULT_SETTINGS, type Settings, type SoundSlot } from '../store/settings';
import { PUBLIC_GAINS, SUPPORTER_GAINS } from './gains';
import { PUBLIC_FILES, isSupporterSound, type LocalManifest, type LocalSoundId, type SoundChoice, type SoundId, type SupporterSoundId } from './library';
import { SUPPORTER_SYNTHS, SYNTHS, type SynthSoundId } from './synths';

export type SfxName = 'hit' | 'move' | 'confirm' | 'back';
export type SoundEvent = 'hit' | 'miss' | 'track';

/** What a run fires; the slots' choices and levels decide what, if anything, plays. */
export interface RunSound {
  fire(event: SoundEvent): void;
}

export interface Sfx extends RunSound {
  /** 'hit' fires the hit event; the others play their UI sound. */
  play(name: SfxName): void;
  /**
   * Plays the slot's chosen sound once, or `choice` in its place (a sound tried, not picked), at the
   * slot's level (after its file arrives, if it is still loading).
   */
  preview(slot: SoundSlot, choice?: SoundChoice): void;
  /** Takes the choices, levels, volume and mute from the settings (copied, not kept). */
  apply(sound: Settings['sound']): void;
  /** The local sounds whose files loaded. */
  readonly local: readonly LocalSoundId[];
  /** Settles when every file has loaded or failed. Sounds do not wait for it. */
  readonly loaded: Promise<void>;
}

type UiName = 'move' | 'confirm' | 'back';
const UI_NAMES: readonly UiName[] = ['move', 'confirm', 'back'];
export const MAX_VOICES = 4;
export const STOP_FADE_S = 0.005;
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
  if (!Number.isFinite(volume)) volume = DEFAULT_SETTINGS.sound.volume;
  return Math.min(1, Math.max(0, volume));
}

/**
 * Each synthesized sound's samples by sample rate, rendered on first use and kept for the page's
 * life: a remount of the settings or a second AudioContext at the same rate renders nothing. Each
 * context still gets its own AudioBuffer, a copy (see toBuffer), so the kept samples never change.
 */
const rendered = new Map<string, Float32Array>();

type SynthId = SynthSoundId | SupporterSoundId;

function synthSamples(id: SynthId, rate: number): Float32Array {
  const key = `${id}@${rate}`;
  let samples = rendered.get(key);
  if (samples === undefined) {
    samples = isSupporterSound(id) ? SUPPORTER_SYNTHS[id](rate) : SYNTHS[id](rate);
    rendered.set(key, samples);
  }
  return samples;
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

/**
 * What a slot plays: its choice if that sound is available, else (hit only) thock, else nothing. A
 * synced local choice can arrive where its file is not loaded, and is kept as it is.
 */
export function resolveChoice(slot: SoundSlot, choice: SoundChoice, has: (id: SoundId) => boolean): SoundId | null {
  if (choice === 'off') return null;
  if (has(choice)) return choice;
  return slot === 'hit' ? 'thock' : null;
}

async function loadFile(ctx: AudioContext, url: string, fresh: boolean): Promise<AudioBuffer | null> {
  try {
    const res = await fetch(url, fresh ? { cache: 'no-store' } : undefined);
    if (!res.ok) return null;
    return await ctx.decodeAudioData(await res.arrayBuffer());
  } catch {
    return null;
  }
}

interface Voice {
  src: AudioBufferSourceNode;
  gain: GainNode;
}

interface Sample {
  buffer: AudioBuffer;
  gain: number;
}

/**
 * `opts.ui` names the UI sounds fetched from /sfx (default all; any other, or one that fails, is
 * synthesized). The public files and each `opts.local` file are fetched too, in the background.
 * The Sfx is ready at once: the sounds made in code (the public synths, and the supporter sounds
 * glass, arcade and soft) are already buffers (rendered once per sample rate), and so are stand-ins
 * for 'tone' and the UI sounds, so playing any sound only starts a buffer source. A file's sound joins when it decodes. One that fails stays unavailable, except
 * 'tone', which keeps its stand-in.
 */
export async function createSfx(
  ctx: AudioContext,
  opts: { ui?: readonly UiName[]; local?: LocalManifest | null } = {},
): Promise<Sfx> {
  const ui = opts.ui ?? UI_NAMES;
  const manifest = opts.local ?? null;
  const out = ctx.createGain();
  out.connect(ctx.destination);
  let volume = DEFAULT_SETTINGS.sound.volume;
  let muted = false;
  const setOut = () => {
    out.gain.value = gainFor(volume, muted);
  };
  setOut();

  // The synthesized sounds exist at once; each file replaces or adds its sound as it decodes, so one
  // stalled fetch never silences a run. Until a file arrives its sound is unavailable (tone and the
  // UI sounds keep their synthesized stand-ins, which a decoded file replaces).
  const uiBuffers = {} as Record<UiName, AudioBuffer>;
  for (const n of UI_NAMES) uiBuffers[n] = synthesize(ctx, UI);

  const samples = new Map<SoundId, Sample>();
  for (const id of Object.keys(SYNTHS) as SynthSoundId[]) {
    samples.set(id, { buffer: toBuffer(ctx, synthSamples(id, ctx.sampleRate)), gain: PUBLIC_GAINS[id] });
  }
  // The supporter sounds (glass, arcade, soft): made in code like the public synths. Whether a player
  // may hear one is decided before apply() (effectiveSound), so here they are like any other sound.
  for (const id of Object.keys(SUPPORTER_SYNTHS) as SupporterSoundId[]) {
    samples.set(id, { buffer: toBuffer(ctx, synthSamples(id, ctx.sampleRate)), gain: SUPPORTER_GAINS[id] });
  }
  samples.set('tone', { buffer: synthesize(ctx, HIT), gain: 1 });
  const local: LocalSoundId[] = [];

  const publicIds = Object.keys(PUBLIC_FILES) as (keyof typeof PUBLIC_FILES)[];
  const loading: Promise<void>[] = [];
  UI_NAMES.forEach((n) => {
    if (!ui.includes(n)) return;
    loading.push(loadFile(ctx, `/sfx/${n}.ogg`, false).then((b) => void (b !== null && (uiBuffers[n] = b))));
  });
  publicIds.forEach((id) => {
    loading.push(loadFile(ctx, `/sfx/${PUBLIC_FILES[id]}`, false).then((b) => void (b !== null && samples.set(id, { buffer: b, gain: PUBLIC_GAINS[id] }))));
  });
  (manifest?.sounds ?? []).forEach((s) => {
    loading.push(
      loadFile(ctx, `/sfx/local/${s.file}`, true).then((b) => {
        if (b === null) return;
        samples.set(s.id, { buffer: b, gain: s.gain });
        local.push(s.id);
      }),
    );
  });
  let settled = false;
  const loaded = Promise.all(loading).then(() => {
    settled = true;
  });
  const has = (id: SoundId) => samples.has(id);

  let choices: Record<SoundSlot, SoundChoice> = { hit: 'thock', kill: 'off', miss: 'off', track: 'off' };
  let levels: Record<SoundSlot, number> = { hit: 1, kill: 1, miss: 1, track: 1 };
  const voices: Record<SoundSlot, Voice[]> = { hit: [], kill: [], miss: [], track: [] };

  function start(slot: SoundSlot, id: SoundId, level: number): void {
    const sample = samples.get(id);
    if (sample === undefined) return;
    const live = voices[slot];
    if (live.length >= MAX_VOICES) {
      // A fifth sound of the slot: fade the oldest out rather than cut it, which would click.
      const old = live.shift();
      if (old !== undefined) {
        const end = ctx.currentTime + STOP_FADE_S;
        old.gain.gain.setValueAtTime(old.gain.gain.value, ctx.currentTime);
        old.gain.gain.linearRampToValueAtTime(0, end);
        old.src.stop(end);
      }
    }
    const gain = ctx.createGain();
    gain.gain.value = sample.gain * level;
    gain.connect(out);
    const src = ctx.createBufferSource();
    src.buffer = sample.buffer;
    src.connect(gain);
    const voice = { src, gain };
    src.onended = () => {
      const at = live.indexOf(voice);
      if (at >= 0) live.splice(at, 1);
    };
    live.push(voice);
    src.start();
  }

  function playSlot(slot: SoundSlot, choice: SoundChoice = choices[slot]): void {
    const id = resolveChoice(slot, choice, has);
    if (id !== null) start(slot, id, levels[slot]);
  }

  function fireHit(): void {
    const hit = resolveChoice('hit', choices.hit, has);
    const kill = resolveChoice('kill', choices.kill, has);
    if (hit !== null && hit === kill) start('hit', hit, Math.max(levels.hit, levels.kill));
    else {
      if (hit !== null) start('hit', hit, levels.hit);
      if (kill !== null) start('kill', kill, levels.kill);
    }
  }

  const fire = (event: SoundEvent): void => {
    if (event === 'hit') fireHit();
    else playSlot(event === 'miss' ? 'miss' : 'track');
  };

  return {
    fire,
    play(name) {
      if (name === 'hit') {
        fire('hit');
        return;
      }
      const src = ctx.createBufferSource();
      src.buffer = uiBuffers[name];
      src.connect(out);
      src.start();
    },
    preview(slot, choice = choices[slot]) {
      // A preview of a file sound still loading waits for it; a run's fire() never does.
      if (!settled && choice !== 'off' && !has(choice)) void loaded.then(() => playSlot(slot, choice));
      else playSlot(slot, choice);
    },
    apply(sound) {
      choices = { hit: sound.hit, kill: sound.kill, miss: sound.miss, track: sound.track };
      levels = { ...sound.levels };
      volume = sound.volume;
      muted = sound.muted;
      setOut();
    },
    local,
    loaded,
  };
}
