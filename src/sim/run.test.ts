import { describe, expect, it } from 'vitest';
import { resolveParams, type DrillParamsOf } from './params';
import { Run } from './run';
import { DRILL_IDS, RULES_VERSION, TICK_MS, type DrillId, type RunConfig } from './types';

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

  it('ignores move at t >= durationMs', () => {
    const run = new Run(cfg);
    run.move(cfg.durationMs, 500, 500);
    expect(run.aim).toEqual({ yaw: 0, pitch: 0 });
  });

  it('runs exactly floor(min(t, durationMs) / TICK_MS) ticks however advance is called', () => {
    const make = () => {
      const count = { n: 0 };
      const run = new Run(cfg, () => ({
        targets: () => [],
        onDown: () => false,
        onTick: () => { count.n++; },
        over: () => false,
        liveScore: () => 0, liveHits: () => 0, liveShots: () => 0,
        result: (durationMs) => ({ drill: 'gridshot', durationMs, score: 0, hits: 0, shots: 0, accuracy: 0 }),
      }));
      return { run, count };
    };
    const a = make();
    for (let t = 0; t <= 400; t += 0.7) {
      a.run.advance(t);
      expect(a.count.n).toBe(Math.floor(t / TICK_MS));
    }
    const b = make();
    b.run.advance(1.9);
    expect(b.count.n).toBe(0);
    b.run.advance(5000);
    expect(b.count.n).toBe(cfg.durationMs / TICK_MS);
    b.run.advance(9000);
    expect(b.count.n).toBe(cfg.durationMs / TICK_MS);
  });

  const MODS = [undefined, { lifetimeMs: 300, shrinkTo: 0.3, moveDegPerSec: 45 }, { lifetimeMs: 400, suddenDeath: true }];
  it.each(DRILL_IDS.flatMap((d) => MODS.map((m) => [d, m] as const)))('%s with modifiers %j is unaffected by extra advance calls', (drill, modifiers) => {
    const drive = (extra: boolean) => {
      const run = new Run({ ...cfg, drill, modifiers });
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

  it('lists the five drills in order, at rules version 5', () => {
    expect(DRILL_IDS).toEqual(['gridshot', 'flicks', 'precision', 'tracking', 'clusters']);
    expect(RULES_VERSION).toBe(5);
  });

  it('passes the resolved params to the drill', () => {
    let seen: DrillParamsOf[DrillId] | undefined;
    const params = { cols: 4, live: NaN, radius: 99 };
    new Run({ ...cfg, params }, (_c, _r, p) => {
      seen = p;
      return { targets: () => [], onDown: () => false, onTick() {}, over: () => false, liveScore: () => 0, liveHits: () => 0, liveShots: () => 0, result: (durationMs) => ({ drill: 'gridshot', durationMs, score: 0, hits: 0, shots: 0, accuracy: 0 }) };
    });
    expect(seen).toEqual(resolveParams('gridshot', params));
    expect(seen).toMatchObject({ cols: 4, live: 3, radius: 0.5 });
  });

  it('stops ticking the drill once it is over, and records when', () => {
    const count = { n: 0 };
    const run = new Run({ ...cfg, durationMs: 100 }, () => ({
      targets: () => [],
      onDown: () => false,
      onTick: () => { count.n++; },
      over: () => count.n >= 7,
      liveScore: () => 0, liveHits: () => 0, liveShots: () => 0,
      result: (durationMs) => ({ drill: 'gridshot', durationMs, score: 0, hits: 0, shots: 0, accuracy: 0 }),
    }));
    expect(run.result().endedAtMs).toBe(100);
    run.advance(50);
    expect([count.n, run.finished]).toEqual([7, true]);
    run.advance(100);
    expect(count.n).toBe(7);
    expect(run.result()).toEqual({ drill: 'gridshot', durationMs: 100, score: 0, hits: 0, shots: 0, accuracy: 0, endedAtMs: 14 });
  });

  it('registers every drill and throws for an unknown id', () => {
    for (const drill of DRILL_IDS) {
      expect(() => new Run({ ...cfg, drill })).not.toThrow();
    }
    expect(() => new Run({ ...cfg, drill: 'nope' as DrillId })).toThrow(/nope/);
  });
});
