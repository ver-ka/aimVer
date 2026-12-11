import { describe, expect, it } from 'vitest';
import { aimDir, anglesTo, rayHitsSphere } from '../math';
import { FLOOR_CLEARANCE, minPitchDeg, resolveParams, type TrackingParams } from '../params';
import { Run } from '../run';
import { TICK_MS, type Aim, type RunConfig } from '../types';
import { trackingAim } from './tracking';

const cfg: RunConfig = { drill: 'tracking', seed: 7, durationMs: 10000, degPerCount: 0.01 };
const custom: TrackingParams = { radius: 0.3, distance: 16, speedDegPerSec: 60, rangeYawDeg: 10, rangePitchDeg: 5, minHoldMs: 100, maxHoldMs: 600 };
const EPS = 1e-9;
/** Tolerance for angles read back from the target's position. */
const ANG = 1e-6;

/** Parameter sets the motion must respect: defaults, a small fast box, the floor-limited extreme, the widest box, a pure strafe. */
const SETS: [string, Partial<TrackingParams> | undefined][] = [
  ['default', undefined],
  ['custom', custom],
  ['floor-limited', { radius: 1.5, distance: 4, speedDegPerSec: 200, rangeYawDeg: 80, rangePitchDeg: 28, minHoldMs: 50, maxHoldMs: 50 }],
  ['widest', { radius: 0.05, distance: 16, speedDegPerSec: 120, rangeYawDeg: 80, rangePitchDeg: 28, minHoldMs: 50, maxHoldMs: 10000 }],
  ['strafe', { rangePitchDeg: 0 }],
];

const aimOf = (run: Run): Aim => {
  const tg = run.targets()[0];
  return anglesTo(tg.x, tg.y, tg.z);
};

/** The box the target must stay in, in degrees. */
function boxOf(params?: Partial<TrackingParams>): { yaw: number; hi: number; lo: number; step: number } {
  const p = resolveParams('tracking', params);
  return {
    yaw: p.rangeYawDeg,
    hi: p.rangePitchDeg,
    lo: -Math.min(p.rangePitchDeg, -minPitchDeg(p.radius, p.distance)),
    step: (p.speedDegPerSec * TICK_MS) / 1000,
  };
}

/** Re-aim at where the target will be on the next tick, every tick. */
function driveTracking(run: Run, params?: Partial<TrackingParams>): void {
  for (let t = 0; t < run.cfg.durationMs; t += TICK_MS) {
    const a = trackingAim(run.cfg.seed, t + TICK_MS, params);
    run.move(t, Math.round(-(a.yaw - run.aim.yaw) / cfg.degPerCount), Math.round(-(a.pitch - run.aim.pitch) / cfg.degPerCount));
  }
  run.advance(run.cfg.durationMs);
}

/** Target angles at every tick 0..ticks, stepped through the drill; `check` sees the run after each tick. */
function aimsOf(run: Run, ticks: number, check?: (run: Run) => void): Aim[] {
  const out = [aimOf(run)];
  check?.(run);
  for (let k = 1; k <= ticks; k++) {
    run.advance(k * TICK_MS);
    out.push(aimOf(run));
    check?.(run);
  }
  return out;
}

/** On a yaw edge, or on a pitch edge when there is pitch range (a pure strafe sits on pitch 0 throughout). */
const onEdge = (a: Aim, box: ReturnType<typeof boxOf>): boolean =>
  Math.abs(Math.abs(a.yaw) - box.yaw) < ANG || (box.hi > 0 && (Math.abs(a.pitch - box.hi) < ANG || Math.abs(a.pitch - box.lo) < ANG));

