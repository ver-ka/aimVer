import { describe, expect, it } from 'vitest';
import { FIRST_RATIO, LATER_RATIO, nextPlan } from './plan';
import { EDGE_SHARE, FLAT_SPREAD, REFITS, blockScores, estimate, percentile, sensRows, type FinderSessionData } from './estimate';
import { syntheticFirst, syntheticSession, type Curve } from './synthetic';

const CENTRE = 34;

/** A peak inside the first session's range, warming up as it goes. */
const PEAKED: Curve = { peakCm: 30, peak: 5, curvature: 1.6, drift: 0.02 };

describe('percentile', () => {
  it('interpolates linearly between order statistics', () => {
    const a = Float64Array.from([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11]);
    expect(percentile(a, 0.1)).toBeCloseTo(2, 12);
    expect(percentile(a, 0.9)).toBeCloseTo(10, 12);
    expect(percentile(Float64Array.from([1, 2]), 0.5)).toBeCloseTo(1.5, 12);
  });
});

describe('block scores', () => {
  it('scores each block by throughput over its scored flicks and flags none in clean data', () => {
    const { session } = syntheticFirst(PEAKED, CENTRE, 1);
    const s = blockScores([session]);
    expect(s).toHaveLength(10);
    for (const b of s) {
      expect(b.throughput).toBeGreaterThan(2);
      expect(b.throughput).toBeLessThan(8);
      expect(b.weight).toBe(b.flagged ? 0.5 : 1);
    }
    expect(s.map((b) => b.index)).toEqual([0, 1, 2, 3, 4, 5, 6, 7, 8, 9]);
  });

  it('a block with most flicks missed is flagged and halved', () => {
    const { session } = syntheticFirst(PEAKED, CENTRE, 1);
    const blocks = session.blocks.map((b, i) => (i === 3 ? { ...b, hit: Array.from(b.hit, () => 0) } : b));
    const s = blockScores([{ blocks }]);
    expect(s[3].flagged).toBe(true);
    expect(s[3].weight).toBe(0.5);
  });
});

