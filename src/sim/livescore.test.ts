import { describe, expect, it } from 'vitest';
import { anglesTo } from './math';
import { Run } from './run';
import { DRILL_IDS, TICK_MS, type DrillId, type Modifiers, type RunConfig } from './types';
import { trackingAim } from './drills/tracking';

const cfgOf = (drill: DrillId, modifiers?: Partial<Modifiers>): RunConfig => ({ drill, seed: 11, durationMs: 4000, degPerCount: 0.01, modifiers });

/** Scripted run; `peek` is called after every step. */
function script(drill: DrillId, peek?: (run: Run) => void, modifiers?: Partial<Modifiers>): Run {
  const cfg = cfgOf(drill, modifiers);
  const run = new Run(cfg);
  let t = 0;
  for (let i = 0; i < 400; i++) {
    t += TICK_MS * 5;
    if (drill === 'tracking') {
      const a = trackingAim(cfg.seed, t + (i % 3 === 0 ? 400 : 0));
      run.move(t, Math.round(-(a.yaw - run.aim.yaw) / cfg.degPerCount), Math.round(-(a.pitch - run.aim.pitch) / cfg.degPerCount));
    } else {
      const ts = run.targets();
      const tg = ts[i % ts.length];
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
    for (const d of DRILL_IDS) expect(new Run(cfgOf(d)).liveScore()).toBe(0);
  });

  it.each(['gridshot', 'flicks', 'precision'] as const)('%s matches result().score at the end and along the way', (drill) => {
    let seen = 0;
    script(drill, (run) => {
      expect(run.liveScore()).toBe(run.result().score);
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

  it.each(DRILL_IDS)('%s: interleaved liveScore calls leave result() unchanged', (drill) => {
    const plain = script(drill).result();
    const peeked = script(drill, (run) => {
      run.liveScore();
      run.liveScore();
    }).result();
    expect(peeked).toEqual(plain);
  });

  const MODS: Partial<Modifiers>[] = [{ lifetimeMs: 300, shrinkTo: 0.4, moveDegPerSec: 30 }, { lifetimeMs: 2000, moveDegPerSec: 5, suddenDeath: true }];
  it.each(['gridshot', 'flicks', 'precision'].flatMap((d) => MODS.map((m) => [d as DrillId, m] as const)))('%s with modifiers %j: liveScore matches and never changes the result', (drill, mods) => {
    script(drill, (run) => expect(run.liveScore()).toBe(run.result().score), mods);
    const plain = script(drill, undefined, mods).result();
    const peeked = script(drill, (run) => {
      run.liveScore();
      run.liveScore();
    }, mods).result();
    expect(peeked).toEqual(plain);
    expect(plain.shots).toBeGreaterThan(0);
  });
});
