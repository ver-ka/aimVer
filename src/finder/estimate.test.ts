import { describe, expect, it } from 'vitest';
import { CM360_MAX, CM360_MIN, RATIO, fitCentre, nextPlan, planSession } from './plan';
import {
  FIELLER_Z,
  FLAT_SPREAD,
  FOUND_IN_RANGE,
  REFITS,
  SESSION_DECAY,
  blockScores,
  classify,
  estimate,
  fieller,
  percentile,
  sensRows,
  sessionWeights,
  usableSessions,
  type FinderSessionData,
  type PeakStats,
} from './estimate';
import { FINDER_RULES } from './block';
import { BAD_BLOCK_WEIGHT } from './fit';
import { SYNTHETIC_RATIO, syntheticFirst, syntheticSession, type Curve } from './synthetic';

const CENTRE = 34;

/** See 'pinned recovery rates by curvature'. */
const PINNED_RATES: Record<string, { found: number; flat: number; edge: number; covered: number; toward: number }> = {
  '1.6': { found: 200, flat: 0, edge: 0, covered: 184, toward: 1 },
  '0.9': { found: 177, flat: 23, edge: 0, covered: 167, toward: 0.93 },
  '0.5': { found: 71, flat: 120, edge: 9, covered: 62, toward: 0.57 },
  '0.3': { found: 27, flat: 161, edge: 12, covered: 20, toward: 0.34 },
  '0': { found: 1, flat: 173, edge: 26, covered: 1, toward: 0.12 },
};

/**
 * `session` with a return after every flick: the flick's own distance (or `distance`), an endpoint error from `err(i)`
 * and a movement time of `mt(cm360, i)` ms, i the flick's place in its block.
 */
function withReturns(
  session: FinderSessionData, mt: (cm360: number, i: number) => number, err: (i: number) => number, distance?: number,
): FinderSessionData {
  return {
    ...session,
    blocks: session.blocks.map((b) => {
      const n = b.distanceDeg.length;
      const at = (f: (i: number) => number) => Array.from({ length: n }, (_, i) => f(i));
      return { ...b, returns: { distanceDeg: distance === undefined ? Array.from(b.distanceDeg) : at(() => distance), mtMs: at((i) => mt(b.cm360, i)), errDeg: at(err), hit: at(() => 1) } };
    }),
  };
}

/** A peak inside the first session's range, warming up as it goes. */
const PEAKED: Curve = { peakCm: 30, peak: 5, curvature: 1.6, drift: 0.02 };

describe('percentile', () => {
  it('interpolates linearly between order statistics', () => {
    const a = Float64Array.from([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11]);
    expect(percentile(a, 0.1)).toBeCloseTo(2, 12);
    expect(percentile(a, 0.9)).toBeCloseTo(10, 12);
    expect(percentile(Float64Array.from([1, 2]), 0.5)).toBeCloseTo(1.5, 12);
  });

  it('a percentile that falls on or between an edge refit is past that edge', () => {
    expect(percentile(Float64Array.from([-Infinity, 1, 2]), 0.25)).toBe(-Infinity);
    expect(percentile(Float64Array.from([-Infinity, 1, 2]), 0.5)).toBe(1);
    expect(percentile(Float64Array.from([1, 2, Infinity]), 0.75)).toBe(Infinity);
    expect(percentile(Float64Array.from([Infinity, Infinity]), 0.5)).toBe(Infinity);
  });
});

/** A fit peaking at `cm` (a = -8, b = 0 about it) with the refits' variances given. */
function peakAt(cm: number, vbb: number, vaa = 1, vab = 0): PeakStats {
  return { a: -8, b: 0, vaa, vbb, vab, xMean: Math.log(cm) };
}

describe('fieller', () => {
  it('inverts the peak test: every v with (b + 2av)^2 <= z^2 Var(b + 2av)', () => {
    expect(FIELLER_Z).toBeCloseTo(1.2816, 4);
    const st: PeakStats = { a: -6, b: 0.9, vaa: 2, vbb: 0.3, vab: -0.2, xMean: Math.log(34) };
    const f = fieller(st)!;
    const z2 = FIELLER_Z ** 2;
    const g = (v: number) => (st.b + 2 * st.a * v) ** 2 - z2 * (st.vbb + 4 * v * st.vab + 4 * v * v * st.vaa);
    const lo = Math.log(f.lo) - st.xMean;
    const hi = Math.log(f.hi) - st.xMean;
    expect(g(lo)).toBeCloseTo(0, 9);
    expect(g(hi)).toBeCloseTo(0, 9);
    expect(g((lo + hi) / 2)).toBeLessThan(0);
    // The fitted peak lies inside.
    const v = -st.b / (2 * st.a);
    expect(v).toBeGreaterThan(lo);
    expect(v).toBeLessThan(hi);
  });

  it('widens with the refits variance, and has no bounds when a is not clearly below 0', () => {
    const narrow = fieller(peakAt(34, 0.01))!;
    const wide = fieller(peakAt(34, 0.5))!;
    expect(wide.hi - wide.lo).toBeGreaterThan(narrow.hi - narrow.lo);
    expect(fieller(peakAt(34, 0.01, 50))).toBeNull();
  });
});

