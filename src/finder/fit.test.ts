import { describe, expect, it } from 'vitest';
import { mulberry32 } from '../sim';
import { BAD_BLOCK_WEIGHT, Fitter, flagBlocks, invert, type Coeffs } from './fit';

function coeffs(sessions: number): Coeffs {
  return { a: 0, b: 0, d: 0, offsets: new Float64Array(sessions) };
}

describe('invert', () => {
  it('inverts a small matrix with pivoting', () => {
    const m = Float64Array.from([0, 2, 1, 1, 1, 0, 3, 0, 1]);
    const inv = invert(m, 3);
    expect(inv).not.toBeNull();
    for (let i = 0; i < 3; i++) {
      for (let j = 0; j < 3; j++) {
        let s = 0;
        for (let k = 0; k < 3; k++) s += m[i * 3 + k] * inv![k * 3 + j];
        expect(s).toBeCloseTo(i === j ? 1 : 0, 12);
      }
    }
  });

  it('refuses a singular matrix', () => {
    expect(invert(Float64Array.from([1, 2, 2, 4]), 2)).toBeNull();
  });
});

describe('fit', () => {
  const xs = [0.65, 0.81, 1, 1.24, 1.54].map((r) => Math.log(34 * r));
  const order = [3, 0, 4, 1, 2, 2, 1, 4, 0, 3];

  it('recovers a, b, c and the drift d exactly from noiseless blocks, x centred', () => {
    const x = order.map((i) => xs[i]);
    const idx = order.map((_, k) => k);
    const xm = x.reduce((s, v) => s + v, 0) / x.length;
    const truth = { a: -6, b: 1.5, c: 5, d: 0.04 };
    const y = x.map((v, k) => truth.a * (v - xm) ** 2 + truth.b * (v - xm) + truth.c + truth.d * (idx[k] - 4.5));
    const f = new Fitter(x, new Array(10).fill(0), idx, new Array(10).fill(1), 1);
    expect(f.ok).toBe(true);
    expect(f.xMean).toBeCloseTo(xm, 14);
    const c = coeffs(1);
    expect(f.fit(y, c)).toBe(true);
    expect(c.a).toBeCloseTo(truth.a, 9);
    expect(c.b).toBeCloseTo(truth.b, 9);
    expect(c.d).toBeCloseTo(truth.d, 9);
    expect(c.offsets[0]).toBeCloseTo(truth.c, 9);
    // Vertex: -b / 2a in centred x.
    expect(f.vertex(c)).toBeCloseTo(xm + 1.5 / 12, 12);
    expect(f.predict(c, x[0], 0, 0)).toBeCloseTo(y[0], 9);
  });

  it('pools sessions with an offset each', () => {
    const x: number[] = [];
    const s: number[] = [];
    const idx: number[] = [];
    for (let sess = 0; sess < 3; sess++) {
      for (let k = 0; k < 10; k++) {
        x.push(xs[order[k]] + 0.05 * sess);
        s.push(sess);
        idx.push(k);
      }
    }
    const f = new Fitter(x, s, idx, new Array(30).fill(1), 3);
    const xm = f.xMean;
    const im = idx.reduce((a, v) => a + v, 0) / idx.length;
    const off = [4, 4.6, 5.3];
    const y = x.map((v, i) => -3 * (v - xm) ** 2 + 0.2 * (v - xm) + off[s[i]] + 0.02 * (idx[i] - im));
    const c = coeffs(3);
    expect(f.fit(y, c)).toBe(true);
    expect(c.a).toBeCloseTo(-3, 9);
    expect(c.b).toBeCloseTo(0.2, 9);
    expect(c.d).toBeCloseTo(0.02, 9);
    expect(Array.from(c.offsets).map((v) => +v.toFixed(9))).toEqual(off);
  });

  it('weights a point as if it were counted that many times', () => {
    const rng = mulberry32(4);
    const x = order.map((i) => xs[i]);
    const idx = order.map((_, k) => k);
    const y = x.map(() => 5 + rng());
    const w = new Array(10).fill(1);
    w[3] = 2;
    const weighted = coeffs(1);
    const fw = new Fitter(x, new Array(10).fill(0), idx, w, 1);
    fw.fit(y, weighted);
    const dup = coeffs(1);
    const fd = new Fitter([...x, x[3]], new Array(11).fill(0), [...idx, idx[3]], new Array(11).fill(1), 1);
    fd.fit([...y, y[3]], dup);
    // The centring differs (the duplicate moves the mean), so compare what centring leaves alone.
    expect(weighted.a).toBeCloseTo(dup.a, 9);
    expect(weighted.d).toBeCloseTo(dup.d, 9);
    expect(fw.predict(weighted, x[0], 0, idx[0])).toBeCloseTo(fd.predict(dup, x[0], 0, idx[0]), 9);
    expect(fw.predict(weighted, x[5], 0, idx[5])).toBeCloseTo(fd.predict(dup, x[5], 0, idx[5]), 9);
  });

  it('is not ok when the design cannot be solved (too few distinct sens values)', () => {
    const f = new Fitter([1, 1, 2, 2], [0, 0, 0, 0], [0, 1, 2, 3], [1, 1, 1, 1], 1);
    expect(f.ok).toBe(false);
    expect(f.fit([1, 2, 3, 4], coeffs(1))).toBe(false);
  });

  it('allocates nothing per fit beyond its construction (same coefficient object reused)', () => {
    const x = order.map((i) => xs[i]);
    const f = new Fitter(x, new Array(10).fill(0), order.map((_, k) => k), new Array(10).fill(1), 1);
    const c = coeffs(1);
    const offsets = c.offsets;
    f.fit(x.map((v) => v * 2), c);
    expect(c.offsets).toBe(offsets);
  });
});

describe('bad blocks', () => {
  const xs = [0.65, 0.81, 1, 1.24, 1.54].map((r) => Math.log(34 * r));
  const order = [3, 0, 4, 1, 2, 2, 1, 4, 0, 3];
  const x = order.map((i) => xs[i]);
  const idx = order.map((_, k) => k);
  const sess = new Array(10).fill(0);
  const rng = mulberry32(12);
  const base = x.map((v) => 5 - 4 * (v - Math.log(34)) ** 2 + 0.1 * (rng() - 0.5));

  it('flags nothing in a clean session', () => {
    const f = flagBlocks(x, sess, idx, base, new Array(10).fill(0), 1);
    expect(f).toEqual(new Array(10).fill(false));
  });

  it('flags a block more than 3 MADs below the fit at its sens', () => {
    const y = [...base];
    y[6] -= 2;
    const f = flagBlocks(x, sess, idx, y, new Array(10).fill(0), 1);
    expect(f).toEqual(f.map((_, i) => i === 6));
  });

  it('never flags a block for being above the fit', () => {
    const y = [...base];
    y[6] += 2;
    expect(flagBlocks(x, sess, idx, y, new Array(10).fill(0), 1).some(Boolean)).toBe(false);
  });

  it('flags a block when more than half its flicks are misses', () => {
    const miss = new Array(10).fill(0.1);
    miss[2] = 0.5;
    miss[4] = 9 / 16;
    expect(flagBlocks(x, sess, idx, base, miss, 1)).toEqual(base.map((_, i) => i === 4));
  });

  it('a flagged block is kept at half weight', () => {
    expect(BAD_BLOCK_WEIGHT).toBe(0.5);
  });
});
