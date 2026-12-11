import { describe, expect, it } from 'vitest';
import { loudestRms, matchGain, normalizePeak, trim } from './process';

const RATE = 48000;

/** 100 zeros, then 0.5 decaying over `n` samples, then `tail` zeros. */
function sound(n: number, tail: number): Float32Array {
  const out = new Float32Array(100 + n + tail);
  for (let i = 0; i < n; i++) out[100 + i] = 0.5 * Math.exp(-i / 400);
  return out;
}

describe('trim', () => {
  it('drops leading samples below -50 dBFS so the sound starts at its first louder sample', () => {
    const out = trim(sound(4000, 0), RATE);
    expect(out[0]).toBeCloseTo(0.5, 6);
  });

  it('cuts the tail where it stays below -50 dBFS and fades the last 5 ms to zero', () => {
    const out = trim(sound(4000, 20000), RATE);
    const fade = Math.round(0.005 * RATE);
    expect(out[out.length - 1]).toBe(0);
    // 0.5 * exp(-i / 400) falls under 10^(-50/20) near i = 2300
    expect(out.length).toBeLessThan(2500 + fade);
    expect(out.length).toBeGreaterThan(2000);
  });

  it('with cutMs 200 and fadeMs 40 is at most 200 ms long and silent at its end', () => {
    const long = new Float32Array(RATE).fill(0.5);
    const out = trim(long, RATE, { cutMs: 200, fadeMs: 40 });
    expect(out.length).toBeLessThanOrEqual(0.2 * RATE);
    expect(out[out.length - 1]).toBe(0);
  });
});

describe('normalizePeak', () => {
  it('sets the largest absolute sample to 10^(-1/20)', () => {
    const out = normalizePeak(Float32Array.from([0.1, -0.4, 0.2]), -1);
    expect(Math.max(...Array.from(out, Math.abs))).toBeCloseTo(Math.pow(10, -1 / 20), 6);
  });
});

describe('loudestRms', () => {
  it('finds the loudest 10 ms window', () => {
    const s = new Float32Array(RATE);
    const w = Math.round(0.01 * RATE);
    for (let i = 0; i < w; i++) s[20000 + i] = 0.5 * Math.sin((2 * Math.PI * 1000 * i) / RATE);
    expect(loudestRms(s, RATE)).toBeGreaterThan(0.354 * 0.99);
    expect(loudestRms(s, RATE)).toBeLessThan(0.354 * 1.01);
  });
});

describe('matchGain', () => {
  it('caps the gain at 1 and reports the shortfall in dB', () => {
    expect(matchGain(0.5, 0.25)).toEqual({ gain: 0.5, shortDb: 0 });
    const m = matchGain(0.1, 0.2);
    expect(m.gain).toBe(1);
    expect(m.shortDb).toBeCloseTo(6.02, 2);
  });
});