/** n refit positions: `slow` past the slow edge, `fast` past the fast edge, the rest spread evenly over [lo, hi] cm/360. */
function positions(n: number, lo: number, hi: number, slow = 0, fast = 0): Float64Array {
  const a = new Float64Array(n);
  const mid = n - slow - fast;
  for (let i = 0; i < mid; i++) a[i] = mid === 1 ? lo : lo + ((hi - lo) * i) / (mid - 1);
  for (let i = 0; i < slow; i++) a[mid + i] = Infinity;
  for (let i = 0; i < fast; i++) a[mid + slow + i] = -Infinity;
  return a;
}

describe('classify', () => {
  const inside = () => positions(1000, 31, 37);

  it('found: a bounded Fieller range inside the tested range and within +-25% of the fitted peak; reports the peak', () => {
    const st = peakAt(34, 0.01);
    const c = classify(inside(), 22, 52, st);
    const f = fieller(st)!;
    expect(c.state).toBe('found');
    expect(c.edge).toBeNull();
    expect(c.cm360).toBeCloseTo(34, 9);
    expect(c.low).toBeCloseTo(f.lo, 12);
    expect(c.high).toBeCloseTo(f.hi, 12);
    expect(c.lowOpen || c.highOpen).toBe(false);
    expect(c.canContinue).toBe(true);
  });

  it('flat: a Fieller range wider than +-25% of the peak', () => {
    expect(classify(inside(), 22, 52, peakAt(34, 0.5)).state).toBe('found');
    const c = classify(inside(), 22, 52, peakAt(34, 14));
    expect(fieller(peakAt(34, 14))!.hi / 34).toBeGreaterThan(1 + FLAT_SPREAD);
    expect(c.state).toBe('flat');
    expect(c.cm360).toBeCloseTo(34, 9);
  });

  it('flat: a Fieller range past the tested range, that end shown as the bound and open', () => {
    const c = classify(inside(), 22, 52, peakAt(48, 2));
    expect(c.state).toBe('flat');
    expect(c.highOpen).toBe(true);
    expect(c.high).toBe(52);
    expect(c.lowOpen).toBe(false);
  });

  it('flat: no bounded range at all, both ends open', () => {
    const c = classify(inside(), 22, 52, peakAt(34, 0.01, 50));
    expect(c.state).toBe('flat');
    expect([c.low, c.high, c.lowOpen, c.highOpen]).toEqual([22, 52, true, true]);
  });

  it('flat: the fit has no peak in range, valued at the refits 50th', () => {
    const c = classify(positions(1001, 30, 38), 22, 52, { ...peakAt(34, 0.01), a: 3 });
    expect(c.state).toBe('flat');
    expect(c.cm360).toBeCloseTo(34, 9);
  });

  it('found also needs at least 95% of refits peaking in range, else flat', () => {
    expect(FOUND_IN_RANGE).toBe(0.95);
    const st = peakAt(34, 0.01);
    expect(classify(positions(1000, 31, 37, 60), 22, 52, st).state).toBe('flat');
    expect(classify(positions(1000, 31, 37, 0, 60), 22, 52, st).state).toBe('flat');
    expect(classify(positions(1000, 31, 37, 50), 22, 52, st).state).toBe('found');
  });

  it('edge: the 50th past an edge with the other tail closed, whichever side', () => {
    const st = peakAt(34, 0.01, 50);
    const slow = classify(positions(1000, 30, 38, 600), 22, 52, st);
    expect(slow.state).toBe('edge');
    expect(slow.edge).toBe('slower');
    expect(slow.cm360).toBe(52);
    const fast = classify(positions(1000, 30, 38, 0, 501), 22, 52, st);
    expect(fast.state).toBe('edge');
    expect(fast.edge).toBe('faster');
    expect(fast.cm360).toBe(22);
  });

  it('a 50th past one edge with the other tail past the other edge is flat, not an edge', () => {
    const st = peakAt(34, 0.01, 50);
    const both = classify(positions(1000, 30, 38, 600, 150), 22, 52, st);
    expect(both.state).toBe('flat');
    expect(both.edge).toBeNull();
    expect(classify(positions(1000, 30, 38, 150, 600), 22, 52, st).state).toBe('flat');
    // The other tail just closed: still an edge.
    expect(classify(positions(1000, 30, 38, 600, 99), 22, 52, st).state).toBe('edge');
  });

  it('an edge already at the 10 or 120 bound offers no continue; one inside does', () => {
    const st = peakAt(34, 0.01, 50);
    expect(classify(positions(1000, 90, 100, 700), 78, CM360_MAX, st).canContinue).toBe(false);
    expect(classify(positions(1000, 11, 12, 0, 700), CM360_MIN, 23, st).canContinue).toBe(false);
    expect(classify(positions(1000, 90, 100, 700), 70, 110, st).canContinue).toBe(true);
    expect(classify(positions(1000, 11, 12, 0, 700), 10.5, 23, st).canContinue).toBe(true);
    expect(classify(positions(1000, 90, 100, 150), 78, CM360_MAX, st).canContinue).toBe(true);
  });
});