describe('estimate', () => {
  it('is deterministic by seed, and differs with it', () => {
    const { session } = syntheticFirst(PEAKED, CENTRE, 3);
    const a = estimate([session], { seed: 7 });
    const b = estimate([session], { seed: 7 });
    const c = estimate([session], { seed: 8 });
    expect(a).toEqual(b);
    expect(a!.low).not.toBe(c!.low);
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
      if (e.state === 'found') found++;
      if (e.low !== null && e.high !== null && e.low <= PEAKED.peakCm && PEAKED.peakCm <= e.high) covered++;
    }
    expect(covered / seeds).toBeGreaterThanOrEqual(0.7);
    expect(found / seeds).toBeGreaterThanOrEqual(0.7);
  });

  it('a found result has its estimate inside its range and that range within +-25%', () => {
    for (let seed = 1; seed <= 20; seed++) {
      const { session } = syntheticFirst(PEAKED, CENTRE, seed);
      const e = estimate([session], { seed })!;
      if (e.state !== 'found') continue;
      expect(e.low!).toBeLessThanOrEqual(e.cm360);
      expect(e.high!).toBeGreaterThanOrEqual(e.cm360);
      expect(e.high! / e.cm360).toBeLessThanOrEqual(1 + FLAT_SPREAD);
      expect(e.low! / e.cm360).toBeGreaterThanOrEqual(1 - FLAT_SPREAD);
      expect(e.edge).toBeNull();
      expect(e.next).toEqual({ state: 'found', estimate: e.cm360 });
    }
  });

  it('a peak past the slow end is an edge, slower, and the next session centres on the slowest value tested', () => {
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
      expect(nextPlan(e.next, 1).centre).toBe(plan.values[4]);
    }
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
      expect(e.high! / e.cm360 > 1 + FLAT_SPREAD || e.low! / e.cm360 < 1 - FLAT_SPREAD).toBe(true);
      expect(e.edge).toBeNull();
      expect(e.next).toEqual({ state: 'flat', estimate: e.cm360 });
    }
    expect(flat / seeds).toBeGreaterThanOrEqual(0.5);
  });

  it('a curve with no peak at all is rarely found: mostly an edge, as refits fall past either end', () => {
    const none: Curve = { peakCm: CENTRE, peak: 5, curvature: 0, drift: 0 };
    let found = 0;
    const seeds = 40;
    for (let seed = 1; seed <= seeds; seed++) {
      const { session } = syntheticFirst(none, CENTRE, seed);
      if (estimate([session], { seed })!.state === 'found') found++;
    }
    expect(found / seeds).toBeLessThanOrEqual(0.3);
  });

  it('over 30% of refits past an edge make an edge even when the main fit peaks inside', () => {
    expect(EDGE_SHARE).toBe(0.3);
    // Peak just inside the slow end: the main fit usually peaks in range, but many refits do not.
    const nearSlow: Curve = { peakCm: CENTRE * FIRST_RATIO ** 2 * 0.97, peak: 5, curvature: 1.2, drift: 0 };
    let checked = 0;
    for (let seed = 1; seed <= 30; seed++) {
      const { session } = syntheticFirst(nearSlow, CENTRE, seed);
      const e = estimate([session], { seed })!;
      const past = (e.slower + e.faster) / e.refits;
      if (e.fit.a < 0 && e.fit.vertexCm >= e.testedMin && e.fit.vertexCm <= e.testedMax && past > EDGE_SHARE) {
        checked++;
        expect(e.state).toBe('edge');
        expect(e.edge).toBe(e.slower >= e.faster ? 'slower' : 'faster');
      }
    }
    expect(checked).toBeGreaterThan(0);
  });

  it('pools sessions with an offset each: a refinement narrows the range', () => {
    let narrower = 0;
    for (let seed = 1; seed <= 10; seed++) {
      const { session } = syntheticFirst(PEAKED, CENTRE, seed);
      const first = estimate([session], { seed })!;
      if (first.state !== 'found') continue;
      const plan = nextPlan(first.next, seed + 100);
      expect(plan.ratio).toBe(LATER_RATIO);
      // The second session runs 0.3 bits/s lower overall (another day); the offset absorbs it.
      const second = syntheticSession({ ...PEAKED, peak: PEAKED.peak - 0.3 }, plan, seed + 200);
      const both = estimate([session, second], { seed })!;
      expect(both.fit.offsets).toHaveLength(2);
      if (both.high! - both.low! < first.high! - first.low!) narrower++;
    }
    expect(narrower).toBeGreaterThanOrEqual(6);
  });

  it('is null without enough blocks to fit', () => {
    const { session } = syntheticFirst(PEAKED, CENTRE, 1);
    expect(estimate([])).toBeNull();
    expect(estimate([{ blocks: session.blocks.slice(0, 2) }])).toBeNull();
  });

  it(`runs ${REFITS} refits over three pooled sessions well under 100 ms`, () => {
    const sessions: FinderSessionData[] = [];
    for (let s = 0; s < 3; s++) sessions.push(syntheticFirst(PEAKED, CENTRE * (1 + 0.05 * s), 10 + s).session);
    estimate(sessions, { seed: 1 }); // warm the JIT, as a second result view would be
    const times: number[] = [];
    for (let i = 0; i < 7; i++) {
      const t0 = performance.now();
      estimate(sessions, { seed: i + 1 });
      times.push(performance.now() - t0);
    }
    times.sort((a, b) => a - b);
    console.log(`bootstrap, 3 sessions x 10 blocks, ${REFITS} refits: min ${times[0].toFixed(2)} ms, median ${times[3].toFixed(2)} ms`);
    // The fastest of seven: the suite runs many files at once, which slows any single timing.
    expect(times[0]).toBeLessThan(50);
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
