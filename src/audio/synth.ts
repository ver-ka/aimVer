// Pure sample math for the synthesized hit sounds: no imports and no DOM, so a node script can
// render the same samples to a file. Deterministic: the noise comes from a fixed-seed generator.

/** Peak of each rendered sound before the volume gain: -3 dBFS. */
export const SYNTH_PEAK = Math.pow(10, -3 / 20);

export const THOCK_S = 0.11;
export const CLICK_S = 0.05;

/** Fade to zero over the last few milliseconds so the cut-off end never clicks. */
const TAIL_S = 0.008;

/** Mulberry32: a small seeded generator, uniform in [-1, 1). */
function noise(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 2147483648 - 1;
  };
}

/** One-pole low-pass coefficient for a cutoff, kept below Nyquist. */
function lowpassCoef(cutoffHz: number, rate: number): number {
  const fc = Math.min(cutoffHz, rate * 0.45);
  return 1 - Math.exp((-2 * Math.PI * fc) / rate);
}

function lengthOf(seconds: number, rate: number): number {
  return Math.max(1, Math.round(seconds * rate));
}

/** Linear attack, then the tail fade; multiplies into `out`. */
function shape(out: Float32Array, rate: number, attackS: number): void {
  const n = out.length;
  const tail = Math.max(1, Math.round(TAIL_S * rate));
  for (let i = 0; i < n; i++) {
    const t = i / rate;
    let g = Math.min(1, t / attackS);
    const fromEnd = n - 1 - i;
    if (fromEnd < tail) g *= fromEnd / tail;
    out[i] *= g;
  }
}

function normalize(out: Float32Array, peak: number): void {
  let max = 0;
  for (let i = 0; i < out.length; i++) max = Math.max(max, Math.abs(out[i]));
  if (max === 0) return;
  const k = peak / max;
  for (let i = 0; i < out.length; i++) out[i] *= k;
}

/**
 * A short, low, muted impact: a sine body whose pitch drops from 160 to 70 Hz over about 60 ms, with
 * a touch of second harmonic so it carries on small speakers, plus a 4 ms low-passed noise transient
 * (two one-pole stages at 2 kHz) for the attack. 110 ms, peak -3 dBFS.
 */
export function renderThock(rate: number): Float32Array {
  const n = lengthOf(THOCK_S, rate);
  const out = new Float32Array(n);
  const rnd = noise(0x7400c);
  const a = lowpassCoef(2000, rate);
  let lp1 = 0;
  let lp2 = 0;
  let phase = 0;
  for (let i = 0; i < n; i++) {
    const t = i / rate;
    const freq = 70 + 90 * Math.exp(-t / 0.02); // 160 Hz at 0, about 74 Hz at 60 ms
    phase += (2 * Math.PI * freq) / rate;
    const body = (Math.sin(phase) + 0.22 * Math.sin(2 * phase)) * Math.exp(-t / 0.026);
    lp1 += a * (rnd() - lp1);
    lp2 += a * (lp1 - lp2);
    const transient = t < 0.004 ? lp2 * Math.exp(-t / 0.0012) * 1.6 : 0;
    out[i] = body + transient;
  }
  shape(out, rate, 0.0012);
  normalize(out, SYNTH_PEAK);
  return out;
}

/**
 * A tighter, soft tick: a noise burst band-limited to about 600 Hz to 3.2 kHz, decaying in a few
 * milliseconds, over a small 190 Hz sine. 50 ms, peak -3 dBFS.
 */
export function renderClick(rate: number): Float32Array {
  const n = lengthOf(CLICK_S, rate);
  const out = new Float32Array(n);
  const rnd = noise(0xc11c);
  const hi = lowpassCoef(3200, rate);
  const lo = lowpassCoef(600, rate);
  let h1 = 0;
  let h2 = 0;
  let l1 = 0;
  let phase = 0;
  for (let i = 0; i < n; i++) {
    const t = i / rate;
    const x = rnd();
    h1 += hi * (x - h1);
    h2 += hi * (h1 - h2); // low-passed at 3.2 kHz
    l1 += lo * (h2 - l1); // its content under 600 Hz, removed below
    const burst = (h2 - l1) * Math.exp(-t / 0.005);
    phase += (2 * Math.PI * 190) / rate;
    const low = 0.35 * Math.sin(phase) * Math.exp(-t / 0.012);
    out[i] = burst + low;
  }
  shape(out, rate, 0.0005);
  normalize(out, SYNTH_PEAK);
  return out;
}

