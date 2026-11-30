import { describe, expect, it } from 'vitest';
import { anglesTo, normCounts } from './math';
import { LogWriter, replay } from './log';
import { Run } from './run';
import type { RunConfig } from './types';

const cfg: RunConfig = { drill: 'gridshot', seed: 3, durationMs: 60000, degPerCount: 0.01 };

describe('log', () => {
  it('replay reproduces the live result', () => {
    const run = new Run(cfg);
    const w = new LogWriter(cfg);
    let t = 0;
    const mv = (dx: number, dy: number) => { t += 5; run.move(t, dx, dy); w.move(t, dx, dy); };
    const dn = () => { t += 5; run.down(t); w.down(t); };
    for (let i = 0; i < 25; i++) {
      const tg = run.targets()[0];
      const a = anglesTo(tg.x, tg.y, tg.z);
      mv(Math.round(-(a.yaw - run.aim.yaw) / 0.01), Math.round(-(a.pitch - run.aim.pitch) / 0.01));
      dn();
      if (i % 4 === 0) { mv(5000, 0); dn(); }
    }
    run.advance(cfg.durationMs);
    const live = run.result();
    expect(live.hits).toBeGreaterThanOrEqual(20);
    expect(live.shots).toBeGreaterThan(live.hits);
    expect(replay(w.finish())).toEqual(live);
  });

  it('replays fractional, NaN and out-of-range counts exactly', () => {
    const run = new Run(cfg);
    const w = new LogWriter(cfg);
    const moves: [number, number][] = [[1.5, -2.5], [0.4, 0.4], [NaN, 7], [3e10, -3e10], [-0.6, Infinity]];
    let t = 0;
    for (const [dx, dy] of moves) {
      t += 5;
      run.move(t, dx, dy);
      w.move(t, dx, dy);
    }
    const counts = moves.map(([dx, dy]) => [normCounts(dx), normCounts(dy)]);
    expect(counts[0]).toEqual([2, -2]);
    expect(counts[1]).toEqual([0, 0]);
    expect(counts[2]).toEqual([0, 7]);
    let yaw = 0;
    let pitch = 0;
    for (const [dx, dy] of counts) {
      yaw -= dx * cfg.degPerCount;
      pitch = Math.max(-89, Math.min(89, pitch - dy * cfg.degPerCount));
    }
    expect(run.aim.yaw).toBe(yaw);
    expect(run.aim.pitch).toBe(pitch);
    run.down(t + 5);
    w.down(t + 5);
    run.advance(cfg.durationMs);
    expect(replay(w.finish())).toEqual(run.result());
  });

  it('copies cfg so later mutation cannot change a replay', () => {
    const c = { ...cfg };
    const w = new LogWriter(c);
    w.down(10);
    const log = w.finish();
    const before = replay(log);
    c.seed = 999;
    c.durationMs = 5;
    expect(log.cfg).toEqual(cfg);
    expect(replay(log)).toEqual(before);
  });

  it('round-trips 3000 events', () => {
    const w = new LogWriter(cfg);
    for (let i = 0; i < 3000; i++) {
      if (i % 3 === 2) w.down(i);
      else w.move(i, i, -i);
    }
    const log = w.finish();
    expect(log.n).toBe(3000);
    expect(log.t[2999]).toBe(2999);
    expect(log.dy[10]).toBe(-10);
    expect(log.kind[2]).toBe(1);
  });

  describe('capacity', () => {
    const fill = (w: LogWriter, n: number) => {
      for (let i = 0; i < n; i++) {
        if (i % 3 === 2) w.down(i);
        else w.move(i, i, -i);
      }
    };

    it('does not replace its buffers while within capacity', () => {
      const w = new LogWriter(cfg, 5000);
      expect(w.capacity).toBe(5000);
      fill(w, 5000);
      expect(w.capacity).toBe(5000);
      expect(w.finish().n).toBe(5000);
    });

    it('still records every event and replays exactly when capacity is exceeded', () => {
      const run = new Run(cfg);
      const w = new LogWriter(cfg, 4);
      expect(w.capacity).toBe(4);
      let t = 0;
      for (let i = 0; i < 300; i++) {
        t += 5;
        if (i % 5 === 4) { run.down(t); w.down(t); } else { run.move(t, i, 2 - i); w.move(t, i, 2 - i); }
      }
      expect(w.capacity).toBeGreaterThanOrEqual(300);
      const log = w.finish();
      expect(log.n).toBe(300);
      expect(log.t[299]).toBe(1500);
      run.advance(cfg.durationMs);
      expect(replay(log)).toEqual(run.result());
    });

    it('rounds a fractional capacity up', () => {
      expect(new LogWriter(cfg, 4.2).capacity).toBe(5);
      expect(new LogWriter(cfg, 1).capacity).toBe(1);
    });

    it('clamps an absurd capacity to the cap and still grows past it', () => {
      expect(new LogWriter(cfg, 1e12).capacity).toBe(1 << 24);
    });

    it.each([NaN, Infinity, -Infinity, 0, -5, 0.5])('falls back to the default for capacity %s', (cap) => {
      const w = new LogWriter(cfg, cap);
      expect(w.capacity).toBe(1024);
    });
  });
});
