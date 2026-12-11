import { describe, expect, it } from 'vitest';
import { loudestRms } from './process';
import {
  CLICK_S,
  SYNTH_PEAK,
  THOCK_S,
  renderBlop,
  renderBoom,
  renderChime,
  renderClick,
  renderPunch,
  renderSnap,
  renderThock,
  renderZip,
} from './synth';

const peakOf = (d: Float32Array) => d.reduce((m, x) => Math.max(m, Math.abs(x)), 0);

/** Power-weighted mean frequency of the samples, by a plain DFT. */
function centroid(d: Float32Array, rate: number): number {
  const n = d.length;
  let num = 0;
  let den = 0;
  for (let k = 1; k < n / 2; k++) {
    let re = 0;
    let im = 0;
    const w = (2 * Math.PI * k) / n;
    for (let i = 0; i < n; i++) {
      re += d[i] * Math.cos(w * i);
      im -= d[i] * Math.sin(w * i);
    }
    const p = re * re + im * im;
    num += ((k * rate) / n) * p;
    den += p;
  }
  return num / den;
}

describe.each([
  ['thock', renderThock, THOCK_S],
  ['click', renderClick, CLICK_S],
] as const)('%s', (_name, render, seconds) => {
  it.each([8000, 44100, 48000])('is finite, the right length and peaks at -3 dBFS at %i Hz', (rate) => {
    const d = render(rate);
    expect(d.length).toBe(Math.round(seconds * rate));
    expect(d.every(Number.isFinite)).toBe(true);
    const peak = peakOf(d);
    expect(peak).toBeLessThanOrEqual(0.9);
    expect(peak).toBeCloseTo(SYNTH_PEAK, 5);
  });

  it('starts and ends at silence, with no click at either end', () => {
    const d = render(48000);
    expect(Math.abs(d[0])).toBeLessThan(0.01);
    expect(Math.abs(d[d.length - 1])).toBe(0);
    expect(peakOf(d.slice(-48))).toBeLessThan(0.05);
  });

  it('renders the same samples every time', () => {
    expect(render(48000)).toEqual(render(48000));
  });
});

describe('tone colour', () => {
  it('thock is low; click is brighter but still well under a bright tone', () => {
    const rate = 8000;
    const thock = centroid(renderThock(rate), rate);
    const click = centroid(renderClick(rate), rate);
    expect(thock).toBeLessThan(250);
    expect(click).toBeGreaterThan(thock);
    expect(click).toBeLessThan(1200);
  });

  it('thock decays: its last third is far quieter than its first', () => {
    const d = renderThock(48000);
    const third = Math.floor(d.length / 3);
    expect(peakOf(d.slice(-third))).toBeLessThan(peakOf(d.slice(0, third)) * 0.15);
  });
});

// The six sounds modelled on the popular picks: each is checked against its row of the design
// table (docs/superpowers/specs/2026-12-11-original-sounds-design.md), at 48000, 44100 and 96000.

// 44100 is only 8% from 48000, inside most tolerances: a length or pitch fixed in samples passes
// there, so the cross-rate check compares lengths and pitches exactly, and 96000 (twice off) is added.
const RATES = [48000, 44100, 96000] as const;
const fromDb = (db: number) => Math.pow(10, db / 20);
const msOf = (samples: number, rate: number) => (samples * 1000) / rate;
/** The widest search for a sound's main component. */
const LOW_HZ = 30;
const HIGH_HZ = 10000;

/** Time from the peak of the 1 ms RMS envelope (a sliding window) until it first falls `db` below it. */
function decayMs(d: Float32Array, rate: number, db: number): number {
  const w = Math.max(1, Math.round(rate / 1000));
  const env = new Float64Array(Math.max(1, d.length - w + 1));
  let sum = 0;
  for (let i = 0; i < d.length; i++) {
    sum += d[i] * d[i];
    if (i >= w) sum -= d[i - w] * d[i - w];
    if (i >= w - 1) env[i - w + 1] = Math.sqrt(Math.max(0, sum) / w);
  }
  let top = 0;
  for (let i = 1; i < env.length; i++) if (env[i] > env[top]) top = i;
  const floor = env[top] * fromDb(-db);
  let j = top;
  while (j < env.length && env[j] >= floor) j++;
  return msOf(j - top, rate);
}