describe('tracking', () => {
  it('starts at yaw 0, pitch 0, with a seeded heading', () => {
    for (const [, params] of SETS) {
      expect(trackingAim(7, 0, params)).toEqual({ yaw: 0, pitch: 0 });
      const a = aimOf(new Run({ ...cfg, params }));
      expect(a.yaw).toBeCloseTo(0, 12);
      expect(a.pitch).toBeCloseTo(0, 12);
    }
    const headings = [1, 2, 3, 4, 5, 6, 7, 8].map((s) => {
      const a = trackingAim(s, TICK_MS);
      return Math.atan2(a.pitch, a.yaw);
    });
    expect(new Set(headings).size).toBe(8);
    expect(trackingAim(7, 1234)).toEqual(trackingAim(7, 1234));
    expect(trackingAim(7, 1234, custom)).toEqual(trackingAim(7, 1234, custom));
  });

  it('trackingAim returns the angles at the last whole tick at or before tMs', () => {
    expect(trackingAim(7, 5)).toEqual(trackingAim(7, 4));
    expect(trackingAim(7, 5.999)).toEqual(trackingAim(7, 4));
    expect(trackingAim(7, 1)).toEqual({ yaw: 0, pitch: 0 });
    expect(trackingAim(7, -50)).toEqual({ yaw: 0, pitch: 0 });
    const a = trackingAim(7, TICK_MS);
    expect(Math.hypot(a.yaw, a.pitch)).toBeCloseTo((22 * TICK_MS) / 1000, 12);
  });

  it.each(SETS)('%s: over 60 s every tick stays in the box, clears the floor and steps at constant speed except when clamped onto an edge', (_name, params) => {
    const box = boxOf(params);
    for (const seed of [1, 7, 99]) {
      const run = new Run({ ...cfg, seed, durationMs: 60000, params });
      // Worst cases collected per tick, asserted once (90,000 expects per seed would be slow).
      let lowest = Infinity;
      const aims = aimsOf(run, 60000 / TICK_MS, (r) => {
        const tg = r.targets()[0];
        lowest = Math.min(lowest, tg.y - tg.r);
      });
      let clamped = 0;
      let outside = 0;
      let stepErr = 0;
      for (let k = 1; k < aims.length; k++) {
        const a = aims[k];
        outside = Math.max(outside, Math.abs(a.yaw) - box.yaw, a.pitch - box.hi, box.lo - a.pitch);
        const d = Math.hypot(a.yaw - aims[k - 1].yaw, a.pitch - aims[k - 1].pitch);
        if (onEdge(a, box)) clamped++;
        else stepErr = Math.max(stepErr, Math.abs(d - box.step));
      }
      expect(lowest).toBeGreaterThanOrEqual(FLOOR_CLEARANCE - EPS);
      expect(outside).toBeLessThanOrEqual(ANG);
      expect(stepErr).toBeLessThan(ANG);
      expect(clamped).toBeGreaterThan(0);
    }
  });

  it('moves in both axes with the defaults: pitch reaches half the allowed range up and down', () => {
    const box = boxOf();
    for (const seed of [1, 7, 99, 12345, 31337]) {
      const run = new Run({ ...cfg, seed, durationMs: 60000 });
      const aims = aimsOf(run, 60000 / TICK_MS);
      const pitches = aims.map((a) => a.pitch);
      const yaws = aims.map((a) => a.yaw);
      expect(Math.max(...pitches)).toBeGreaterThanOrEqual(box.hi / 2);
      expect(Math.min(...pitches)).toBeLessThanOrEqual(box.lo / 2);
      expect(Math.max(...yaws)).toBeGreaterThanOrEqual(box.yaw / 2);
      expect(Math.min(...yaws)).toBeLessThanOrEqual(-box.yaw / 2);
    }
  });

  it('with rangePitchDeg 0 pitch is exactly 0 on every tick and it strafes left and right', () => {
    const params = { rangePitchDeg: 0 };
    for (const seed of [1, 7, 99]) {
      const run = new Run({ ...cfg, seed, durationMs: 60000, params });
      const xs: number[] = [];
      aimsOf(run, 60000 / TICK_MS, (r) => {
        const tg = r.targets()[0];
        expect(tg.y).toBe(2.6);
        xs.push(tg.x);
      });
      expect(Math.max(...xs)).toBeGreaterThan(0);
      expect(Math.min(...xs)).toBeLessThan(0);
    }
    for (const t of [0, 2, 1000, 7777, 30000]) expect(trackingAim(3, t, params).pitch).toBe(0);
  });

  it.each(SETS)('%s: spontaneous heading changes differ by at least 60 degrees and come within the hold times', (_name, params) => {
    const box = boxOf(params);
    const p = resolveParams('tracking', params);
    for (const seed of [1, 7, 99, 12345]) {
      const run = new Run({ ...cfg, seed, durationMs: 60000, params });
      const aims = aimsOf(run, 60000 / TICK_MS);
      let changes = 0;
      let lastChange = -1;
      for (let k = 1; k + 1 < aims.length; k++) {
        // Heading into tick k and out of it, both full steps (no edge involved).
        if (onEdge(aims[k], box) || onEdge(aims[k + 1], box) || onEdge(aims[k - 1], box)) {
          lastChange = -1;
          continue;
        }
        const ax = aims[k].yaw - aims[k - 1].yaw;
        const ay = aims[k].pitch - aims[k - 1].pitch;
        const bx = aims[k + 1].yaw - aims[k].yaw;
        const by = aims[k + 1].pitch - aims[k].pitch;
        const cos = (ax * bx + ay * by) / (Math.hypot(ax, ay) * Math.hypot(bx, by));
        if (cos > 1 - 1e-9) continue;
        const deg = (Math.acos(Math.max(-1, Math.min(1, cos))) * 180) / Math.PI;
        expect(deg).toBeGreaterThanOrEqual(60 - 1e-4);
        if (lastChange >= 0) {
          const gap = (k - lastChange) * TICK_MS;
          expect(gap).toBeGreaterThanOrEqual(p.minHoldMs - TICK_MS);
          expect(gap).toBeLessThanOrEqual(p.maxHoldMs + TICK_MS);
        }
        lastChange = k;
        changes++;
      }
      expect(changes).toBeGreaterThan(5);
    }
  });

  it('reflects off an edge without resetting the hold', () => {
    // 0.25 deg per tick, no spontaneous change for 10 s, pure strafe so the bounce is easy to read.
    const params: Partial<TrackingParams> = { speedDegPerSec: 125, rangeYawDeg: 5, rangePitchDeg: 0, minHoldMs: 10000, maxHoldMs: 10000 };
    const run = new Run({ ...cfg, params });
    const yaws = aimsOf(run, 2000 / TICK_MS).map((a) => a.yaw);
    expect(Math.max(...yaws)).toBeCloseTo(5, 9);
    expect(Math.min(...yaws)).toBeCloseTo(-5, 9);
    const first = yaws.findIndex((y) => Math.abs(Math.abs(y) - 5) < 1e-9);
    expect(first).toBe(20);
    expect(yaws[first + 40]).toBeCloseTo(-yaws[first], 9);
    expect(yaws[first + 1]).toBeCloseTo(yaws[first - 1], 9);
  });

  it.each(SETS)('%s: trackingAim equals the drill target direction over 30 s (first 50 ticks, then every 37th, and the last)', (_name, params) => {
    const ticks = 30000 / TICK_MS;
    const run = new Run({ ...cfg, durationMs: 30000, params });
    const aims = aimsOf(run, ticks);
    // trackingAim re-steps from 0 on every call, so sample instead of checking all 15000 ticks.
    let worst = 0;
    let samples = 0;
    for (let k = 0; k <= ticks; k++) {
      if (k >= 50 && k % 37 !== 0 && k !== ticks) continue;
      const a = trackingAim(cfg.seed, k * TICK_MS, params);
      worst = Math.max(worst, Math.abs(a.yaw - aims[k].yaw), Math.abs(a.pitch - aims[k].pitch));
      samples++;
    }
    expect(samples).toBeGreaterThan(400);
    expect(worst).toBeLessThan(1e-9);
  });

  it.each(SETS)('%s: one trackingAim call stepping through 30 s lands where the drill does', (_name, params) => {
    const run = new Run({ ...cfg, durationMs: 30000, params });
    run.advance(30000);
    const a = trackingAim(cfg.seed, 30000, params);
    const b = aimOf(run);
    expect(a.yaw).toBeCloseTo(b.yaw, 9);
    expect(a.pitch).toBeCloseTo(b.pitch, 9);
  });

  it('target sits at the configured distance and radius', () => {
    for (const [params, dist, r] of [[undefined, 14, 0.5], [custom, 16, 0.3]] as const) {
      const run = new Run({ ...cfg, params });
      for (const t of [0, 500, 4000, 9990]) {
        run.advance(t);
        const tg = run.targets()[0];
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

  it.each(SETS)('%s: re-aiming every tick scores 100', (_name, params) => {
    const run = new Run({ ...cfg, params });
    driveTracking(run, params);
    expect(run.result().score).toBe(100);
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

describe('tracking liveOnTarget', () => {
  it('is true exactly on the ticks the aim is inside the target, and results are unchanged', () => {
    const plain = new Run(cfg);
    const read = new Run(cfg);
    expect(read.liveOnTarget()).toBe(false);
    const dir = { x: 0, y: 0, z: 0 };
    let on = 0;
    let off = 0;
    for (let k = 1; k <= 1500; k++) {
      // follow the target for the first 500 ticks, then hold still (it drifts away)
      if (k <= 500) {
        for (const r of [plain, read]) {
          const a = trackingAim(cfg.seed, k * TICK_MS);
          r.move((k - 1) * TICK_MS, Math.round(-(a.yaw - r.aim.yaw) / cfg.degPerCount), Math.round(-(a.pitch - r.aim.pitch) / cfg.degPerCount));
        }
      }
      plain.advance(k * TICK_MS);
      read.advance(k * TICK_MS);
      // the target and aim as the drill saw them at this tick
      aimDir(read.aim, dir);
      expect(read.liveOnTarget()).toBe(rayHitsSphere(dir, read.targets()[0]));
      if (read.liveOnTarget()) on++;
      else off++;
    }
    expect(on).toBeGreaterThan(100);
    expect(off).toBeGreaterThan(100);
    expect(read.result()).toEqual(plain.result());
  });
});