// The supporter packs (perk 3): glass, arcade and soft, each a hit sound and its own move, confirm and
// back. Each is under 0.25 s and normalised to the same -3 dBFS peak as the thock.

/** The packs' names, as in MenuSound and SUPPORTER_HIT_SOUNDS (store/settings), kept here so this file imports nothing. */
export type SynthPack = 'glass' | 'arcade' | 'soft';
export type MenuName = 'move' | 'confirm' | 'back';

export const GLASS_S = 0.14;
export const ARCADE_S = 0.09;
export const SOFT_S = 0.12;

/** Renders `seconds` of sound drawn by `draw`, then the attack, the tail fade and the peak. */
function render(seconds: number, rate: number, attackS: number, draw: (out: Float32Array) => void): Float32Array {
  const out = new Float32Array(lengthOf(seconds, rate));
  draw(out);
  shape(out, rate, attackS);
  normalize(out, SYNTH_PEAK);
  return out;
}

/** A struck glass bar's partials: ratio to the fundamental, level, decay time constant (s). */
const GLASS_PARTIALS: readonly (readonly [number, number, number])[] = [
  [1, 1, 0.045],
  [2.76, 0.5, 0.022],
  [5.4, 0.25, 0.011],
];

/**
 * A glass ping added into `out` from `startS`: the inharmonic partials of a struck bar, the higher ones
 * dying faster (`decay` scales every time constant), with a 1.5 ms high-passed noise tick for the strike.
 * Partials above 0.45 × rate are left out, so nothing folds back at a low rate.
 */
function glassPing(out: Float32Array, rate: number, startS: number, f0: number, decay: number, seed: number): void {
  const start = Math.round(startS * rate);
  const rnd = noise(seed);
  const a = lowpassCoef(2500, rate);
  let lp = 0;
  for (let i = start; i < out.length; i++) {
    const t = (i - start) / rate;
    let x = 0;
    for (const [ratio, level, tau] of GLASS_PARTIALS) {
      const f = f0 * ratio;
      if (f < rate * 0.45) x += level * Math.sin(2 * Math.PI * f * t) * Math.exp(-t / (tau * decay));
    }
    const r = rnd();
    lp += a * (r - lp);
    if (t < 0.0015) x += 0.35 * (r - lp) * Math.exp(-t / 0.0005); // the noise above 2.5 kHz
    out[i] += x * Math.min(1, t / 0.0008);
  }
}

/** A level held in eight flat steps, as an 8-bit sound chip's volume is. */
const steps8 = (x: number): number => Math.ceil(Math.max(0, Math.min(1, x)) * 8) / 8;

/**
 * Square-wave notes, one after another, `noteS` each, added into `out`: the phase runs on across the
 * notes, and each note's level decays in eight flat steps (time constant `tau`), each note starting a
 * little lower than the one before so the run fades out.
 */
function squareNotes(out: Float32Array, rate: number, freqs: readonly number[], noteS: number, tau: number): void {
  const per = Math.round(noteS * rate);
  let phase = 0;
  for (let i = 0; i < out.length && i < per * freqs.length; i++) {
    const note = Math.floor(i / per);
    const t = (i - note * per) / rate;
    phase = (phase + freqs[note] / rate) % 1;
    out[i] += (phase < 0.5 ? 1 : -1) * steps8(Math.exp(-t / tau) * (1 - (0.4 * note) / freqs.length));
  }
}

/**
 * A felt mallet on a soft key, added into `out` from `startS`: a sine sagging 10% in pitch, a touch of
 * second harmonic, a 5 ms rounded attack and a low-passed (700 Hz) breath of noise for the felt.
 */