describe('usable sessions', () => {
  it('drops other rules versions, incomplete blocks, blocks under two scored flicks and emptied sessions', () => {
    const { session } = syntheticFirst(PEAKED, CENTRE, 1);
    const short = { ...session.blocks[1], distanceDeg: [1, 2, 3, 4, 5], mtMs: [1, 2, 3, 4, 5], errDeg: [0, 0, 0, 0, 0], hit: [1, 1, 1, 1, 1] };
    const blocks = session.blocks.map((b, i) => (i === 0 ? { ...b, complete: false } : i === 1 ? short : b));
    const out = usableSessions([
      withReturns({ rules: FINDER_RULES, blocks }, () => 300, () => 0),
      { rules: FINDER_RULES + 1, blocks: session.blocks },
      { blocks: [] },
      { blocks: session.blocks },
    ]);
    expect(out).toHaveLength(2);
    expect(out[0].blocks).toHaveLength(8);
    expect(out[1].blocks).toHaveLength(10);
    // The estimate pools only those.
    const e = estimate([{ rules: FINDER_RULES + 1, blocks: session.blocks }, { blocks: [] }, session], { seed: 1, refits: 50 })!;
    expect(e.fit.offsets).toHaveLength(1);
    expect(estimate([{ rules: FINDER_RULES + 1, blocks: session.blocks }])).toBeNull();
  });

  it('a block of the current rules without a return for every flick is left out, not scored on its flicks alone', () => {
    const { session } = syntheticFirst(PEAKED, CENTRE, 1);
    const full = withReturns(session, () => 300, (i) => 0.1 * (i % 3));
    const cut = (r: NonNullable<FinderSessionData['blocks'][number]['returns']>, key: 'distanceDeg' | 'mtMs' | 'errDeg') => ({ ...r, [key]: Array.from(r[key]).slice(1) });
    const blocks = full.blocks.map((b, i) =>
      i === 0 ? { ...b, returns: undefined } : i === 1 ? { ...b, returns: cut(b.returns!, 'distanceDeg') } : i === 2 ? { ...b, returns: cut(b.returns!, 'mtMs') } : i === 3 ? { ...b, returns: cut(b.returns!, 'errDeg') } : b,
    );
    const [kept] = usableSessions([{ rules: FINDER_RULES, blocks }]);
    expect(kept.blocks.map((b) => b.index)).toEqual([4, 5, 6, 7, 8, 9]);
    // A whole session of the current rules with no returns is no session: nothing to estimate.
    expect(usableSessions([{ rules: FINDER_RULES, blocks: session.blocks }])).toEqual([]);
    expect(estimate([{ rules: FINDER_RULES, blocks: session.blocks }])).toBeNull();
    // Data with no rules version (synthetic) may have no returns at all, but not returns that do not match.
    expect(usableSessions([{ blocks: session.blocks }])[0].blocks).toHaveLength(10);
    expect(usableSessions([{ blocks }])[0].blocks.map((b) => b.index)).toEqual([0, 4, 5, 6, 7, 8, 9]);
  });
});

describe('block scores', () => {
  it('scores each block by throughput over its scored flicks and flags none in clean data', () => {
    const { session } = syntheticFirst(PEAKED, CENTRE, 1);
    const s = blockScores([session]);
    expect(s).toHaveLength(10);
    for (const b of s) {
      // Plausible bits/s; the 1.35 step puts the outer values 1.82x from the centre, well off the peak.
      expect(b.throughput).toBeGreaterThan(0.5);
      expect(b.throughput).toBeLessThan(8);
      expect(b.weight).toBe(b.flagged ? 0.5 : 1);
    }
    expect(s.map((b) => b.index)).toEqual([0, 1, 2, 3, 4, 5, 6, 7, 8, 9]);
  });

  it('a block with returns scores its flicks throughput and its returns, the returns at 0.3', () => {
    const { session } = syntheticFirst(PEAKED, CENTRE, 1);
    const flicks = blockScores([session]);
    // Returns the reverse of the flicks in each block: the same throughput in another order of flicks.
    const mirrored: FinderSessionData = {
      blocks: session.blocks.map((b) => {
        const k = b.unscored;
        const rev = (a: ArrayLike<number>) => [...Array.from(a).slice(0, k), ...Array.from(a).slice(k).reverse()];
        return { ...b, returns: { distanceDeg: rev(b.distanceDeg), mtMs: rev(b.mtMs), errDeg: rev(b.errDeg), hit: rev(b.hit) } };
      }),
    };
    blockScores([mirrored]).forEach((b, i) => expect(b.throughput).toBeCloseTo(flicks[i].throughput, 9));
    // Returns twice as fast as that: 0.7 of one throughput and 0.3 of the other, not a throughput of the two pooled.
    const fast: FinderSessionData = { blocks: mirrored.blocks.map((b) => ({ ...b, returns: { ...b.returns!, mtMs: Array.from(b.returns!.mtMs, (v) => v / 2) } })) };
    blockScores([fast]).forEach((b, i) => expect(b.throughput).toBeCloseTo(1.3 * flicks[i].throughput, 9));
  });

  it('a block with most flicks missed is flagged and halved', () => {
    const { session } = syntheticFirst(PEAKED, CENTRE, 1);
    const blocks = session.blocks.map((b, i) => (i === 3 ? { ...b, hit: Array.from(b.hit, () => 0) } : b));
    const s = blockScores([{ blocks }]);
    expect(s[3].flagged).toBe(true);
    expect(s[3].weight).toBe(0.5);
  });
});