/** The strongest component from `minHz` to `maxHz`, on a 10 Hz grid, of a Hann-windowed DFT of `fromMs` to `toMs`. */
function strongest(d: Float32Array, rate: number, fromMs: number, toMs: number, minHz: number, maxHz: number) {
  const seg = d.subarray(Math.round((fromMs * rate) / 1000), Math.round((toMs * rate) / 1000));
  const n = seg.length;
  const x = Float64Array.from(seg, (v, i) => v * (0.5 - 0.5 * Math.cos((2 * Math.PI * i) / (n - 1))));
  let best = { hz: minHz, mag: -1 };
  for (let hz = minHz; hz <= maxHz; hz += 10) {
    const w = (2 * Math.PI * hz) / rate;
    const cw = Math.cos(w);
    const sw = Math.sin(w);
    let re = 0;
    let im = 0;
    // cos(w i) and sin(w i) by rotating a unit phasor one step per sample: no trig in the loop
    let c = 1;
    let s = 0;
    for (let i = 0; i < n; i++) {
      re += x[i] * c;
      im -= x[i] * s;
      const next = c * cw - s * sw;
      s = s * cw + c * sw;
      c = next;
    }
    const mag = Math.hypot(re, im);
    if (mag > best.mag) best = { hz, mag };
  }
  return best;
}

function strongestHz(d: Float32Array, rate: number, fromMs: number, toMs: number, minHz: number, maxHz: number): number {
  return strongest(d, rate, fromMs, toMs, minHz, maxHz).hz;
}

/** Mean pitch from the zero crossings between `fromMs` and `toMs`: the half-periods between the first and last, over that time. */
function crossingHz(d: Float32Array, rate: number, fromMs: number, toMs: number): number {
  const at: number[] = [];
  const end = Math.min(d.length, Math.round((toMs * rate) / 1000));
  for (let i = Math.max(1, Math.round((fromMs * rate) / 1000)); i < end; i++) {
    if (d[i - 1] < 0 !== d[i] < 0) at.push((i - 1 + d[i - 1] / (d[i - 1] - d[i])) / rate);
  }
  return (at.length - 1) / (2 * (at[at.length - 1] - at[0]));
}

function within(value: number, target: number, fraction: number): void {
  expect(value).toBeGreaterThanOrEqual(target * (1 - fraction));
  expect(value).toBeLessThanOrEqual(target * (1 + fraction));
}

interface Target {
  /** Length. */
  ms: number;
  /** Time for the 1 ms RMS envelope to fall 20 dB from its peak. */
  fallMs: number;
  /** Strongest component in the first 20 ms. */
  hz: number;
}

/** The checks every new sound shares; call inside its describe. */
function meetsTargets(render: (rate: number) => Float32Array, t: Target): void {
  it.each(RATES)('renders the same samples every time at %i Hz', (rate) => {
    expect(render(rate)).toEqual(render(rate));
  });

  it.each(RATES)('starts audible at once (within 0.25 ms) and ends at zero at %i Hz', (rate) => {
    const d = render(rate);
    expect(peakOf(d.subarray(0, Math.round((0.25 * rate) / 1000)))).toBeGreaterThanOrEqual(fromDb(-50));
    expect(Math.abs(d[d.length - 1])).toBe(0);
  });

  it('lasts as long and sits at the same pitch at every rate', () => {
    const [ref, ...others] = RATES.map((rate) => {
      const d = render(rate);
      return { rate, ms: msOf(d.length, rate), hz: strongestHz(d, rate, 0, 20, LOW_HZ, HIGH_HZ) };
    });
    for (const o of others) {
      expect(Math.abs(o.ms - ref.ms), `length at ${o.rate} Hz`).toBeLessThanOrEqual(0.1);
      expect(Math.abs(o.hz - ref.hz), `strongest component at ${o.rate} Hz`).toBeLessThanOrEqual(Math.max(10, 0.02 * ref.hz));
    }
  });

  it.each(RATES)('peaks at most -1 dBFS at %i Hz', (rate) => {
    const d = render(rate);
    expect(d.every(Number.isFinite)).toBe(true);
    expect(peakOf(d)).toBeLessThanOrEqual(fromDb(-1));
  });

  it.each(RATES)('lasts its target length within 15% at %i Hz', (rate) => {
    within(msOf(render(rate).length, rate), t.ms, 0.15);
  });

  it.each(RATES)('falls 20 dB within 35% of its target time at %i Hz', (rate) => {
    within(decayMs(render(rate), rate, 20), t.fallMs, 0.35);
  });

  it.each(RATES)('its strongest component in the first 20 ms is within 15% of its target frequency at %i Hz', (rate) => {
    within(strongestHz(render(rate), rate, 0, 20, LOW_HZ, HIGH_HZ), t.hz, 0.15);
  });

  it.each(RATES)("its loudest 10 ms is within 3 dB of thock's or louder at %i Hz", (rate) => {
    const loud = loudestRms(render(rate), rate);
    const thock = loudestRms(renderThock(rate), rate);
    expect(20 * Math.log10(loud / thock)).toBeGreaterThanOrEqual(-3);
  });
}

