import { describe, expect, it } from 'vitest';
import { SYNTH_PEAK } from './synth';
import { ARCADE_CUES, ARCADE_CUE_SECONDS, ARCADE_SYNTHS } from './arcadeSynth';

const peakOf = (d: Float32Array) => d.reduce((m, x) => Math.max(m, Math.abs(x)), 0);

describe('arcade cues', () => {
  it('names the nine cues', () => {
    expect([...ARCADE_CUES].sort()).toEqual(['block', 'break', 'gold', 'incoming', 'ko', 'land', 'send', 'tier', 'win']);
    expect(Object.keys(ARCADE_SYNTHS).sort()).toEqual([...ARCADE_CUES].sort());
    expect(Object.keys(ARCADE_CUE_SECONDS).sort()).toEqual([...ARCADE_CUES].sort());
  });

  it('keeps each cue short', () => {
    for (const cue of ARCADE_CUES) {
      const limit = cue === 'win' ? 1.0 : cue === 'ko' ? 0.8 : 0.6;
      expect(ARCADE_CUE_SECONDS[cue], cue).toBeLessThanOrEqual(limit);
      expect(ARCADE_CUE_SECONDS[cue], cue).toBeGreaterThan(0.05);
    }
  });

  describe.each(ARCADE_CUES.map((c) => [c] as const))('%s', (cue) => {
    it.each([44100, 48000])('is finite, the exact length and peaks at -3 dBFS at %i Hz', (rate) => {
      const d = ARCADE_SYNTHS[cue](rate);
      expect(d).toBeInstanceOf(Float32Array);
      expect(d.length).toBe(Math.round(ARCADE_CUE_SECONDS[cue] * rate));
      expect(d.every(Number.isFinite)).toBe(true);
      expect(peakOf(d)).toBeCloseTo(SYNTH_PEAK, 5);
    });

    it('starts and ends at silence', () => {
      const d = ARCADE_SYNTHS[cue](48000);
      expect(Math.abs(d[0])).toBeLessThan(0.02);
      expect(Math.abs(d[d.length - 1])).toBe(0);
    });

    it('is deterministic', () => {
      expect(ARCADE_SYNTHS[cue](44100)).toEqual(ARCADE_SYNTHS[cue](44100));
    });
  });
});