function feltTap(out: Float32Array, rate: number, startS: number, freq: number, tau: number, seed: number): void {
  const start = Math.round(startS * rate);
  const rnd = noise(seed);
  const a = lowpassCoef(700, rate);
  let lp1 = 0;
  let lp2 = 0;
  let phase = 0;
  for (let i = start; i < out.length; i++) {
    const t = (i - start) / rate;
    const f = freq * (0.9 + 0.1 * Math.exp(-t / 0.03));
    phase += (2 * Math.PI * f) / rate;
    lp1 += a * (rnd() - lp1);
    lp2 += a * (lp1 - lp2);
    const body = (Math.sin(phase) + 0.1 * Math.sin(2 * phase)) * Math.exp(-t / tau);
    const felt = 2.5 * lp2 * Math.exp(-t / 0.006);
    const attack = Math.sin((Math.PI / 2) * Math.min(1, t / 0.005));
    out[i] += (body + felt) * attack;
  }
}

/** Glass hit: a bright ping at 1760 Hz (A6) with partials at 2.76× and 5.4×, ringing out over 140 ms. */
export function renderGlass(rate: number): Float32Array {
  return render(GLASS_S, rate, 0.0008, (out) => glassPing(out, rate, 0, 1760, 1, 0x91a55));
}

/** Arcade hit: an 8-bit square wave stepping down 880, 660, 440 Hz, 30 ms each, its level in flat steps. 90 ms. */
export function renderArcade(rate: number): Float32Array {
  return render(ARCADE_S, rate, 0.001, (out) => squareNotes(out, rate, [880, 660, 440], 0.03, 0.04));
}

/** Soft hit: a felt tap on a 196 Hz (G3) sine, with a rounded attack and a puff of muffled noise. 120 ms. */
export function renderSoft(rate: number): Float32Array {
  return render(SOFT_S, rate, 0.002, (out) => feltTap(out, rate, 0, 196, 0.035, 0x50f7));
}

/**
 * A pack's menu sound. move is one short note; confirm two notes rising, back the same two falling.
 * glass: pings at C7 (move), G6 and D7 (confirm and back), 45 ms apart. arcade: square blips, E6
 * (move), E5 B5 E6 (confirm), B5 E5 (back), in 30 to 35 ms steps. soft: felt taps at E4 (move), C4
 * and G4 (confirm and back), 60 ms apart.
 */
export function renderMenu(pack: SynthPack, name: MenuName, rate: number): Float32Array {
  switch (pack) {
    case 'glass': {
      if (name === 'move') return render(0.07, rate, 0.0008, (out) => glassPing(out, rate, 0, 2093, 0.6, 0x91a01));
      const [lo, hi] = [1568, 2349];
      const [a, b] = name === 'confirm' ? [lo, hi] : [hi, lo];
      return render(0.16, rate, 0.0008, (out) => {
        glassPing(out, rate, 0, a, 0.8, 0x91a02);
        glassPing(out, rate, 0.045, b, 0.8, 0x91a03);
      });
    }
    case 'arcade': {
      if (name === 'move') return render(0.04, rate, 0.001, (out) => squareNotes(out, rate, [1319], 0.035, 0.03));
      if (name === 'confirm') return render(0.095, rate, 0.001, (out) => squareNotes(out, rate, [659, 988, 1319], 0.03, 0.04));
      return render(0.075, rate, 0.001, (out) => squareNotes(out, rate, [988, 659], 0.035, 0.04));
    }
    case 'soft': {
      if (name === 'move') return render(0.06, rate, 0.002, (out) => feltTap(out, rate, 0, 330, 0.015, 0x50f01));
      const [lo, hi] = [262, 392];
      const [a, b] = name === 'confirm' ? [lo, hi] : [hi, lo];
      return render(0.15, rate, 0.002, (out) => {
        feltTap(out, rate, 0, a, 0.025, 0x50f02);
        feltTap(out, rate, 0.06, b, 0.025, 0x50f03);
      });
    }
  }
}
