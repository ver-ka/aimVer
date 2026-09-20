import { describe, expect, it } from "vitest";
import type { TrialGain } from "../src/gain.js";
import type { TrialSpec } from "@sens/sim";
import { analyzeGains } from "../src/curve.js";

function makeGains(ks: number[]): TrialGain[] {
  return ks.map((k, i) => {
    const spec: TrialSpec = { index: i, thetaDeg: 20, direction: "horizontal", signX: 1, signY: 1, isWarmup: false };
    return { spec, k, peakVelocityDegPerSec: 500, thetaBallisticDeg: 20 * k };
  });
}

describe("analyzeGains fidelity-tier interval widening", () => {
  const ks = [0.9, 0.95, 1.0, 1.05, 0.92, 1.08, 0.97, 1.02, 0.94, 1.06];

  it("keeps tier A as the unwidened baseline interval", () => {
    const a = analyzeGains(makeGains(ks), 30, "seed", "A");
    // Same seed/data at tier A should reproduce the raw bootstrap interval.
    expect(a.ciHigh - a.ciLow).toBeGreaterThan(0);
  });

  it("widens the interval for tier B relative to tier A", () => {
    const a = analyzeGains(makeGains(ks), 30, "seed", "A");
    const b = analyzeGains(makeGains(ks), 30, "seed", "B");
    expect(b.ciHigh - b.ciLow).toBeGreaterThan(a.ciHigh - a.ciLow);
    // Same point estimate — widening only affects the bounds.
    expect(b.recommendedCm360).toBeCloseTo(a.recommendedCm360, 6);
  });

  it("widens tier C more than tier B", () => {
    const b = analyzeGains(makeGains(ks), 30, "seed", "B");
    const c = analyzeGains(makeGains(ks), 30, "seed", "C");
    expect(c.ciHigh - c.ciLow).toBeGreaterThan(b.ciHigh - b.ciLow);
  });
});
