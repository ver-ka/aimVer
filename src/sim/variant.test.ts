import { describe, expect, it } from 'vitest';
import { trackingAim } from './drills/tracking';
import { LogWriter, replay, type RunLog } from './log';
import { anglesTo } from './math';
import { Run } from './run';
import { DRILL_IDS, type DrillId, type RunConfig, type RunResult, type Variant } from './types';

/**
 * Copied from unmodified.test.ts (not imported, so that file stays untouched): aims at a rotating
 * target (2.5 deg off every fourth step) and clicks; tracking follows with a lead. Snapshots after every step.
 */
function drive(cfg: RunConfig, steps: number, snap: boolean): { snaps: number[][]; result: RunResult } {
  const run = new Run(cfg);
  const snaps: number[][] = [];
  const take = () => {
    if (!snap) return;
    const row: number[] = [];
    for (const tg of run.targets()) row.push(tg.id, tg.x, tg.y, tg.z, tg.r);
    snaps.push(row);
  };
  take();
  let t = 0;
  for (let i = 0; i < steps; i++) {
    t += 13 + ((i * 7) % 11);
    let yaw: number;
    let pitch: number;
    if (cfg.drill === 'tracking') {
      ({ yaw, pitch } = trackingAim(cfg.seed, t + 40 * (i % 3), cfg.params));
    } else {
      const ts = run.targets();
      const tg = ts[(i * 5) % ts.length];
      ({ yaw, pitch } = anglesTo(tg.x, tg.y, tg.z));
      if (i % 4 === 3) yaw += 2.5;
    }
    run.move(t, Math.round(-(yaw - run.aim.yaw) / cfg.degPerCount), Math.round(-(pitch - run.aim.pitch) / cfg.degPerCount));
    if (cfg.drill !== 'tracking') run.down(t + 1);
    take();
  }
  run.advance(cfg.durationMs);
  return { snaps, result: run.result() };
}

const base = (drill: DrillId, seed: number, variant?: Partial<Variant>): RunConfig => {
  const cfg: RunConfig = { drill, seed, durationMs: 8000, degPerCount: 0.01 };
  if (variant !== undefined) cfg.variant = variant;
  return cfg;
};

describe('variant', () => {
  it.each(DRILL_IDS)('%s: no variant is the same run (guard)', (drill) => {
    for (const seed of [1, 2, 3]) {
      const plain = drive(base(drill, seed), 120, true);
      expect(drive(base(drill, seed, {}), 120, true)).toStrictEqual(plain);
      expect(drive(base(drill, seed, { sizeMul: null, mirror: false }), 120, true)).toStrictEqual(plain);
    }
  });

  it('tiny shrinks every target', () => {
    const grid = new Run(base('gridshot', 1, { sizeMul: 0.6 }));
    expect(grid.targets().length).toBeGreaterThan(0);
    for (const tg of grid.targets()) expect(tg.r).toBe(0.3);
    const tracking = new Run(base('tracking', 1, { sizeMul: 0.6 }));
    expect(tracking.targets().map((tg) => tg.r)).toEqual([0.3]);
    const clusters = new Run(base('clusters', 1, { sizeMul: 0.6 }));
    expect(clusters.targets().length).toBeGreaterThan(0);
    for (const tg of clusters.targets()) expect(tg.r).toBe(0.18);
  });

  it('mirrored turns yaw the other way', () => {
    const k = 0.01;
    const mirrored = new Run(base('gridshot', 1, { mirror: true }));
    mirrored.move(1, 10, 4);
    expect(mirrored.aim).toEqual({ yaw: 10 * k, pitch: -4 * k });
    const plain = new Run(base('gridshot', 1));
    plain.move(1, 10, 4);
    expect(plain.aim).toEqual({ yaw: -10 * k, pitch: -4 * k });
  });

  /** A scripted live run, logged as a session logs it. */
  function live(cfg: RunConfig): { run: Run; log: RunLog } {
    const run = new Run(cfg);
    const writer = new LogWriter(cfg);
    let t = 0;
    for (let i = 0; i < 200; i++) {
      t += 11 + ((i * 7) % 13);
      const dx = ((i * 37) % 41) - 20;
      const dy = ((i * 23) % 17) - 8;
      writer.move(t, dx, dy);
      run.move(t, dx, dy);
      if (cfg.drill !== 'tracking' && i % 3 === 0) {
        writer.down(t + 1);
        run.down(t + 1);
      }
    }
    run.advance(cfg.durationMs);
    return { run, log: writer.finish() };
  }

  function replayRun(log: RunLog): Run {
    const run = new Run(log.cfg);
    for (let i = 0; i < log.n; i++) {
      if (log.kind[i] === 0) run.move(log.t[i], log.dx[i], log.dy[i]);
      else run.down(log.t[i]);
    }
    run.advance(log.cfg.durationMs);
    return run;
  }

  it.each([
    ['gridshot', { sizeMul: 0.6 }],
    ['gridshot', { mirror: true }],
    ['tracking', { sizeMul: 0.6 }],
    ['tracking', { mirror: true }],
  ] as const)('%s %o: a variant run replays to its live result', (drill, variant) => {
    const { run, log } = live({ ...base(drill, 4), durationMs: 6000, variant: { ...variant } });
    expect(log.cfg.variant).toEqual(variant);
    expect(replay(log)).toEqual(run.result());
    expect(replayRun(log).aim).toEqual(run.aim);
  });

  it('LogWriter copies variant', () => {
    const variant: Partial<Variant> = { sizeMul: 0.6, mirror: true };
    const writer = new LogWriter(base('gridshot', 1, variant));
    variant.sizeMul = 0.9;
    variant.mirror = false;
    expect(writer.finish().cfg.variant).toEqual({ sizeMul: 0.6, mirror: true });
  });
});
