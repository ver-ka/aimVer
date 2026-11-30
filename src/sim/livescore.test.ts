import { describe, expect, it } from 'vitest';
import { anglesTo } from './math';
import { Run } from './run';
import { TICK_MS, type DrillId, type RunConfig } from './types';
import { trackingAngles } from './drills/tracking';

const cfgOf = (drill: DrillId): RunConfig => ({ drill, seed: 11, durationMs: 4000, degPerCount: 0.01 });

/** Scripted run; `peek` is called after every step. */
function script(drill: DrillId, peek?: (run: Run) => void): Run {
  const cfg = cfgOf(drill);
  const run = new Run(cfg);
  let t = 0;
  for (let i = 0; i < 400; i++) {
    t += TICK_MS * 5;
    if (drill === 'tracking') {
      const a = trackingAngles(cfg.seed, t + (i % 3 === 0 ? 40 : 0));
      run.move(t, Math.round(-(a.yaw - run.aim.yaw) / cfg.degPerCount), Math.round(-(a.pitch - run.aim.pitch) / cfg.degPerCount));
    } else {
      const tg = run.targets()[0];
      const a = anglesTo(tg.x, tg.y, tg.z);
      const off = i % 4 === 3 ? 900 : 0;
      run.move(t, Math.round(-(a.yaw - run.aim.yaw) / cfg.degPerCount) + off, Math.round(-(a.pitch - run.aim.pitch) / cfg.degPerCount));
      if (i % 2 === 1) run.down(t + 1);
    }
    peek?.(run);
  }
  run.advance(cfg.durationMs);
  return run;
}

describe('liveScore', () => {
  it('is 0 before anything happens', () => {
    for (const d of ['gridshot', 'flicks', 'tracking'] as const) expect(new Run(cfgOf(d)).liveScore()).toBe(0);
  });

  it('gridshot matches result().score at the end and along the way', () => {
    script('gridshot', (run) => expect(run.liveScore()).toBe(run.result().score));
  });

  it('flicks (throughput) matches result().throughput at the end and along the way', () => {
    let seen = 0;
    script('flicks', (run) => {
      expect(run.liveScore()).toBe(run.result().throughput);
      if (run.liveScore() > 0) seen++;
    });
    expect(seen).toBeGreaterThan(0);
  });

  it('tracking matches result().onTargetPct at the end and along the way', () => {
    let seen = 0;
    script('tracking', (run) => {
      expect(run.liveScore()).toBe(run.result().onTargetPct);
      if (run.liveScore() > 0) seen++;
    });
    expect(seen).toBeGreaterThan(0);
  });

  it.each(['gridshot', 'flicks', 'tracking'] as const)('%s: interleaved liveScore calls leave result() unchanged', (drill) => {
    const plain = script(drill).result();
    const peeked = script(drill, (run) => {
      run.liveScore();
      run.liveScore();
    }).result();
    expect(peeked).toEqual(plain);
  });
});
