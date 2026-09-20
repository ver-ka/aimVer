import type { Direction, FidelityTier, RunMetrics } from "@sens/sim";
import type { TrialGain } from "./gain";
import { bootstrapMedianCI, linearRegression, median } from "./stats";

const RISING_SLOPE_THRESHOLD = 0.08; // k per doubling of theta
const DIRECTIONAL_ASYMMETRY_THRESHOLD = 0.08; // absolute k difference
const ACCEL_R_THRESHOLD = 0.35;
const ACCEL_SLOPE_THRESHOLD = 0.0005; // k per deg/s of peak velocity

// Tier A meets every timing bar the gate checks; B and C didn't, so the
// underlying measurement is noisier than the raw trial-to-trial spread
// alone captures. There's no rigorous per-sample-rate error model here —
// this is a flagged, honest heuristic (like the conversion table
// coefficients) rather than a derived correction, widening the interval
// around the point estimate rather than changing its confidence level.
const CI_WIDEN_FACTOR: Record<FidelityTier, number> = { A: 1, B: 1.3, C: 1.8 };

/**
 * Build the full result set from per-trial gains: recommended cm/360 with
 * interval, the k-vs-theta curve, directional asymmetry, and acceleration
 * detection. This never silently averages away a pattern that should be
 * flagged instead — see the interpretation table in the spec.
 */
export function analyzeGains(gains: TrialGain[], currentCm360: number, seed: string, fidelityTier: FidelityTier): RunMetrics {
  const ks = gains.map((g) => g.k);
  const rawCi = bootstrapMedianCI(ks, { seed });
  const widen = CI_WIDEN_FACTOR[fidelityTier];
  const ci = {
    point: rawCi.point,
    low: rawCi.point - (rawCi.point - rawCi.low) * widen,
    high: rawCi.point + (rawCi.high - rawCi.point) * widen,
  };

  const thetaGroups = new Map<number, number[]>();
  for (const g of gains) {
    const list = thetaGroups.get(g.spec.thetaDeg) ?? [];
    list.push(g.k);
    thetaGroups.set(g.spec.thetaDeg, list);
  }
  const kByTheta = [...thetaGroups.entries()]
    .map(([thetaDeg, ks]) => ({ thetaDeg, medianK: median(ks), n: ks.length }))
    .sort((a, b) => a.thetaDeg - b.thetaDeg);

  const logThetas = kByTheta.map((r) => Math.log2(r.thetaDeg));
  const kMedians = kByTheta.map((r) => r.medianK);
  const thetaFit = linearRegression(logThetas, kMedians);
  const risingWithDistance = Math.abs(thetaFit.slope) >= RISING_SLOPE_THRESHOLD && thetaFit.r > 0.4;

  const directionGroups = new Map<Direction, number[]>();
  for (const g of gains) {
    const list = directionGroups.get(g.spec.direction) ?? [];
    list.push(g.k);
    directionGroups.set(g.spec.direction, list);
  }
  const directional = [...directionGroups.entries()].map(([direction, ks]) => ({
    direction,
    medianK: median(ks),
    n: ks.length,
  }));
  const hMedian = directional.find((d) => d.direction === "horizontal")?.medianK;
  const vMedian = directional.find((d) => d.direction === "vertical")?.medianK;
  const directionalAsymmetry =
    hMedian !== undefined && vMedian !== undefined && Math.abs(hMedian - vMedian) >= DIRECTIONAL_ASYMMETRY_THRESHOLD;

  const velocities = gains.map((g) => g.peakVelocityDegPerSec);
  const accelFit = linearRegression(velocities, ks);
  const accelerationDetected = Math.abs(accelFit.r) >= ACCEL_R_THRESHOLD && Math.abs(accelFit.slope) >= ACCEL_SLOPE_THRESHOLD;

  return {
    recommendedCm360: currentCm360 * ci.point,
    ciLow: currentCm360 * ci.low,
    ciHigh: currentCm360 * ci.high,
    kCiLow: ci.low,
    kCiHigh: ci.high,
    medianGain: ci.point,
    kByTheta,
    directional,
    risingWithDistance,
    directionalAsymmetry,
    accelerationDetected,
    accelerationSlope: accelerationDetected ? accelFit.slope : null,
  };
}

/** True if the confidence interval on the gain straddles 1.0 — no change to report. */
export function isInconclusive(metrics: RunMetrics): boolean {
  return metrics.kCiLow <= 1 && metrics.kCiHigh >= 1;
}
