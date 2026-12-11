import { describe, expect, it } from 'vitest';
import { CLICK_S, SYNTH_PEAK, THOCK_S, renderArcade, renderClick, renderGlass, renderMenu, renderSoft, renderThock } from './synth';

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

// The supporter packs (perk 3): three hit sounds and, per pack, its own move, confirm and back.
const PACKS = ['glass', 'arcade', 'soft'] as const;
const MENU = ['move', 'confirm', 'back'] as const;
const packRenders: [string, (rate: number) => Float32Array][] = [
  ['glass hit', renderGlass],
  ['arcade hit', renderArcade],
  ['soft hit', renderSoft],
  ...PACKS.flatMap((p) => MENU.map((n): [string, (rate: number) => Float32Array] => [`${p} ${n}`, (rate) => renderMenu(p, n, rate)])),
];

describe.each(packRenders)('%s', (_name, render) => {
  it.each([8000, 44100, 48000])('is finite, non-silent, at most the peak and at most 0.25 s at %i Hz', (rate) => {
    const d = render(rate);
    expect(d.length).toBeGreaterThan(0);
    expect(d.length).toBeLessThanOrEqual(Math.round(0.25 * rate));
    expect(d.every(Number.isFinite)).toBe(true);
    const peak = peakOf(d);
    expect(peak).toBeLessThanOrEqual(SYNTH_PEAK + 1e-6);
    expect(peak).toBeGreaterThan(SYNTH_PEAK * 0.5);
  });

  it('starts and ends at silence', () => {
    const d = render(48000);
    expect(Math.abs(d[0])).toBeLessThan(0.01);
    expect(Math.abs(d[d.length - 1])).toBe(0);
    expect(peakOf(d.slice(-48))).toBeLessThan(0.05);
  });

  it('renders the same samples every time', () => {
    expect(render(48000)).toEqual(render(48000));
  });
});

describe('pack character', () => {
  const rate = 16000;
  it('glass is bright, soft is muted, arcade sits between them, as hits and as menu sounds', () => {
    const c = (d: Float32Array) => centroid(d, rate);
    expect(c(renderGlass(rate))).toBeGreaterThan(1500);
    expect(c(renderSoft(rate))).toBeLessThan(500);
    expect(c(renderArcade(rate))).toBeGreaterThan(c(renderSoft(rate)));
    expect(c(renderArcade(rate))).toBeLessThan(c(renderGlass(rate)));
    for (const n of MENU) {
      expect(c(renderMenu('glass', n, rate))).toBeGreaterThan(c(renderMenu('soft', n, rate)));
      expect(c(renderMenu('arcade', n, rate))).toBeGreaterThan(c(renderMenu('soft', n, rate)));
    }
  });

  it('arcade is a square wave: its samples sit mostly on a few flat levels', () => {
    const d = renderArcade(48000);
    let flat = 0;
    for (let i = 1; i < d.length; i++) if (d[i] === d[i - 1]) flat++;
    expect(flat / d.length).toBeGreaterThan(0.5);
  });

  it("each pack's move, confirm and back are three different sounds, none of them its hit", () => {
    const hits = { glass: renderGlass, arcade: renderArcade, soft: renderSoft };
    for (const p of PACKS) {
      const all = [hits[p](8000), ...MENU.map((n) => renderMenu(p, n, 8000))].map((d) => Array.from(d).join(','));
      expect(new Set(all).size).toBe(4);
    }
  });
});
