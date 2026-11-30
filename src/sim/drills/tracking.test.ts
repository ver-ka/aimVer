import { describe, expect, it } from 'vitest';
import { anglesTo } from '../math';
import type { TrackingParams } from '../params';
import { Run } from '../run';
import { TICK_MS, type RunConfig } from '../types';
import { trackingYaw } from './tracking';

const cfg: RunConfig = { drill: 'tracking', seed: 7, durationMs: 10000, degPerCount: 0.01 };
const custom: TrackingParams = { radius: 0.3, distance: 16, speedDegPerSec: 60, rangeYawDeg: 10, minHoldMs: 100, maxHoldMs: 600 };
const EPS = 1e-9;

const targetYaw = (run: Run): number => {
  const tg = run.targets()[0];
  return anglesTo(tg.x, tg.y, tg.z).yaw;
};

/** Re-aim at where the target will be on the next tick, every tick. */
function driveTracking(run: Run, params?: Partial<TrackingParams>): void {
  for (let t = 0; t < run.cfg.durationMs; t += TICK_MS) {
    const yaw = trackingYaw(run.cfg.seed, t + TICK_MS, params);
    run.move(t, Math.round(-(yaw - run.aim.yaw) / cfg.degPerCount), 0);
  }
  run.advance(run.cfg.durationMs);
}

/** Yaw at every tick 0..ticks, stepped through the drill. */
function yawsOf(run: Run, ticks: number): number[] {
  const out = [targetYaw(run)];
  for (let k = 1; k <= ticks; k++) {
    run.advance(k * TICK_MS);
    out.push(targetYaw(run));
  }
  return out;
}

