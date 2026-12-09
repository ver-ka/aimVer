import { describe, expect, it } from 'vitest';
import { PROFILES, type ProfileName } from './player';
import { TRUTHS, TRUTH_GRID, TRUTH_SEED, accuracy, simulate, truthCurve, truthOf, type Accuracy, type SimulatedSession } from './playerSim';

/**
 * The long simulations, minutes of them: off unless FINDER_LONG=1
 * (`FINDER_LONG=1 npx vitest run src/finder/playerSim.long.test.ts`). The default suite runs the short
 * version in playerSim.test.ts.
 */
const LONG = process.env.FINDER_LONG === '1';
const NAMES = Object.keys(PROFILES) as ProfileName[];
const SEEDS = 100;
const SESSIONS = 3;

/**
 * Session 3's mean ln(estimate / true best) stays inside this, per profile. Since RATIO 1.65 (2026-12-09) the pro's is
 * 0.12 (0.08 before) and the beginner's 0.2 (0.15): over the wider set the fit's peak sits toward one side of a plateau.
 */
const BIAS_3: Record<ProfileName, number> = { arm: 0.27, wrist: 0.35, beginner: 0.2, pro: 0.12, largePad: 0.22, smallPad: 0.2, office: 0.25 };
/** The one profile whose true best still lies at the end of its first session's range (its set is moved to fit above 10 cm/360). */
const FAR: ProfileName = 'beginner';

describe.runIf(LONG)('long: the pinned truths', { timeout: 1_800_000 }, () => {
  it.each(NAMES)('%s: a fresh run at fewer flicks peaks inside the pinned 1%% range, and the pinned peak is within 1%% of its best', (name) => {
    const points = truthCurve(PROFILES[name], TRUTH_GRID, 10000, TRUTH_SEED + 1);
    const fresh = truthOf(points);
    const pinned = TRUTHS[name];
    expect(fresh.cm360).toBeGreaterThanOrEqual(pinned.low * 0.92);
    expect(fresh.cm360).toBeLessThanOrEqual(pinned.high * 1.08);
    expect(pinned.cm360).toBeGreaterThanOrEqual(fresh.low * 0.92);
    expect(pinned.cm360).toBeLessThanOrEqual(fresh.high * 1.08);
  });
});

describe.runIf(LONG)('long: the finder on simulated players', { timeout: 1_800_000 }, () => {
  const runs = new Map<ProfileName, Accuracy[]>();
  const run = (name: ProfileName): Accuracy[] => {
    let r = runs.get(name);
    if (!r) {
      const chains: SimulatedSession[][] = [];
      for (let seed = 1; seed <= SEEDS; seed++) chains.push(simulate(PROFILES[name], seed, SESSIONS));
      r = Array.from({ length: SESSIONS }, (_, k) => accuracy(chains.map((c) => c[k].est), TRUTHS[name]));
      runs.set(name, r);
      console.log(name, JSON.stringify(r.map((a) => ({ ...a, bias: +a.bias.toFixed(3), rms: +a.rms.toFixed(3) }))));
    }
    return r;
  };

  it.each(NAMES)('%s: a first session reaches the best: few edges, and its range holds the true best most of the time', (name) => {
    const [first] = run(name);
    const ranged = first.found + first.flat;
    // At RATIO 1.65 the set spans 7.4x: an edge is rare (8 to 30% of first sessions at 1.35), but for the far profile.
    if (name === FAR) expect(first.edge / first.n).toBeGreaterThanOrEqual(0.5);
    else expect(first.edge / first.n).toBeLessThanOrEqual(0.15);
    // The range holds the exact best less often than its 80% (the curves are plateaus), a value within 1% of it nearly always.
    expect(first.covered / ranged).toBeGreaterThanOrEqual(0.65);
    expect(first.nearBest / ranged).toBeGreaterThanOrEqual(0.9);
  });

  it.each(NAMES)('%s: edges point toward the true best', (name) => {
    const [first] = run(name);
    if (name === FAR) expect(first.edge).toBeGreaterThan(0);
    if (first.edge >= 5) expect(first.edgeRight / first.edge).toBeGreaterThanOrEqual(0.95);
  });

  it.each(NAMES)('%s: by the third session the estimate is within its bound and the range reaches a value within 1%% of the best', (name) => {
    const r = run(name);
    const third = r[SESSIONS - 1];
    expect(Math.abs(third.bias)).toBeLessThanOrEqual(BIAS_3[name]);
    expect(third.nearBest / (third.found + third.flat)).toBeGreaterThanOrEqual(0.9);
    // More sessions tighten the estimate about the best; the far profile's first sessions are edges at it, so there the edges go.
    if (name === FAR) expect(third.edge).toBeLessThan(r[0].edge / 2);
    else expect(third.rms).toBeLessThan(r[0].rms);
  });
});

describe.skipIf(LONG)('long simulations', () => {
  it('are off without FINDER_LONG=1', () => {
    expect(LONG).toBe(false);
  });
});
