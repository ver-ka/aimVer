import { describe, expect, it } from 'vitest';
import { Run } from './run';
import type { RunConfig } from './types';

const cfg: RunConfig = { drill: 'gridshot', seed: 9, durationMs: 1000, degPerCount: 0.01 };

describe('Run', () => {
  it('turns counts into degrees and clamps pitch', () => {
    const run = new Run(cfg);
    run.move(10, 100, 0);
    expect(run.aim.yaw).toBe(-1);
    run.move(20, 0, 100000);
    expect(run.aim.pitch).toBe(-89);
  });

  it('ignores input once finished', () => {
    const run = new Run(cfg);
    run.advance(cfg.durationMs);
    expect(run.finished).toBe(true);
    expect(run.down(cfg.durationMs + 5)).toBe(false);
    expect(run.result().shots).toBe(0);
  });

  it('ignores events at t >= durationMs', () => {
    const run = new Run(cfg);
    expect(run.down(cfg.durationMs)).toBe(false);
    expect(run.result().shots).toBe(0);
  });

  it('is unaffected by extra advance calls', () => {
    const drive = (extra: boolean) => {
      const run = new Run(cfg);
      let t = 0;
      for (let i = 0; i < 40; i++) {
        t += 20;
        if (extra) for (let a = t - 20; a < t; a += 0.7) run.advance(a);
        run.move(t, (i * 37) % 200 - 100, (i * 11) % 60 - 30);
        run.down(t + 1);
      }
      run.advance(cfg.durationMs);
      return run.result();
    };
    expect(drive(true)).toEqual(drive(false));
  });

  it('throws for unregistered drills', () => {
    expect(() => new Run({ ...cfg, drill: 'flicks' })).toThrow(/flicks/);
    expect(() => new Run({ ...cfg, drill: 'tracking' })).toThrow(/tracking/);
  });
});