describe('tracking', () => {
  it('trackingYaw is pure, starts at 0 and depends on the seed', () => {
    expect(trackingYaw(7, 0)).toBe(0);
    expect(trackingYaw(7, 1234)).toBe(trackingYaw(7, 1234));
    expect(trackingYaw(7, 1234, custom)).toBe(trackingYaw(7, 1234, custom));
    const dirs = new Set([1, 2, 3, 4, 5, 6, 7, 8].map((s) => Math.sign(trackingYaw(s, TICK_MS))));
    expect(dirs).toEqual(new Set([1, -1]));
  });

  it('trackingYaw returns the yaw at the last whole tick at or before tMs', () => {
    expect(trackingYaw(7, 5)).toBe(trackingYaw(7, 4));
    expect(trackingYaw(7, 5.999)).toBe(trackingYaw(7, 4));
    expect(trackingYaw(7, 1)).toBe(0);
    expect(trackingYaw(7, -50)).toBe(0);
    expect(Math.abs(trackingYaw(7, TICK_MS))).toBeCloseTo((22 * TICK_MS) / 1000, 12);
  });

  it.each([
    ['default', undefined],
    ['custom', custom],
  ] as const)('%s: trackingYaw equals the drill target yaw over 30 s (first 50 ticks, then every 37th, and the last)', (_name, params) => {
    const ticks = 30000 / TICK_MS;
    const run = new Run({ ...cfg, durationMs: 30000, params });
    const yaws = yawsOf(run, ticks);
    // trackingYaw re-steps from 0 on every call, so sample instead of checking all 15000 ticks.
    let worst = 0;
    let samples = 0;
    for (let k = 0; k <= ticks; k++) {
      if (k >= 50 && k % 37 !== 0 && k !== ticks) continue;
      worst = Math.max(worst, Math.abs(trackingYaw(cfg.seed, k * TICK_MS, params) - yaws[k]));
      samples++;
    }
    expect(samples).toBeGreaterThan(400);
    expect(worst).toBeLessThan(1e-9);
  });

  it.each([
    ['default', undefined],
    ['custom', custom],
  ] as const)('%s: one trackingYaw call stepping through 30 s lands where the drill does', (_name, params) => {
    const run = new Run({ ...cfg, durationMs: 30000, params });
    run.advance(30000);
    expect(trackingYaw(cfg.seed, 30000, params)).toBeCloseTo(targetYaw(run), 9);
  });

  it.each([
    ['default', undefined, 22, 24, 350, 1400],
    ['custom', custom, 60, 10, 100, 600],
  ] as const)('%s: moves at constant speed, stays within range and reverses within the hold times', (_name, params, speed, range, minHold, maxHold) => {
    for (const seed of [1, 7, 99, 12345]) {
      const run = new Run({ ...cfg, seed, durationMs: 30000, params });
      const yaws = yawsOf(run, 30000 / TICK_MS);
      const step = (speed * TICK_MS) / 1000;
      let lastRev = 0;
      let spontaneous = 0;
      for (let k = 1; k < yaws.length; k++) {
        expect(Math.abs(yaws[k])).toBeLessThanOrEqual(range + EPS);
        const d = yaws[k] - yaws[k - 1];
        const atEdge = Math.abs(Math.abs(yaws[k]) - range) < 1e-6;
        if (!atEdge) expect(Math.abs(d)).toBeCloseTo(step, 6);
        if (k >= 2) {
          const prev = yaws[k - 1] - yaws[k - 2];
          if (Math.sign(d) !== Math.sign(prev)) {
            const gap = (k - 1 - lastRev) * TICK_MS;
            const edge = Math.abs(Math.abs(yaws[k - 1]) - range) < 1e-6;
            if (!edge) {
              spontaneous++;
              expect(gap).toBeGreaterThanOrEqual(minHold - TICK_MS);
            }
            expect(gap).toBeLessThanOrEqual(maxHold + TICK_MS);
            lastRev = k - 1;
          }
        }
      }
      expect(spontaneous).toBeGreaterThan(5);
    }
  });

  it('reverses at the range edge', () => {
    const params: Partial<TrackingParams> = { speedDegPerSec: 125, rangeYawDeg: 5, minHoldMs: 10000, maxHoldMs: 10000 };
    const run = new Run({ ...cfg, params });
    const yaws = yawsOf(run, 2000 / TICK_MS);
    expect(Math.max(...yaws)).toBeCloseTo(5, 12);
    expect(Math.min(...yaws)).toBeCloseTo(-5, 12);
    for (const y of yaws) expect(Math.abs(y)).toBeLessThanOrEqual(5 + EPS);
    // 0.25 deg per tick (exact in binary): first edge after 20 ticks, then 40 ticks edge to edge.
    const first = yaws.findIndex((y) => Math.abs(Math.abs(y) - 5) < 1e-9);
    expect(first).toBe(20);
    expect(yaws[first + 40]).toBeCloseTo(-yaws[first], 9);
    expect(yaws[first + 1]).toBeCloseTo(yaws[first - 1], 9);
  });

  it('target sits at the configured distance, pitch 0 and radius', () => {
    for (const [params, dist, r] of [[undefined, 14, 0.5], [custom, 16, 0.3]] as const) {
      const run = new Run({ ...cfg, params });
      for (const t of [0, 500, 4000, 9990]) {
        run.advance(t);
        const tg = run.targets()[0];
        expect(anglesTo(tg.x, tg.y, tg.z).pitch).toBeCloseTo(0, 12);
        expect(Math.hypot(tg.x, tg.y - 2.6, tg.z)).toBeCloseTo(dist, 9);
        expect(tg.r).toBe(r);
      }
    }
  });

  it('keeps one target object, mutated in place', () => {
    const run = new Run(cfg);
    const list = run.targets();
    const tg = list[0];
    run.advance(1000);
    expect(run.targets()).toBe(list);
    expect(run.targets()[0]).toBe(tg);
  });

  it('a run that never moves scores below 100', () => {
    const run = new Run(cfg);
    run.advance(cfg.durationMs);
    const r = run.result();
    expect(r.onTargetPct).toBeLessThan(100);
    expect(r.score).toBe(r.onTargetPct);
  });

  it('re-aiming every tick scores 100', () => {
    for (const params of [undefined, custom]) {
      const run = new Run({ ...cfg, params });
      driveTracking(run, params);
      expect(run.result().score).toBe(100);
    }
  });

  it('down does not change shots', () => {
    const run = new Run(cfg);
    expect(run.down(10)).toBe(false);
    run.down(20);
    run.advance(cfg.durationMs);
    const r = run.result();
    expect([r.shots, r.hits, r.accuracy]).toEqual([0, 0, 0]);
  });
});
