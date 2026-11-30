import { describe, expect, it } from 'vitest';
import { throughput, type Trial } from './fitts';

const trial = (errDeg: number): Trial => ({ distanceDeg: 20, mtMs: 500, errDeg });

describe('throughput', () => {
  it('matches the hand-computed value', () => {
    expect(throughput([-1, 1, -1, 1].map(trial))).toBeCloseTo(4.752, 2);
  });

  it('is 0 for fewer than 2 trials', () => {
    expect(throughput([])).toBe(0);
    expect(throughput([trial(1)])).toBe(0);
  });

  it('is finite when every error is zero', () => {
    const v = throughput([0, 0, 0].map(trial));
    expect(Number.isFinite(v)).toBe(true);
    expect(v).toBeGreaterThan(0);
  });
});