// The recovery tests run hundreds of estimates: give them room when the whole suite runs at once.
describe('estimate', { timeout: 60000 }, () => {
  it('is deterministic by seed, and differs with it', () => {
    const { session } = syntheticFirst(PEAKED, CENTRE, 3);
    const a = estimate([session], { seed: 7 });
    const b = estimate([session], { seed: 7 });
    const c = estimate([session], { seed: 8 });
    expect(a).toEqual(b);
    expect(a!.low).not.toBe(c!.low);
  });

  it('the returns feed the fit: flicks that are flat across sens and returns that peak give a peak', () => {
    const FLAT: Curve = { peakCm: 30, peak: 5, curvature: 0, drift: 0 };
    let found = 0;
    let near = 0;
    for (let seed = 1; seed <= 20; seed++) {
      const { session } = syntheticFirst(FLAT, CENTRE, seed);
      expect(estimate([session], { seed })!.state).not.toBe('found');
      // Returns slower by 12 x (ln of the distance from 30 cm)^2, with a little noise by flick.
      const peaked = withReturns(session, (cm, i) => 300 * (1 + 12 * Math.log(cm / 30) ** 2) * (1 + 0.02 * ((i * 7) % 5)), (i) => 0.3 * (((i * 5) % 7) - 3));
      const e = estimate([peaked], { seed })!;
      expect(e.fit.a).toBeLessThan(0);
      if (e.state === 'found') found++;
      if (Math.abs(Math.log(e.cm360 / 30)) < 0.1) near++;
    }
    expect(found).toBeGreaterThanOrEqual(10);
    expect(near).toBeGreaterThanOrEqual(15);
  });

  it('resamples a flick and its return together, on the draws the flicks alone would take', () => {
    const { session } = syntheticFirst(PEAKED, CENTRE, 3);
    const alone = estimate([session], { seed: 7 })!;
    // Returns that score the same whatever is drawn (one distance, one time, no spread): every block's
    // score is 0.7 of its flicks' throughput plus a constant, so the fit scales by 0.7 and its variance by 0.49.
    const same = estimate([withReturns(session, () => 300, () => 0, 10)], { seed: 7 })!;
    expect(same.fit.a).toBeCloseTo(0.7 * alone.fit.a, 9);
    expect(same.fit.b).toBeCloseTo(0.7 * alone.fit.b, 9);
    expect(same.fit.vaa).toBeCloseTo(0.49 * alone.fit.vaa, 9);
    expect(same.fit.vbb).toBeCloseTo(0.49 * alone.fit.vbb, 9);
    expect(same.cm360).toBeCloseTo(alone.cm360, 9);
    expect(same.low).toBeCloseTo(alone.low, 9);
    expect(same.high).toBeCloseTo(alone.high, 9);
    expect(same.state).toBe(alone.state);
  });

  it('every refit draws a flick with its own return: returns that copy their flicks change nothing, returns that copy the next flick do', () => {
    const { session } = syntheticFirst(PEAKED, CENTRE, 3);
    const alone = estimate([session], { seed: 7 })!;
    const copyOf = (shift: number): FinderSessionData => ({
      blocks: session.blocks.map((b) => {
        const k = b.unscored;
        const m = b.distanceDeg.length - k;
        // Return k + j is flick k + (j + shift) mod m; the unscored ones are their own flicks.
        const from = (a: ArrayLike<number>) => Array.from(a, (_, i) => (i < k ? a[i] : a[k + ((i - k + shift) % m)]));
        return { ...b, returns: { distanceDeg: from(b.distanceDeg), mtMs: from(b.mtMs), errDeg: from(b.errDeg), hit: from(b.hit) } };
      }),
    });
    // Paired: each resampled block holds the same flicks twice, so 0.7 x + 0.3 x = x in every refit.
    const paired = estimate([copyOf(0)], { seed: 7 })!;
    for (const key of ['a', 'b', 'vaa', 'vbb', 'vab'] as const) expect(paired.fit[key]).toBeCloseTo(alone.fit[key], 9);
    expect(paired.low).toBeCloseTo(alone.low, 9);
    expect(paired.high).toBeCloseTo(alone.high, 9);
    expect(paired.cm360).toBeCloseTo(alone.cm360, 9);
    expect([paired.inRange, paired.slower, paired.faster]).toEqual([alone.inRange, alone.slower, alone.faster]);
    // Shifted by one: every block as played scores the same (the same 16 flicks, in another order), so
    // the fit on the data is unchanged, but a resample now draws a flick with another flick's values as
    // its return, and the refits spread less (two partly independent throughputs averaged).
    const shifted = estimate([copyOf(1)], { seed: 7 })!;
    expect(shifted.fit.a).toBeCloseTo(alone.fit.a, 9);
    expect(shifted.fit.b).toBeCloseTo(alone.fit.b, 9);
    expect(shifted.fit.vaa).toBeLessThan(0.95 * alone.fit.vaa);
    expect(shifted.fit.vbb).toBeLessThan(0.95 * alone.fit.vbb);
  });

  it('runs 1000 refits by default and accounts for each', () => {
    const { session } = syntheticFirst(PEAKED, CENTRE, 3);
    const e = estimate([session])!;
    expect(REFITS).toBe(1000);
    expect(e.refits).toBe(1000);
    expect(e.inRange + e.slower + e.faster).toBe(1000);
  });

  it('recovers a known peak (with noise and drift) inside its 80% range in most seeds, and calls it found', () => {
    let covered = 0;
    let found = 0;
    const seeds = 40;
    for (let seed = 1; seed <= seeds; seed++) {
      const { session } = syntheticFirst(PEAKED, CENTRE, seed);
      const e = estimate([session], { seed })!;
      if (e.state !== 'found') continue;
      found++;
      if (e.low <= PEAKED.peakCm && PEAKED.peakCm <= e.high) covered++;
    }
    console.log(`known peak, ${seeds} seeds: found ${found}, truth in range ${covered}`);
    expect(covered / seeds).toBeGreaterThanOrEqual(0.7);
    expect(found / seeds).toBeGreaterThanOrEqual(0.7);
  });

  it('a found result is the bootstrap 50th percentile, inside its closed range, within +-25%', () => {
    for (let seed = 1; seed <= 20; seed++) {
      const { session } = syntheticFirst(PEAKED, CENTRE, seed);
      const e = estimate([session], { seed })!;
      if (e.state !== 'found') continue;
      expect(e.low!).toBeLessThanOrEqual(e.cm360);
      expect(e.high!).toBeGreaterThanOrEqual(e.cm360);
      expect(e.high! / e.cm360).toBeLessThanOrEqual(1 + FLAT_SPREAD);
      expect(e.low! / e.cm360).toBeGreaterThanOrEqual(1 - FLAT_SPREAD);
      expect(e.edge).toBeNull();
      expect(e.lowOpen || e.highOpen).toBe(false);
      expect(e.next).toEqual({ state: 'found', estimate: e.cm360 });
    }
  });

  it('a peak past the slow end is an edge, slower, and the next session centres on the slowest value tested (moved to fit its set in 10-120)', () => {
    const slow: Curve = { peakCm: 80, peak: 5, curvature: 1.6, drift: 0 };
    let edges = 0;
    for (let seed = 1; seed <= 20; seed++) {
      const { plan, session } = syntheticFirst(slow, CENTRE, seed);
      const e = estimate([session], { seed })!;
      if (e.state !== 'edge') continue;
      edges++;
      expect(e.edge).toBe('slower');
      expect(e.cm360).toBe(plan.values[4]);
      expect(e.next).toEqual({ state: 'edge', edge: 'slower', edgeCm: plan.values[4] });
      expect(nextPlan(e.next, 1).centre).toBe(fitCentre(plan.values[4], RATIO));
      expect(e.canContinue).toBe(true);
    }
    console.log(`peak at 80 (tested to 52), 20 seeds: edge slower ${edges}`);
    expect(edges).toBeGreaterThanOrEqual(18);
  });

  it('a peak past the fast end is an edge, faster', () => {
    const fast: Curve = { peakCm: 14, peak: 5, curvature: 1.6, drift: 0 };
    let edges = 0;
    for (let seed = 1; seed <= 20; seed++) {
      const { plan, session } = syntheticFirst(fast, CENTRE, seed);
      const e = estimate([session], { seed })!;
      if (e.state === 'edge' && e.edge === 'faster' && e.cm360 === plan.values[0]) edges++;
    }
    console.log(`peak at 14 (tested from 22), 20 seeds: edge faster ${edges}`);
    expect(edges).toBeGreaterThanOrEqual(18);
  });

  it('a shallow peak over a wide pooled range is flat: its range is wider than +-25%', () => {
    // Two sessions far apart (as after an edge follow-up) pool to 14-92 cm/360; the curve barely bends.
    const shallow: Curve = { peakCm: 36, peak: 5, curvature: 0.2, drift: 0 };
    let flat = 0;
    const seeds = 40;
    for (let seed = 1; seed <= seeds; seed++) {
      const a = syntheticFirst(shallow, 22, seed, { mtNoise: 0.4 }).session;
      const b = syntheticFirst(shallow, 60, seed + 1000, { mtNoise: 0.4 }).session;
      const e = estimate([a, b], { seed })!;
      if (e.state !== 'flat') continue;
      flat++;
      expect(e.lowOpen || e.highOpen || e.high / e.cm360 > 1 + FLAT_SPREAD || e.low / e.cm360 < 1 - FLAT_SPREAD).toBe(true);
      expect(e.edge).toBeNull();
      expect(e.next).toEqual({ state: 'flat', estimate: e.cm360 });
    }
    console.log(`shallow peak over a wide pooled range, ${seeds} seeds: flat ${flat}`);
    expect(flat / seeds).toBeGreaterThanOrEqual(0.5);
  });

  /**
   * The limits, pinned. Peak at 30 cm/360, one session centred on 34 (values 22-52), drift +0.02 bits/s a
   * block, 200 seeds, 400 refits each. `covered` counts found results whose 80% range holds 30.
   * `toward` is how far found values sit from the session centre towards the truth, on average (1 at the
   * truth, 0 at the centre), to two places. A shallower curve is found less often, and when it is, its range covers the truth less often and its
   * value sits nearer the session centre: a found result on a shallow curve is a selected one. No rule
   * tried makes the 80% hold there (see the report). A curve with no peak is found in under 5%: "never"
   * is not reachable with honest noise.
   * Change these numbers only knowingly: any change to the task, the measure or the rules moves them.
   */
  it('pinned recovery rates by curvature', () => {
    const rows: Record<string, { found: number; flat: number; edge: number; covered: number; toward: number }> = {};
    for (const curvature of [1.6, 0.9, 0.5, 0.3, 0]) {
      const row = { found: 0, flat: 0, edge: 0, covered: 0, toward: 0 };
      for (let seed = 1; seed <= 200; seed++) {
        const e = estimate([syntheticFirst({ peakCm: 30, peak: 5, curvature, drift: 0.02 }, CENTRE, seed).session], { seed, refits: 400 })!;
        row[e.state]++;
        if (e.state !== 'found') continue;
        if (e.low <= 30 && 30 <= e.high) row.covered++;
        row.toward += Math.log(e.cm360 / CENTRE) / Math.log(30 / CENTRE);
      }
      row.toward = row.found === 0 ? 0 : Math.round((100 * row.toward) / row.found) / 100;
      rows[String(curvature)] = row;
    }
    console.log(`recovery by curvature, 200 seeds: ${JSON.stringify(rows)}`);
    expect(rows).toEqual(PINNED_RATES);
    // The bars the spec sets.
    expect(rows['1.6'].found / 200).toBeGreaterThanOrEqual(0.7);
    expect(rows['1.6'].covered / rows['1.6'].found).toBeGreaterThanOrEqual(0.8);
    expect(rows['0'].found / 200).toBeLessThan(0.05);
  });

  it('a no-peak curve with drift is found in under 5% of 200 seeds too', () => {
    const none: Curve = { peakCm: CENTRE, peak: 5, curvature: 0, drift: 0.03 };
    let found = 0;
    for (let seed = 1; seed <= 200; seed++) {
      const { session } = syntheticFirst(none, CENTRE, seed);
      if (estimate([session], { seed, refits: 400 })!.state === 'found') found++;
    }
    console.log(`no peak with drift, 200 seeds: found ${found}`);
    expect(found / 200).toBeLessThan(0.05);
  });

  it('pools sessions with an offset each: a refinement at the same ratio, re-centred, narrows the range', () => {
    const firstW: number[] = [];
    const bothW: number[] = [];
    for (let seed = 1; seed <= 20; seed++) {
      const { session } = syntheticFirst(PEAKED, CENTRE, seed);
      const first = estimate([session], { seed, refits: 400 })!;
      if (first.state !== 'found') continue;
      // The app's next plan: the finder's own ratio, centred on the estimate. The synthetic second session keeps the curves' step.
      expect(nextPlan(first.next, seed + 100).ratio).toBe(RATIO);
      expect(nextPlan(first.next, seed + 100).centre).toBe(fitCentre(first.cm360, RATIO));
      const plan = planSession(first.cm360, SYNTHETIC_RATIO, seed + 100);
      // The second session runs 0.3 bits/s lower overall (another day); the offset absorbs it.
      const second = syntheticSession({ ...PEAKED, peak: PEAKED.peak - 0.3 }, plan, seed + 200);
      const both = estimate([session, second], { seed, refits: 400 })!;
      expect(both.fit.offsets).toHaveLength(2);
      firstW.push(Math.log(first.high / first.low));
      bothW.push(Math.log(both.high / both.low));
    }
    const median = (a: number[]) => [...a].sort((x, y) => x - y)[a.length >> 1];
    console.log(`median width ln(high/low): one session ${median(firstW).toFixed(3)}, two ${median(bothW).toFixed(3)}`);
    expect(firstW.length).toBeGreaterThan(10);
    expect(median(bothW)).toBeLessThan(0.8 * median(firstW));
  });

  it('pools a stored 1.24 session with a 1.35 one by each block\'s own cm/360, assuming no shared ratio', () => {
    const old = planSession(CENTRE, 1.24, 7);
    const wide = planSession(CENTRE, 1.35, 8);
    expect(old.values[4] / old.values[2]).toBeCloseTo(1.24 ** 2, 12);
    expect(wide.values[4] / wide.values[2]).toBeCloseTo(1.35 ** 2, 12);
    const a = syntheticSession(PEAKED, old, 11);
    const b = syntheticSession(PEAKED, wide, 12);
    const rows = sensRows([a, b]);
    // Every distinct tested value of both sessions is its own row, none merged or dropped.
    const want = new Set([...old.values, ...wide.values].map((v) => v.toFixed(6)));
    expect(new Set(rows.map((r) => r.cm360.toFixed(6)))).toEqual(want);
    const scores = blockScores([a, b]);
    expect(scores.filter((s) => s.session === 0).map((s) => s.cm360).sort((x, y) => x - y)).toEqual([...old.values, ...old.values].sort((x, y) => x - y));
    expect(scores.filter((s) => s.session === 1).map((s) => s.cm360).sort((x, y) => x - y)).toEqual([...wide.values, ...wide.values].sort((x, y) => x - y));
    const both = estimate([a, b], { seed: 3, refits: 400 })!;
    expect(both.fit.offsets).toHaveLength(2);
    expect(both.cm360).toBeGreaterThan(old.values[0]);
    expect(both.cm360).toBeLessThan(wide.values[4]);
    expect(Math.abs(Math.log(both.cm360 / PEAKED.peakCm))).toBeLessThan(0.25);
  });

  it('is null without enough blocks to fit', () => {
    const { session } = syntheticFirst(PEAKED, CENTRE, 1);
    expect(estimate([])).toBeNull();
    expect(estimate([{ blocks: session.blocks.slice(0, 2) }])).toBeNull();
  });

  it(`runs ${REFITS} refits over three pooled sessions quickly (the fastest of seven under 200 ms of this thread's CPU time)`, () => {
    const sessions: FinderSessionData[] = [];
    // With returns, as the app's records have: two throughputs per block and refit.
    for (let s = 0; s < 3; s++) {
      sessions.push(withReturns(syntheticFirst(PEAKED, CENTRE * (1 + 0.05 * s), 10 + s).session, (cm, i) => 250 + 9 * ((i * 7) % 11), (i) => 0.2 * (((i * 5) % 7) - 3)));
    }
    estimate(sessions, { seed: 1 }); // warm the JIT, as a second result view would be
    const cpu: number[] = [];
    const wall: number[] = [];
    for (let i = 0; i < 7; i++) {
      const c0 = process.threadCpuUsage();
      const t0 = performance.now();
      estimate(sessions, { seed: i + 1 });
      wall.push(performance.now() - t0);
      const c = process.threadCpuUsage(c0);
      cpu.push((c.user + c.system) / 1000);
    }
    cpu.sort((a, b) => a - b);
    wall.sort((a, b) => a - b);
    console.log(`bootstrap, 3 sessions x 10 blocks, ${REFITS} refits: cpu min ${cpu[0].toFixed(2)} ms, median ${cpu[3].toFixed(2)} ms; wall min ${wall[0].toFixed(2)} ms`);
    // The work, not the machine's load: this thread's CPU time, which other processes and the suite's
    // other files do not stretch as they stretch the wall clock (under a loaded suite the wall clock's
    // fastest of seven reached 204 ms). It costs about 50 to 60 ms on one of the M1's performance cores
    // and about 110 ms when the worker runs on an efficiency core, so the bound still catches a
    // regression of two times there and of three to four times on a fast core.
    expect(cpu[0]).toBeLessThan(200);
  });
});

