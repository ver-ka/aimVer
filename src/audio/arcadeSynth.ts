// The nine arcade cues, generated from math in the style of synth.ts: pure sample math, no DOM, a
// fixed-seed noise source, each rendered once per sample rate. All peak at SYNTH_PEAK (-3 dBFS); the
// Sfx plays them at ARCADE_CUE_LEVEL.

import { SYNTH_PEAK, lengthOf, lowpassCoef, noise, normalize, shape } from './synth';

export type ArcadeCue = 'send' | 'block' | 'incoming' | 'land' | 'gold' | 'tier' | 'break' | 'ko' | 'win';

export const ARCADE_CUES: readonly ArcadeCue[] = ['send', 'block', 'incoming', 'land', 'gold', 'tier', 'break', 'ko', 'win'];

/** Each cue's length in seconds: at most 0.6, except ko (0.8) and win (1.0). */
export const ARCADE_CUE_SECONDS: Record<ArcadeCue, number> = {
  send: 0.4,
  block: 0.2,
  incoming: 0.5,
  land: 0.25,
  gold: 0.4,
  tier: 0.6,
  break: 0.2,
  ko: 0.8,
  win: 1.0,
};

/** Renders the cue's length of sound drawn by `draw`, then the attack, the tail fade and the -3 dBFS peak. */
function build(cue: ArcadeCue, rate: number, attackS: number, draw: (out: Float32Array) => void): Float32Array {
  const out = new Float32Array(lengthOf(ARCADE_CUE_SECONDS[cue], rate));
  draw(out);
  shape(out, rate, attackS, 0.02);
  normalize(out, SYNTH_PEAK);
  return out;
}

/** A tone's harmonics: [multiple of the fundamental, level]. */
type Partials = readonly (readonly [number, number])[];
const PURE: Partials = [[1, 1]];
const BRIGHT: Partials = [[1, 1], [2, 0.35], [3, 0.15]];

/**
 * One note added into `out`, starting `at` seconds in: its partials decay together (time constant
 * `tau`), after a 4 ms rise. A partial above 0.45 × rate is left out so nothing folds back.
 */
function note(out: Float32Array, rate: number, at: number, freq: number, tau: number, level = 1, partials: Partials = PURE): void {
  for (let i = Math.max(0, Math.round(at * rate)); i < out.length; i++) {
    const t = i / rate - at;
    const env = level * Math.min(1, t / 0.004) * Math.exp(-t / tau);
    for (const [mul, amp] of partials) {
      const f = freq * mul;
      if (f < rate * 0.45) out[i] += amp * env * Math.sin(2 * Math.PI * f * t);
    }
  }
}

/** A rising whoosh (noise whose low-pass opens from 300 Hz to 4 kHz, swelling in) with a chime at its crest. */
export function renderSend(rate: number): Float32Array {
  return build('send', rate, 0.01, (out) => {
    const rnd = noise(0x5e4d);
    const n = out.length;
    let lp1 = 0;
    let lp2 = 0;
    for (let i = 0; i < n; i++) {
      const k = i / n;
      const a = lowpassCoef(300 * Math.pow(4000 / 300, Math.min(1, k / 0.55)), rate);
      lp1 += a * (rnd() - lp1);
      lp2 += a * (lp1 - lp2);
      const swell = Math.sin((Math.PI / 2) * Math.min(1, k / 0.5)) ** 2 * (k < 0.55 ? 1 : Math.exp(-(k - 0.55) / 0.12));
      out[i] = 4 * lp2 * swell;
    }
    note(out, rate, 0.2, 1568, 0.07, 0.8, [[1, 1], [2.76, 0.3]]);
    note(out, rate, 0.2, 2349, 0.05, 0.4);
  });
}

/** A bright clink: three inharmonic partials of a small struck bar, the highest dying fastest, over a noise tick. */
export function renderBlock(rate: number): Float32Array {
  return build('block', rate, 0.0005, (out) => {
    const rnd = noise(0xb10c);
    const a = lowpassCoef(3000, rate);
    let lp = 0;
    note(out, rate, 0, 2640, 0.05);
    note(out, rate, 0, 3980, 0.03, 0.6);
    note(out, rate, 0, 5630, 0.015, 0.4);
    for (let i = 0; i < out.length && i < 0.003 * rate; i++) {
      const x = rnd();
      lp += a * (x - lp);
      out[i] += 0.8 * (x - lp) * Math.exp(-i / rate / 0.0008);
    }
  });
}

