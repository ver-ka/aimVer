import { describe, expect, it } from "vitest";
import type { InputSample, TrialSpec } from "@sens/sim";
import { computeTrialGain } from "../src/gain.js";
import { samplesToAngularTrace, segmentBallisticPhase } from "../src/segmentation.js";

/**
 * Build a synthetic flick: a half-sine velocity profile over `durationMs`
 * that displaces `totalDeg`, optionally followed by a slower correction
 * movement (simulating a closed-loop fixup after the ballistic phase).
 * Sampled at `hz`. All movement is along the yaw axis.
 */
function syntheticFlick(opts: {
  totalDeg: number;
  durationMs: number;
  hz: number;
  correctionDeg?: number;
  correctionDurationMs?: number;
  gapMs?: number;
}): InputSample[] {
  const { totalDeg, durationMs, hz, correctionDeg = 0, correctionDurationMs = 150, gapMs = 40 } = opts;
  const dt = 1000 / hz;
  const samples: InputSample[] = [];
  const vmax = (totalDeg * Math.PI) / (2 * (durationMs / 1000));

  let t = 0;
  let prevPos = 0;
  const startT = 50; // lead-in before movement onset, all-zero samples

  for (let tt = 0; tt <= startT; tt += dt) {
    samples.push({ t: tt, dx: 0, dy: 0 });
  }
  t = startT;

  for (let tt = dt; tt <= durationMs; tt += dt) {
    const time = t + tt;
    const pos = vmax * ((durationMs / 1000) / Math.PI) * (1 - Math.cos((Math.PI * tt) / durationMs));
    samples.push({ t: time, dx: pos - prevPos, dy: 0 });
    prevPos = pos;
  }
  t += durationMs;

  for (let tt = dt; tt <= gapMs; tt += dt) {
    samples.push({ t: t + tt, dx: 0, dy: 0 });
  }
  t += gapMs;

  if (correctionDeg !== 0) {
    const vmaxC = (correctionDeg * Math.PI) / (2 * (correctionDurationMs / 1000));
    let prevC = 0;
    for (let tt = dt; tt <= correctionDurationMs; tt += dt) {
      const pos =
        vmaxC * ((correctionDurationMs / 1000) / Math.PI) * (1 - Math.cos((Math.PI * tt) / correctionDurationMs));
      samples.push({ t: t + tt, dx: pos - prevC, dy: 0 });
      prevC = pos;
    }
  }

  return samples;
}

describe("segmentBallisticPhase", () => {
  it("finds onset and end around a single clean flick", () => {
    const samples = syntheticFlick({ totalDeg: 20, durationMs: 120, hz: 500 });
    const trace = samplesToAngularTrace(samples, 1, 1);
    const seg = segmentBallisticPhase(trace);
    expect(seg).not.toBeNull();
    expect(seg!.onsetT).toBeGreaterThanOrEqual(40);
    expect(seg!.onsetT).toBeLessThanOrEqual(70);
    expect(seg!.dYaw).toBeGreaterThan(15);
    expect(seg!.dYaw).toBeLessThanOrEqual(21);
  });

  it("excludes a later correction movement from the ballistic displacement", () => {
    const samples = syntheticFlick({
      totalDeg: 18,
      durationMs: 120,
      hz: 500,
      correctionDeg: 4,
      correctionDurationMs: 150,
      gapMs: 60,
    });
    const trace = samplesToAngularTrace(samples, 1, 1);
    const seg = segmentBallisticPhase(trace);
    expect(seg).not.toBeNull();
    // Ballistic displacement should reflect ~18deg, not 22deg (18+correction).
    expect(seg!.dYaw).toBeGreaterThan(15);
    expect(seg!.dYaw).toBeLessThan(20);
  });

  it("returns null when there is no movement above the onset threshold", () => {
    const samples: InputSample[] = Array.from({ length: 100 }, (_, i) => ({ t: i * 2, dx: 0, dy: 0 }));
    const trace = samplesToAngularTrace(samples, 1, 1);
    expect(segmentBallisticPhase(trace)).toBeNull();
  });
});

describe("computeTrialGain", () => {
  it("reports k close to 1 for a flick matching the required angle", () => {
    const spec: TrialSpec = {
      index: 0,
      thetaDeg: 20,
      direction: "horizontal",
      signX: 1,
      signY: 1,
      isWarmup: false,
    };
    const samples = syntheticFlick({ totalDeg: 20, durationMs: 120, hz: 500 });
    const result = computeTrialGain(spec, samples, 1, 1);
    expect(result).not.toBeNull();
    expect(result!.k).toBeGreaterThan(0.9);
    expect(result!.k).toBeLessThan(1.05);
  });

  it("reports k > 1 for an overflicked trial", () => {
    const spec: TrialSpec = {
      index: 0,
      thetaDeg: 20,
      direction: "horizontal",
      signX: 1,
      signY: 1,
      isWarmup: false,
    };
    const samples = syntheticFlick({ totalDeg: 26, durationMs: 120, hz: 500 });
    const result = computeTrialGain(spec, samples, 1, 1);
    expect(result).not.toBeNull();
    expect(result!.k).toBeGreaterThan(1.15);
  });

  it("respects sign for a negative (leftward) horizontal flick", () => {
    const spec: TrialSpec = {
      index: 0,
      thetaDeg: 20,
      direction: "horizontal",
      signX: -1,
      signY: 1,
      isWarmup: false,
    };
    const samples = syntheticFlick({ totalDeg: -20, durationMs: 120, hz: 500 });
    const result = computeTrialGain(spec, samples, 1, 1);
    expect(result).not.toBeNull();
    expect(result!.k).toBeGreaterThan(0.9);
    expect(result!.k).toBeLessThan(1.1);
  });
});
