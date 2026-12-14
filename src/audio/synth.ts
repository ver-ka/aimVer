// Pure sample math for the synthesized hit sounds: no imports and no DOM, so a node script can
// render the same samples to a file. Deterministic: the noise comes from a fixed-seed generator.

/** Peak of each rendered sound before the volume gain: -3 dBFS. */
export const SYNTH_PEAK = Math.pow(10, -3 / 20);

export const THOCK_S = 0.11;
export const CLICK_S = 0.05;

/** Peak of the six sounds modelled on the popular picks: -1 dBFS, so even the shortest comes within 3 dB of thock's loudness. */
const LOUD_PEAK = Math.pow(10, -1 / 20);

/** Fade to zero over the last few milliseconds so the cut-off end never clicks. */
const TAIL_S = 0.008;

/** Mulberry32: a small seeded generator, uniform in [-1, 1). */
export function noise(seed: number): () => number {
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
export function lowpassCoef(cutoffHz: number, rate: number): number {
  const fc = Math.min(cutoffHz, rate * 0.45);
  return 1 - Math.exp((-2 * Math.PI * fc) / rate);
}

export function lengthOf(seconds: number, rate: number): number {
  return Math.max(1, Math.round(seconds * rate));
}

/** Linear attack (none if 0), then the tail fade; multiplies into `out`. */
export function shape(out: Float32Array, rate: number, attackS: number, tailS: number = TAIL_S): void {
  const n = out.length;
  const tail = Math.max(1, Math.round(tailS * rate));
  for (let i = 0; i < n; i++) {
    const t = i / rate;
    let g = attackS > 0 ? Math.min(1, t / attackS) : 1;
    const fromEnd = n - 1 - i;
    if (fromEnd < tail) g *= fromEnd / tail;
    out[i] *= g;
  }
}

export function normalize(out: Float32Array, peak: number): void {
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

// The supporter sounds (perk 3): glass, arcade and soft, for any slot. Each is under 0.25 s and
// normalised to the same -3 dBFS peak as the thock.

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
 * A glass ping into `out`: the inharmonic partials of a struck bar, the higher ones dying faster, with
 * a 1.5 ms high-passed noise tick for the strike. Partials above 0.45 × rate are left out, so nothing
 * folds back at a low rate.
 */
function glassPing(out: Float32Array, rate: number, f0: number): void {
  const rnd = noise(0x91a55);
  const a = lowpassCoef(2500, rate);
  let lp = 0;
  for (let i = 0; i < out.length; i++) {
    const t = i / rate;
    let x = 0;
    for (const [ratio, level, tau] of GLASS_PARTIALS) {
      const f = f0 * ratio;
      if (f < rate * 0.45) x += level * Math.sin(2 * Math.PI * f * t) * Math.exp(-t / tau);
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
 * Square-wave notes, one after another, `noteS` each, into `out`: the phase runs on across the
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
 * A felt mallet on a soft key, into `out`: a sine sagging 10% in pitch, a touch of second harmonic, a
 * 5 ms rounded attack and a low-passed (700 Hz) breath of noise for the felt.
 */
function feltTap(out: Float32Array, rate: number, freq: number, tau: number): void {
  const rnd = noise(0x50f7);
  const a = lowpassCoef(700, rate);
  let lp1 = 0;
  let lp2 = 0;
  let phase = 0;
  for (let i = 0; i < out.length; i++) {
    const t = i / rate;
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
  return render(GLASS_S, rate, 0.0008, (out) => glassPing(out, rate, 1760));
}

/** Arcade hit: an 8-bit square wave stepping down 880, 660, 440 Hz, 30 ms each, its level in flat steps. 90 ms. */
export function renderArcade(rate: number): Float32Array {
  return render(ARCADE_S, rate, 0.001, (out) => squareNotes(out, rate, [880, 660, 440], 0.03, 0.04));
}

/** Soft hit: a felt tap on a 196 Hz (G3) sine, with a rounded attack and a puff of muffled noise. 120 ms. */
export function renderSoft(rate: number): Float32Array {
  return render(SOFT_S, rate, 0.002, (out) => feltTap(out, rate, 196, 0.035));
}

/**
 * A crisp hit tick: a bright click at the very start (a burst of noise above 2.4 kHz, softened at
 * 9 kHz, gone within about a millisecond), then an 800 Hz sine ping that flicks down from 880 Hz in
 * its first millisecond, so it snaps rather than beeps. The ping swells in under the click over
 * 1.2 ms, so the click is heard first and does not pile onto the ping's first crest (that crest
 * would set the peak and turn the whole sound down). Full level at once, 20 dB down by about 13 ms,
 * with a faint third harmonic for glassiness. 30 ms, peak -1 dBFS.
 */
export function renderSnap(rate: number): Float32Array {
  const n = lengthOf(0.03, rate);
  const out = new Float32Array(n);
  const rnd = noise(0x5a4b);
  const lo = lowpassCoef(2400, rate);
  const hi = lowpassCoef(9000, rate);
  const swell = 0.0012;
  let l1 = 0;
  let l2 = 0;
  let h1 = 0;
  let phase = 0;
  for (let i = 0; i < n; i++) {
    const t = i / rate;
    phase += (2 * Math.PI * (800 + 80 * Math.exp(-t / 0.0008))) / rate;
    const rise = t < swell ? Math.sin((Math.PI / 2) * (t / swell)) ** 2 : 1;
    const ping = rise * (Math.sin(phase) + 0.12 * Math.sin(3 * phase) * Math.exp(-t / 0.003)) * Math.exp(-t / 0.0056);
    const x = rnd();
    l1 += lo * (x - l1);
    l2 += lo * (l1 - l2);
    h1 += hi * (x - l2 - h1); // the noise above 2.4 kHz, softened at 9 kHz
    out[i] = ping + 1.6 * h1 * Math.exp(-t / 0.0004);
  }
  shape(out, rate, 0.0001);
  normalize(out, LOUD_PEAK);
  return out;
}

/**
 * A soft bubble pop: a pure sine whose pitch climbs from 640 Hz toward 980 Hz as it sounds, as a
 * bursting bubble's does, with a 4 ms raised-cosine rise and a decay 20 dB down about 18 ms after
 * the peak. No noise, so it stays round. 35 ms, peak -1 dBFS.
 */
export function renderBlop(rate: number): Float32Array {
  const n = lengthOf(0.035, rate);
  const out = new Float32Array(n);
  const rise = 0.004;
  let phase = 0;
  for (let i = 0; i < n; i++) {
    const t = i / rate;
    phase += (2 * Math.PI * (640 + 340 * (1 - Math.exp(-t / 0.012)))) / rate;
    const env = t < rise ? Math.sin((Math.PI / 2) * (t / rise)) ** 2 : Math.exp(-(t - rise) / 0.0078);
    out[i] = Math.sin(phase) * env;
  }
  shape(out, rate, 0);
  normalize(out, LOUD_PEAK);
  return out;
}

/**
 * A tight 808-style perc: a bright knock (a sine near 2.4 kHz that drops from 2.7 kHz in its first
 * millisecond, plus a sub-millisecond tick of high-passed noise) over a thump near 160 Hz that
 * drops from 200 Hz for weight. They decay almost together, so the knock stays the main component
 * with the thump a few dB under it, and a soft tanh rounds the peaks where the two meet, which
 * keeps it as loud as thock: 10 dB down by about 7 ms, 20 dB by about 14 ms. 30 ms, peak -1 dBFS.
 */
export function renderPunch(rate: number): Float32Array {
  const n = lengthOf(0.03, rate);
  const out = new Float32Array(n);
  const rnd = noise(0x9a7c);
  const lo = lowpassCoef(3000, rate);
  let l1 = 0;
  let knockPhase = 0;
  let thumpPhase = 0;
  for (let i = 0; i < n; i++) {
    const t = i / rate;
    knockPhase += (2 * Math.PI * (2400 + 300 * Math.exp(-t / 0.0006))) / rate;
    thumpPhase += (2 * Math.PI * (150 + 50 * Math.exp(-t / 0.004))) / rate;
    const knock = Math.sin(knockPhase) * Math.exp(-t / 0.0055);
    const thump = 0.4 * Math.sin(thumpPhase) * Math.exp(-t / 0.007);
    const x = rnd();
    l1 += lo * (x - l1);
    out[i] = Math.tanh(0.9 * (knock + thump + 0.3 * (x - l1) * Math.exp(-t / 0.0004)));
  }
  shape(out, rate, 0.0002);
  normalize(out, LOUD_PEAK);
  return out;
}

/** The chime's partials: frequency (Hz), level of its ring, ring decay (s). Inharmonic, like a small bell's. */
const CHIME_PARTIALS: readonly (readonly [number, number, number])[] = [
  [700, 0.35, 0.03],
  [1113, 0.45, 0.025],
  [1904, 1, 0.02],
  [2065, 0.55, 0.016],
  [2198, 0.4, 0.013],
];

/**
 * A short bell ding for a kill: a bright 1.9 kHz strike with a faint 4.9 kHz glint, held for a few
 * milliseconds and 20 dB down by about 5 ms (a smooth exp(-t^4) shape: it holds long enough to be
 * as loud as thock, then falls fast without a click), then a quiet inharmonic ring of bell partials
 * (1.9, 2.07 and 2.2 kHz over 700 and 1100 Hz) that shimmers as they beat and dies away by about
 * 50 ms. 65 ms, peak -1 dBFS.
 */
export function renderChime(rate: number): Float32Array {
  const n = lengthOf(0.065, rate);
  const out = new Float32Array(n);
  const ring = 0.065;
  for (let i = 0; i < n; i++) {
    const t = i / rate;
    const strike = Math.exp(-Math.pow(t / 0.0041, 4));
    let x = strike * Math.sin(2 * Math.PI * 1904 * t) + 0.12 * Math.exp(-t / 0.002) * Math.sin(2 * Math.PI * 4890 * t);
    for (const [hz, level, decay] of CHIME_PARTIALS) x += ring * level * Math.exp(-t / decay) * Math.sin(2 * Math.PI * hz * t);
    out[i] = x;
  }
  shape(out, rate, 0.0002);
  normalize(out, LOUD_PEAK);
  return out;
}

/**
 * A deep 808 kick: a sine whose pitch sweeps from about 150 Hz to 83 Hz in the first 20 ms and
 * settles near 76 Hz, through a tanh saturation that adds the odd harmonics small speakers can
 * play, with a short 280 Hz knock and a soft noise tick at the start. The body rings on like an
 * 808's, about 9 dB down by 100 ms (where its zero crossings take the 1 ms RMS envelope 20 dB
 * under the peak), and a 40 ms fade ends it at 200 ms. Peak -1 dBFS.
 */
export function renderBoom(rate: number): Float32Array {
  const n = lengthOf(0.2, rate);
  const out = new Float32Array(n);
  const rnd = noise(0xb00b);
  const lo = lowpassCoef(3000, rate);
  const drive = 2;
  let l1 = 0;
  let phase = 0;
  let knockPhase = 0;
  for (let i = 0; i < n; i++) {
    const t = i / rate;
    phase += (2 * Math.PI * (76 + 76 * Math.exp(-t / 0.0085))) / rate;
    knockPhase += (2 * Math.PI * 280) / rate;
    const body = Math.tanh(drive * Math.sin(phase)) / Math.tanh(drive);
    const knock = 0.35 * Math.sin(knockPhase) * Math.exp(-t / 0.004);
    const x = rnd();
    l1 += lo * (x - l1);
    out[i] = body * Math.exp(-t / 0.12) + knock + 0.15 * l1 * Math.exp(-t / 0.001);
  }
  shape(out, rate, 0.0005, 0.04);
  normalize(out, LOUD_PEAK);
  return out;
}

/**
 * A ricochet for a miss: a short bright crack of noise, then a whistle that starts near 1.1 kHz
 * and glides down toward 500 Hz with a tumbling 22 Hz wobble. Its brightness is in its harmonics:
 * the 3rd to 6th sit 4 to 6 dB under the fundamental (the 6th stays under about 7.1 kHz), for a
 * centroid near 2.85 kHz over the first 150 ms. They are set against the fundamental, the even ones
 * in cosine phase, which keeps the wave's crest close to a sine's, so it is loud for its peak. A
 * breath of noise from 2.5 to 7 kHz (two low-pass stages, so little of it passes 8 kHz) follows
 * the envelope. A fast decay then a long one: 10 dB down by about 47 ms, 20 dB by about 170 ms,
 * then a 30 ms fade. 350 ms, peak -1 dBFS.
 */
export function renderZip(rate: number): Float32Array {
  const n = lengthOf(0.35, rate);
  const out = new Float32Array(n);
  const rnd = noise(0x21b);
  const lo = lowpassCoef(2500, rate);
  const hi = lowpassCoef(7000, rate);
  let l1 = 0;
  let h1 = 0;
  let h2 = 0;
  let phase = 0;
  for (let i = 0; i < n; i++) {
    const t = i / rate;
    const glide = 500 + 620 * Math.exp(-t / 0.12);
    const freq = glide * (1 + 0.06 * Math.sin(2 * Math.PI * 22 * t));
    phase += (2 * Math.PI * freq) / rate;
    const tone =
      Math.sin(phase) -
      0.45 * Math.cos(2 * phase) -
      0.6 * Math.sin(3 * phase) -
      0.55 * Math.cos(4 * phase) -
      0.6 * Math.sin(5 * phase) -
      0.5 * Math.cos(6 * phase);
    const env = 0.6 * Math.exp(-t / 0.016) + 0.4 * Math.exp(-t / 0.13);
    const x = rnd();
    l1 += lo * (x - l1);
    h1 += hi * (x - l1 - h1);
    h2 += hi * (h1 - h2); // noise from about 2.5 to 7 kHz
    const crack = h2 * Math.exp(-t / 0.0015);
    out[i] = tone * env * Math.min(1, t / 0.003) + 0.6 * crack + 0.35 * h2 * env;
  }
  shape(out, rate, 0.0002, 0.03);
  normalize(out, LOUD_PEAK);
  return out;
}