/** A soft two-note low warning: G3 then D3, each a mellow sine with a touch of second harmonic. */
export function renderIncoming(rate: number): Float32Array {
  return build('incoming', rate, 0.004, (out) => {
    note(out, rate, 0, 196, 0.09, 1, [[1, 1], [2, 0.25]]);
    note(out, rate, 0.24, 146.83, 0.11, 1, [[1, 1], [2, 0.25]]);
  });
}

/** A muffled thud: a sine dropping from 110 to 48 Hz, with a breath of noise low-passed at 350 Hz. */
export function renderLand(rate: number): Float32Array {
  return build('land', rate, 0.002, (out) => {
    const rnd = noise(0x1a4d);
    const a = lowpassCoef(350, rate);
    let lp1 = 0;
    let lp2 = 0;
    let phase = 0;
    for (let i = 0; i < out.length; i++) {
      const t = i / rate;
      phase += (2 * Math.PI * (48 + 62 * Math.exp(-t / 0.03))) / rate;
      lp1 += a * (rnd() - lp1);
      lp2 += a * (lp1 - lp2);
      out[i] = Math.sin(phase) * Math.exp(-t / 0.06) + 3 * lp2 * Math.exp(-t / 0.015);
    }
  });
}

/** A short sparkle arpeggio: C6, E6, G6, C7, 70 ms apart, each with a glint an octave above. */
export function renderGold(rate: number): Float32Array {
  return build('gold', rate, 0.002, (out) => {
    [1046.5, 1318.5, 1568, 2093].forEach((f, i) => note(out, rate, i * 0.07, f, 0.08, 1 - 0.1 * i, [[1, 1], [2, 0.3]]));
  });
}

/** A chord sting: C major (C5, E5, G5, C6) in a small spread, bright partials, ringing out over 0.6 s. */
export function renderTier(rate: number): Float32Array {
  return build('tier', rate, 0.003, (out) => {
    [523.25, 659.25, 783.99, 1046.5].forEach((f, i) => note(out, rate, i * 0.012, f, 0.2, 1, BRIGHT));
  });
}

/** A falling blip: a sine gliding from 880 down to 220 Hz in 150 ms, with a quick decay. */
export function renderBreak(rate: number): Float32Array {
  return build('break', rate, 0.002, (out) => {
    let phase = 0;
    for (let i = 0; i < out.length; i++) {
      const t = i / rate;
      phase += (2 * Math.PI * (220 + 660 * Math.exp(-t / 0.05))) / rate;
      out[i] = (Math.sin(phase) + 0.2 * Math.sin(2 * phase)) * Math.exp(-t / 0.07);
    }
  });
}

/** A deep boom: a sine sagging from 130 to 38 Hz through a tanh saturation, with a low rumble of noise, ringing for 0.8 s. */
export function renderKo(rate: number): Float32Array {
  return build('ko', rate, 0.003, (out) => {
    const rnd = noise(0xc0de);
    const a = lowpassCoef(180, rate);
    let lp1 = 0;
    let lp2 = 0;
    let phase = 0;
    for (let i = 0; i < out.length; i++) {
      const t = i / rate;
      phase += (2 * Math.PI * (38 + 92 * Math.exp(-t / 0.09))) / rate;
      lp1 += a * (rnd() - lp1);
      lp2 += a * (lp1 - lp2);
      out[i] = Math.tanh(1.8 * Math.sin(phase)) * Math.exp(-t / 0.22) + 5 * lp2 * Math.exp(-t / 0.12);
    }
  });
}

/** A short rising fanfare: C5, E5, G5, then a held C6 with a fifth under it, soft-square notes (odd harmonics). */
export function renderWin(rate: number): Float32Array {
  const horn: Partials = [[1, 1], [3, 0.3], [5, 0.12]];
  return build('win', rate, 0.004, (out) => {
    [523.25, 659.25, 783.99].forEach((f, i) => note(out, rate, i * 0.14, f, 0.12, 0.9, horn));
    note(out, rate, 0.42, 1046.5, 0.3, 1, horn);
    note(out, rate, 0.42, 783.99, 0.3, 0.6, horn);
  });
}

export const ARCADE_SYNTHS: Readonly<Record<ArcadeCue, (rate: number) => Float32Array>> = {
  send: renderSend,
  block: renderBlock,
  incoming: renderIncoming,
  land: renderLand,
  gold: renderGold,
  tier: renderTier,
  break: renderBreak,
  ko: renderKo,
  win: renderWin,
};