/**
 * Five pooled sessions against PEAKED, re-centred around it, each a little lower overall (another day),
 * with one block of the third session missed throughout (flagged, half weight).
 */
function fiveSessions(): FinderSessionData[] {
  const centres = [34, 30, 32, 28, 31];
  return centres.map((c, k) => {
    const s = syntheticSession({ ...PEAKED, peak: PEAKED.peak - 0.1 * k }, planSession(c, SYNTHETIC_RATIO, 40 + k), 500 + k);
    return k === 2 ? { blocks: s.blocks.map((b, i) => (i === 6 ? { ...b, hit: Array.from(b.hit, () => 0) } : b)) } : s;
  });
}

/** `estimate(fiveSessions(), { seed: 9 })` as computed before rolling weights (equal weights, every session 1). */
const BEFORE_ROLLING = {
  state: 'found', edge: null, cm360: 29.942453623287058, low: 29.56630724513412, high: 30.31070438567444, lowOpen: false, highOpen: false, canContinue: true,
  refits: 1000, inRange: 1000, slower: 0, faster: 0, testedMin: 15.363511659807953, testedMax: 61.96500000000001,
  fit: {
    a: -8.181017173630387, b: -0.5337259242470433, d: -0.0005130759893208561,
    offsets: [5.130331832943258, 5.101064026898665, 5.005012817733172, 5.05197109330624, 4.827819141462489],
    xMean: 3.431897104747676, indexMean: 4.5, vertexCm: 29.942453623287058, vaa: 0.21375171513736743, vbb: 0.023752643556167408, vab: -0.0030097087474995985,
  },
  next: { state: 'found', estimate: 29.942453623287058 },
};
const BEFORE_ROLLING_BLOCKS = { n: 50, throughput: 175.8891395044256, weight: 49.5, missShare: 12.0625, flagged: [26] };

