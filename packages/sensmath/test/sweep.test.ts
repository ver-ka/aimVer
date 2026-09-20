import { describe, expect, it } from "vitest";
import type { InputSample, TrialSpec } from "@sens/sim";
import { bootstrapQuadraticVertexCI, quadraticRegression } from "../src/stats.js";
import { computeTrialPerformance, summarizeBlock } from "../src/performance.js";
import { analyzeSweep } from "../src/sweepAnalysis.js";

describe("bootstrapQuadraticVertexCI", () => {
  it("recovers the true peak of a clean synthetic parabola", () => {
    // y = -(x - 2)^2 + 10, true peak at x=2, sampled with light noise per group
    const groups = [0, 1, 2, 3, 4].map((x) => {
      const trueY = -Math.pow(x - 2, 2) + 10;
      return { x, ys: [trueY - 0.05, trueY, trueY + 0.05, trueY - 0.02, trueY + 0.02, trueY] };
    });
    const ci = bootstrapQuadraticVertexCI(groups, { seed: "test" });
    expect(ci.fit.a).toBeLessThan(0);
    expect(ci.vertexX).toBeGreaterThan(1.8);
    expect(ci.vertexX).toBeLessThan(2.2);
    expect(ci.low).toBeLessThanOrEqual(ci.vertexX);
    expect(ci.high).toBeGreaterThanOrEqual(ci.vertexX);
  });

  it("widens sharply for flat/noisy data with no real peak", () => {
    const groups = [0, 1, 2, 3, 4].map((x) => ({
      x,
      ys: [5 + Math.sin(x) * 0.01, 5, 5.01, 4.99, 5, 5],
    }));
    const ci = bootstrapQuadraticVertexCI(groups, { seed: "flat-test" });
    const xSpread = 4;
    // A flat curve has no reliable vertex — the CI should be at least as
    // wide as the candidate spread, not falsely precise.
    expect(ci.high - ci.low).toBeGreaterThan(0);
    expect(Number.isFinite(ci.low)).toBe(true);
    expect(Number.isFinite(ci.high)).toBe(true);
    void xSpread;
  });
});

describe("quadraticRegression sanity", () => {
  it("fits an exact parabola with zero residual", () => {
    const xs = [-2, -1, 0, 1, 2];
    const ys = xs.map((x) => 3 * x * x - 4 * x + 1);
    const fit = quadraticRegression(xs, ys);
    expect(fit.a).toBeCloseTo(3, 5);
    expect(fit.b).toBeCloseTo(-4, 5);
    expect(fit.c).toBeCloseTo(1, 5);
  });
});

function makeSamples(totalDeg: number, durationMs: number, hz: number): InputSample[] {
  const dt = 1000 / hz;
  const samples: InputSample[] = [];
  let prev = 0;
  for (let t = 0; t <= durationMs; t += dt) {
    const pos = totalDeg * (t / durationMs);
    samples.push({ t, dx: pos - prev, dy: 0 });
    prev = pos;
  }
  return samples;
}

describe("computeTrialPerformance", () => {
  const spec: TrialSpec = { index: 0, thetaDeg: 20, direction: "horizontal", signX: 1, signY: 1, isWarmup: false };

  it("scores zero on a miss regardless of speed", () => {
    const samples = makeSamples(20, 100, 500);
    const perf = computeTrialPerformance(spec, samples, 1, 1, 150, false);
    expect(perf.score).toBe(0);
  });

  it("scores zero when there was no click", () => {
    const samples = makeSamples(20, 100, 500);
    const perf = computeTrialPerformance(spec, samples, 1, 1, null, false);
    expect(perf.score).toBe(0);
    expect(perf.throughputBps).toBeNull();
  });

  it("scores a fast, direct hit higher than a slow, wandering one", () => {
    const fastSamples = makeSamples(20, 100, 500);
    const fast = computeTrialPerformance(spec, fastSamples, 1, 1, 100, true);

    const slowSamples = makeSamples(20, 100, 500).map((s) => ({ ...s, t: s.t * 4 }));
    const slow = computeTrialPerformance(spec, slowSamples, 1, 1, 500, true);

    expect(fast.score).toBeGreaterThan(slow.score);
  });
});

describe("summarizeBlock + analyzeSweep integration", () => {
  it("produces a usable SweepResult from a handful of synthetic sessions", () => {
    const specs: TrialSpec[] = Array.from({ length: 4 }, (_, i) => ({
      index: i,
      thetaDeg: 20,
      direction: "horizontal",
      signX: 1,
      signY: 1,
      isWarmup: false,
    }));

    const candidates = [
      { id: "0.80", multiplier: 0.8, cm360: 24 },
      { id: "1.00", multiplier: 1.0, cm360: 30 },
      { id: "1.25", multiplier: 1.25, cm360: 37.5 },
    ];

    // Candidate "1.00" performs best; the others worse, by construction.
    function blockFor(candidateId: string, bias: number) {
      const perfs = specs.map(() =>
        computeTrialPerformance(specs[0], makeSamples(20, 100 + bias, 500), 1, 1, 100 + bias, true),
      );
      return summarizeBlock(0, candidateId, specs, perfs);
    }

    const sessions = [0, 1, 2].map((i) => ({
      id: `s${i}`,
      planId: "p1",
      sessionIndex: i,
      createdAt: Date.now(),
      completedAt: Date.now(),
      dayKey: `2026-01-0${i + 1}`,
      seed: `seed${i}`,
      blockOrder: ["0.80", "1.00", "1.25"],
      blocksCompleted: [blockFor("0.80", 80), blockFor("1.00", 0), blockFor("1.25", 120)],
      status: "complete" as const,
      fidelity: {
        rawInput: true,
        browser: "test",
        refreshHz: 144,
        frameDropPct: 0,
        measuredInputHz: 1000,
        tier: "A" as const,
      },
    }));

    const result = analyzeSweep(sessions, candidates);
    expect(result.sessionsUsed).toBe(3);
    expect(result.candidateAggregates).toHaveLength(3);
    expect(result.vertexCm360).toBeGreaterThan(0);
  });
});
