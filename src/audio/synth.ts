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