/** Two sessions on one plan (20-67 cm/360), true peaks `first` then `second`, little noise, no drift. */
function twoPeaks(first: number, second: number): FinderSessionData[] {
  const plan = planSession(Math.sqrt(30 * 45), SYNTHETIC_RATIO, 5);
  const curve = (peakCm: number): Curve => ({ peakCm, peak: 5, curvature: 0.8, drift: 0 });
  return [syntheticSession(curve(first), plan, 61, { mtNoise: 0.05 }), syntheticSession(curve(second), plan, 62, { mtNoise: 0.05 })];
}

describe('rolling weights', { timeout: 60000 }, () => {
  it('session weights run oldest first, the newest 1, each older one decay times the next', () => {
    expect(sessionWeights(3, 0.5)).toEqual([0.25, 0.5, 1]);
    expect(sessionWeights(1)).toEqual([1]);
    expect(sessionWeights(0)).toEqual([]);
    expect(sessionWeights(4)).toEqual([SESSION_DECAY ** 3, SESSION_DECAY ** 2, SESSION_DECAY, 1]);
  });

  it('decay 1 is the estimate before rolling weights, exactly', () => {
    const { blocks, sessionWeights: w, ...rest } = estimate(fiveSessions(), { seed: 9, decay: 1 })!;
    expect(rest).toEqual(BEFORE_ROLLING);
    expect(w).toEqual([1, 1, 1, 1, 1]);
    expect({
      n: blocks.length,
      throughput: blocks.reduce((s, b) => s + b.throughput, 0),
      weight: blocks.reduce((s, b) => s + b.weight, 0),
      missShare: blocks.reduce((s, b) => s + b.missShare, 0),
      flagged: blocks.flatMap((b, i) => (b.flagged ? [i] : [])),
    }).toEqual(BEFORE_ROLLING_BLOCKS);
  });

  it('a newer session pulls the peak towards its own', () => {
    const [p30, p45] = twoPeaks(30, 45);
    const off = (e: ReturnType<typeof estimate>, cm: number) => Math.abs(Math.log(e!.fit.vertexCm / cm));
    const equal = estimate([p30, p45], { seed: 3, decay: 1 });
    const rolling = estimate([p30, p45], { seed: 3, decay: 0.5 });
    expect(off(rolling, 45)).toBeLessThan(off(equal, 45));
    const equalRev = estimate([p45, p30], { seed: 3, decay: 1 });
    const rollingRev = estimate([p45, p30], { seed: 3, decay: 0.5 });
    expect(off(rollingRev, 30)).toBeLessThan(off(equalRev, 30));
    // Equal weights do not care about the order.
    expect(equalRev!.fit.vertexCm).toBeCloseTo(equal!.fit.vertexCm, 9);
  });

  it('the weights reach the main fit and every refit: an old session weighted near 0 leaves the newest alone', () => {
    const [p30, p45] = twoPeaks(30, 45);
    const alone = estimate([p45], { seed: 4 })!;
    const faded = estimate([p30, p45], { seed: 4, decay: 1e-6 })!;
    const equal = estimate([p30, p45], { seed: 4, decay: 1 })!;
    expect(faded.blocks.every((b) => !b.flagged)).toBe(true);
    // The main fit (the same tested values in both, so x is centred alike).
    for (const key of ['a', 'b', 'vertexCm'] as const) expect(Math.abs(faded.fit[key] / alone.fit[key] - 1), key).toBeLessThan(1e-4);
    // The refits: the range sits where the newest session's own does, and is as wide.
    for (const e of [alone, faded, equal]) expect(e.lowOpen || e.highOpen).toBe(false);
    const mid = (e: typeof alone) => Math.sqrt(e.low * e.high);
    const width = (e: typeof alone) => Math.log(e.high / e.low);
    expect(Math.abs(Math.log(mid(faded) / mid(alone)))).toBeLessThan(0.25 * Math.abs(Math.log(mid(equal) / mid(alone))));
    expect(Math.abs(width(faded) / width(alone) - 1)).toBeLessThan(0.15);
    // With equal weights the old session counts in full: a narrower range.
    expect(width(equal)).toBeLessThan(0.85 * width(alone));
  });

  it('records the session weights; a block weighs its flag weight times its session weight', () => {
    for (const decay of [undefined, 0.5]) {
      const e = estimate(fiveSessions(), { seed: 9, refits: 50, decay })!;
      const w = sessionWeights(5, decay ?? SESSION_DECAY);
      expect(e.sessionWeights).toEqual(w);
      expect(e.blocks.some((b) => b.flagged)).toBe(true);
      for (const b of e.blocks) {
        expect(b.sessionWeight).toBe(w[b.session]);
        expect(b.weight).toBe((b.flagged ? BAD_BLOCK_WEIGHT : 1) * w[b.session]);
      }
    }
    // Given no weights, every session weighs 1.
    for (const b of blockScores(fiveSessions())) expect(b.weight).toBe(b.flagged ? BAD_BLOCK_WEIGHT : 1);
    // Sessions left out are not weighted: the newest usable one is 1.
    const e = estimate([...fiveSessions(), { rules: FINDER_RULES + 1, blocks: fiveSessions()[0].blocks }], { seed: 9, refits: 50, decay: 0.5 })!;
    expect(e.sessionWeights).toEqual(sessionWeights(5, 0.5));
  });
});

