import { describe, expect, it } from 'vitest';
import { anglesTo } from './math';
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
});
