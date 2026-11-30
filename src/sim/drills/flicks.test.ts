import { describe, expect, it } from 'vitest';
import { LogWriter, replay } from '../log';
import { anglesTo } from '../math';
import { Run } from '../run';
import type { RunConfig } from '../types';
import { measureTrial } from './flicks';

const cfg: RunConfig = { drill: 'flicks', seed: 9, durationMs: 60000, degPerCount: 0.01 };

function aimAt(run: Run, t: number, log?: LogWriter): void {
  const tg = run.targets()[0];
  const a = anglesTo(tg.x, tg.y, tg.z);
  const dx = Math.round(-(a.yaw - run.aim.yaw) / cfg.degPerCount);
  const dy = Math.round(-(a.pitch - run.aim.pitch) / cfg.degPerCount);
  run.move(t, dx, dy);
  log?.move(t, dx, dy);
}

describe('flicks', () => {
  it('first target is 14 away, >= 8 deg from (0,0) and inside the ranges', () => {
    for (let seed = 1; seed <= 50; seed++) {
      const run = new Run({ ...cfg, seed });
      expect(run.targets()).toHaveLength(1);
      const tg = run.targets()[0];
      const a = anglesTo(tg.x, tg.y, tg.z);
      expect(Math.hypot(a.yaw, a.pitch)).toBeGreaterThanOrEqual(8 - 1e-9);
      expect(Math.abs(a.yaw)).toBeLessThanOrEqual(30 + 1e-9);
      expect(Math.abs(a.pitch)).toBeLessThanOrEqual(12 + 1e-9);
      expect(Math.hypot(tg.x, tg.y - 2.6, tg.z)).toBeCloseTo(14, 9);
      expect([0.25, 0.35, 0.5]).toContain(tg.r);
    }
  });

  it('a hit and a miss both replace the target', () => {
    const run = new Run(cfg);
    const id0 = run.targets()[0].id;
    aimAt(run, 10);
    expect(run.down(20)).toBe(true);
    const id1 = run.targets()[0].id;
    expect(id1).not.toBe(id0);
    run.move(30, 0, -1e6);
    expect(run.down(40)).toBe(false);
    expect(run.targets()[0].id).not.toBe(id1);
    const r = run.result();
    expect([r.hits, r.shots]).toEqual([1, 2]);
  });

  it('10 scripted hits score throughput; replay matches', () => {
    const run = new Run(cfg);
    const w = new LogWriter(cfg);
    let t = 0;
    for (let i = 0; i < 10; i++) {
      aimAt(run, (t += 100), w);
      expect(run.down((t += 100 + i * 37))).toBe(true);
      w.down(t);
    }
    run.advance(cfg.durationMs);
    const r = run.result();
    expect(r.hits).toBe(10);
    expect(r.accuracy).toBe(1);
    expect(r.throughput).toBeGreaterThan(0);
    expect(r.score).toBe(r.throughput);
    expect(replay(w.finish())).toEqual(r);
  });

  it('measureTrial pins distance and the sign of the error', () => {
    const o = { distanceDeg: 0, errDeg: 0 };
    measureTrial(0, 0, 6, 8, 6.6, 8.8, o); // 1 deg past the centre
    expect(o.distanceDeg).toBeCloseTo(10, 12);
    expect(o.errDeg).toBeCloseTo(1, 12);
    measureTrial(0, 0, 6, 8, 5.4, 7.2, o); // 1 deg short
    expect(o.errDeg).toBeCloseTo(-1, 12);
    measureTrial(0, 0, 6, 8, 6, 8, o);
    expect(o.errDeg).toBeCloseTo(0, 12);
    measureTrial(2, 3, 2, 3, 5, 5, o); // zero-length movement
    expect([o.distanceDeg, o.errDeg]).toEqual([0, 0]);
  });

  it('drill throughput matches hand-computed trials with offset clicks', () => {
    const run = new Run(cfg);
    const k = cfg.degPerCount;
    const clickAt = (off: number, tMove: number, tClick: number): { d: number } => {
      const tg = run.targets()[0];
      const a = anglesTo(tg.x, tg.y, tg.z);
      const ay = a.yaw - run.aim.yaw;
      const ap = a.pitch - run.aim.pitch;
      const d = Math.hypot(ay, ap);
      const yaw = a.yaw + (ay / d) * off;
      const pitch = a.pitch + (ap / d) * off;
      run.move(tMove, Math.round(-(yaw - run.aim.yaw) / k), Math.round(-(pitch - run.aim.pitch) / k));
      run.down(tClick);
      return { d };
    };
    const t1 = clickAt(1, 100, 300); // 1 deg past, mt 300
    const t2 = clickAt(-1, 400, 800); // 1 deg short, mt 500
    const sd = Math.SQRT2;
    const we = 4.133 * sd;
    const id = (Math.log2(t1.d / we + 1) + Math.log2(t2.d / we + 1)) / 2;
    expect(run.result().throughput).toBeCloseTo(id / 0.4, 1);
    expect(t1.d).toBeGreaterThanOrEqual(8 - 0.01);
  });

  it('ignores clicks past trial capacity', () => {
    const short: RunConfig = { ...cfg, durationMs: 100 }; // capacity 6
    const run = new Run(short);
    let t = 0;
    for (let i = 0; i < 6; i++) {
      aimAt(run, (t += 5));
      expect(run.down((t += 5))).toBe(true);
    }
    const id = run.targets()[0].id;
    aimAt(run, (t += 5));
    expect(run.down((t += 5))).toBe(false);
    expect(run.targets()[0].id).toBe(id);
    expect(run.result().shots).toBe(6);
  });
});