describe('per-sens rows', () => {
  it('one row per tested value, ascending, with throughput, diagnostics and the best marked', () => {
    const { plan, session } = syntheticFirst(PEAKED, CENTRE, 2);
    const diag = { moved: true, corrections: 1, overshoot: true, primaryEndMs: 200, settleMs: 100, clickSpeed: 12, peakSpeed: 300 };
    const blocks = session.blocks.map((b) => ({ ...b, diag: new Array(16).fill(diag) }));
    const rows = sensRows([{ blocks }]);
    expect(rows.map((r) => r.cm360)).toEqual(plan.values);
    const scores = blockScores([{ blocks }]);
    for (const r of rows) {
      const mine = scores.filter((s) => s.cm360 === r.cm360);
      expect(mine).toHaveLength(2);
      expect(r.blocks).toBe(2);
      expect(r.throughput).toBeCloseTo((mine[0].throughput + mine[1].throughput) / 2, 12);
      expect(r.corrections).toBe(1);
      expect(r.overshootShare).toBe(1);
      expect(r.clickSpeed).toBe(12);
      expect(r.flagged).toBe(mine.filter((s) => s.flagged).length);
    }
    const best = rows.filter((r) => r.best);
    expect(best).toHaveLength(1);
    expect(best[0].throughput).toBe(Math.max(...rows.map((r) => r.throughput)));
  });
});
