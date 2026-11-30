import { describe, expect, it } from 'vitest';
import { LogWriter, replay } from '../log';
import { anglesTo } from '../math';
import { Run } from '../run';
import type { RunConfig } from '../types';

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
});