describe('snap', () => {
  meetsTargets(renderSnap, { ms: 30, fallMs: 13, hz: 800 });
});

describe('blop', () => {
  meetsTargets(renderBlop, { ms: 35, fallMs: 18, hz: 800 });

  it.each(RATES)('its peak lands between 2 and 8 ms (a soft rise) at %i Hz', (rate) => {
    const d = renderBlop(rate);
    let at = 0;
    for (let i = 1; i < d.length; i++) if (Math.abs(d[i]) > Math.abs(d[at])) at = i;
    expect(msOf(at, rate)).toBeGreaterThanOrEqual(2);
    expect(msOf(at, rate)).toBeLessThanOrEqual(8);
  });
});

describe('punch', () => {
  meetsTargets(renderPunch, { ms: 30, fallMs: 14, hz: 2400 });

  it.each(RATES)('has a thump near 160 Hz within 12 dB of its loudest component in the first 10 ms at %i Hz', (rate) => {
    const d = renderPunch(rate);
    const low = strongest(d, rate, 0, 10, 30, 400);
    const all = strongest(d, rate, 0, 10, LOW_HZ, HIGH_HZ);
    within(low.hz, 160, 0.25);
    expect(20 * Math.log10(low.mag / all.mag)).toBeGreaterThanOrEqual(-12);
  });
});

describe('chime', () => {
  meetsTargets(renderChime, { ms: 65, fallMs: 5, hz: 1900 });

  it.each(RATES)('is still at or above -50 dBFS at 40 ms at %i Hz', (rate) => {
    const d = renderChime(rate);
    const at = Math.round(0.04 * rate);
    expect(peakOf(d.subarray(at, at + Math.round(rate / 1000)))).toBeGreaterThanOrEqual(fromDb(-50));
  });
});

/** Pitch in the first 15 ms over pitch in the body (40-80 ms), by zero crossings: about 1.4 for a sweep from 150 Hz. */
const sweepRatio = (d: Float32Array, rate: number) => crossingHz(d, rate, 0, 15) / crossingHz(d, rate, 40, 80);

/** A 76 Hz sine with boom's 120 ms decay and no sweep, which the sweep check must reject. */
function flatTone(rate: number): Float32Array {
  const out = new Float32Array(Math.round(0.2 * rate));
  for (let i = 0; i < out.length; i++) out[i] = Math.sin((2 * Math.PI * 76 * i) / rate) * Math.exp(-i / rate / 0.12);
  return out;
}

describe('boom', () => {
  meetsTargets(renderBoom, { ms: 200, fallMs: 100, hz: 100 });

  it.each(RATES)('sweeps down: its pitch in the first 15 ms is at least 1.25 times its pitch at 40-80 ms at %i Hz', (rate) => {
    expect(sweepRatio(renderBoom(rate), rate)).toBeGreaterThanOrEqual(1.25);
  });

  it.each(RATES)('the sweep check rejects a flat 76 Hz tone with the same decay at %i Hz', (rate) => {
    expect(sweepRatio(flatTone(rate), rate)).toBeLessThan(1.25);
  });
});

describe('zip', () => {
  meetsTargets(renderZip, { ms: 350, fallMs: 170, hz: 1100 });
});
