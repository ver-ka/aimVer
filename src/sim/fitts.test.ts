import { describe, expect, it } from 'vitest';
import { throughput, throughputOf, type Trial } from './fitts';
import { mulberry32 } from './rng';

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

  it('floors We: a tiny error SD equals zero error', () => {
    const tiny = throughput([-0.001, 0.001, -0.001, 0.001].map(trial));
    expect(4.133 * 0.00115).toBeLessThan(0.05);
    expect(tiny).toBe(throughput([0, 0, 0, 0].map(trial)));
  });

  it('is 0 when total movement time is not positive', () => {
    const t = (errDeg: number): Trial => ({ distanceDeg: 20, mtMs: 0, errDeg });
    expect(throughput([t(-1), t(1)])).toBe(0);
  });
});

/** Datasets from the seeded rng; expected values were computed with the original `throughput` and are pinned exactly. */
function dataset(seed: number, n: number, kind: 'mixed' | 'zeroErr' | 'zeroMt'): Trial[] {
  const rng = mulberry32(seed);
  const out: Trial[] = [];
  for (let i = 0; i < n; i++) {
    const distanceDeg = 8 + rng() * 40;
    const mtMs = kind === 'zeroMt' ? 0 : 150 + rng() * 900;
    const errDeg = kind === 'zeroErr' ? 0 : (rng() * 2 - 1) * 1.5;
    out.push({ distanceDeg, mtMs, errDeg });
  }
  return out;
}

describe('throughput pinned values', () => {
  const cases: [string, number, number, 'mixed' | 'zeroErr' | 'zeroMt', number][] = [
    ['n=2', 101, 2, 'mixed', 6.126789503070328],
    ['n=3', 102, 3, 'mixed', 5.462627872554827],
    ['n=17', 103, 17, 'mixed', 5.692478028067113],
    ['n=200', 104, 200, 'mixed', 4.841635512863026],
    ['all-zero error', 105, 9, 'zeroErr', 13.893212803905296],
    ['zero movement time', 106, 9, 'zeroMt', 0],
  ];
  it.each(cases)('%s is bit-exact in throughput and throughputOf', (_name, seed, n, kind, expected) => {
    const trials = dataset(seed, n, kind);
    expect(throughput(trials)).toBe(expected);
    expect(
      throughputOf(
        n,
        trials.map((t) => t.distanceDeg),
        trials.map((t) => t.mtMs),
        trials.map((t) => t.errDeg),
      ),
    ).toBe(expected);
  });
});
