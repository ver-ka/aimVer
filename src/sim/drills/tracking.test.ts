import { describe, expect, it } from 'vitest';
import { LogWriter, replay } from '../log';
import { anglesTo } from '../math';
import { Run } from '../run';
import { TICK_MS, type RunConfig } from '../types';
import { trackingAngles } from './tracking';

const cfg: RunConfig = { drill: 'tracking', seed: 7, durationMs: 10000, degPerCount: 0.01 };

/** Re-aim at where the target will be on the next tick, every tick. */
function driveTracking(run: Run, log?: LogWriter): void {
  for (let t = 0; t < cfg.durationMs; t += TICK_MS) {
    const a = trackingAngles(cfg.seed, t + TICK_MS);
    const dx = Math.round(-(a.yaw - run.aim.yaw) / cfg.degPerCount);
    const dy = Math.round(-(a.pitch - run.aim.pitch) / cfg.degPerCount);
    run.move(t, dx, dy);
    log?.move(t, dx, dy);
  }
  run.advance(cfg.durationMs);
}

describe('tracking', () => {
  it('trackingAngles is pure', () => {
    expect(trackingAngles(7, 1234)).toEqual(trackingAngles(7, 1234));
    expect(trackingAngles(7, 1234)).not.toEqual(trackingAngles(8, 1234));
  });

  it('stays inside the yaw and pitch envelope', () => {
    for (const seed of [1, 7, 99, 12345]) {
      for (let t = 0; t <= 30000; t += 10) {
        const a = trackingAngles(seed, t);
        expect(Math.abs(a.yaw)).toBeLessThanOrEqual(26 + 1e-9);
        expect(Math.abs(a.pitch)).toBeLessThanOrEqual(5 + 1e-9);
      }
    }
  });

  it('drill target matches trackingAngles, 14 away, radius 0.5', () => {
    const run = new Run(cfg);
    for (const t of [0, 500, 4000, 9990]) {
      run.advance(t);
      const tg = run.targets()[0];
      const expected = trackingAngles(cfg.seed, Math.floor(t / TICK_MS) * TICK_MS);
      const a = anglesTo(tg.x, tg.y, tg.z);
      expect(a.yaw).toBeCloseTo(expected.yaw, 9);
      expect(a.pitch).toBeCloseTo(expected.pitch, 9);
      expect(Math.hypot(tg.x, tg.y - 2.6, tg.z)).toBeCloseTo(14, 9);
      expect(tg.r).toBe(0.5);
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

  it('re-aiming every tick scores above 95', () => {
    const run = new Run(cfg);
    driveTracking(run);
    expect(run.result().score).toBeGreaterThan(95);
  });

  it('replay gives a deep-equal result', () => {
    const run = new Run(cfg);
    const w = new LogWriter(cfg);
    driveTracking(run, w);
    expect(replay(w.finish())).toEqual(run.result());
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
