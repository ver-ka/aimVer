import { describe, expect, it } from 'vitest';
import { mulberry32 } from '../sim';
import { throughputOf } from '../sim/fitts';
import { WINSOR_MADS, effectiveThroughput, finderThroughput, winsorise } from './throughput';

function normal(rng: () => number): number {
  return Math.sqrt(-2 * Math.log(1 - rng())) * Math.cos(2 * Math.PI * rng());
}

function block(seed: number, n = 16) {
  const rng = mulberry32(seed);
  const dist = new Float64Array(n);
  const mt = new Float64Array(n);
  const err = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    dist[i] = 3 * Math.exp(Math.log(35 / 3) * rng());
    mt[i] = 300 + 30 * dist[i] * (0.8 + 0.4 * rng());
    err[i] = 0.4 * normal(rng);
  }
  return { dist, mt, err };
}

describe('finder throughput', () => {
  it('is throughputOf when no error lies beyond 3 scaled MADs', () => {
    expect(WINSOR_MADS).toBe(3);
    const err = Float64Array.from([-0.5, -0.3, -0.2, -0.1, 0, 0.1, 0.2, 0.3, 0.5, 0.05]);
    const dist = Float64Array.from([3, 5, 8, 12, 15, 20, 25, 30, 35, 10]);
    const mt = Float64Array.from([300, 350, 400, 450, 500, 550, 600, 650, 700, 420]);
    expect(finderThroughput(10, dist, mt, err)).toBeCloseTo(throughputOf(10, dist, mt, err), 12);
  });

  it('one wild endpoint (a stray click) no longer sets the block', () => {
    let ratioDrill = 0;
    let ratioFinder = 0;
    const seeds = 50;
    for (let seed = 1; seed <= seeds; seed++) {
      const { dist, mt, err } = block(seed);
      const clean = finderThroughput(16, dist, mt, err);
      const drillClean = throughputOf(16, dist, mt, err);
      // The click lands back on the centre: minus the whole distance.
      err[7] = -dist[7];
      ratioDrill += throughputOf(16, dist, mt, err) / drillClean;
      ratioFinder += finderThroughput(16, dist, mt, err) / clean;
    }
    ratioDrill /= seeds;
    ratioFinder /= seeds;
    expect(ratioDrill).toBeLessThan(0.75);
    expect(ratioFinder).toBeGreaterThan(0.85);
  });

  it('a miss still costs: a wider spread of errors still lowers it', () => {
    const { dist, mt, err } = block(3);
    const base = finderThroughput(16, dist, mt, err);
    const wide = err.map((e) => e * 2);
    expect(finderThroughput(16, dist, mt, wide)).toBeLessThan(base);
  });

  it('is 0 below two trials, and allocates nothing given a scratch buffer', () => {
    const { dist, mt, err } = block(4);
    expect(finderThroughput(1, dist, mt, err)).toBe(0);
    const a = finderThroughput(16, dist, mt, err, new Float64Array(16), new Float64Array(16));
    expect(a).toBe(finderThroughput(16, dist, mt, err));
    // The inputs are untouched.
    expect(Array.from(err)).toEqual(Array.from(block(4).err));
  });
});

describe('winsorise and the plain measure', () => {
  it('clamps only what lies beyond 3 scaled MADs of the median', () => {
    const err = [0, 0.1, -0.1, 0.2, -0.2, 0.05, -0.05, -9];
    const out = new Float64Array(8);
    winsorise(8, err, out);
    // median -0.025... sorted: -9,-0.2,-0.1,-0.05,0,0.05,0.1,0.2 -> median -0.025; MAD 0.1 -> lim 0.44478
    expect(Array.from(out.subarray(0, 7))).toEqual(err.slice(0, 7));
    expect(out[7]).toBeCloseTo(-0.025 - 3 * 1.4826 * 0.1, 12);
  });

  it('effectiveThroughput is the ISO measure, the same numbers as the drills', () => {
    const { dist, mt, err } = block(9);
    expect(effectiveThroughput(16, dist, mt, err)).toBeCloseTo(throughputOf(16, dist, mt, err), 12);
  });
});
