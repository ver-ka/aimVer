import { describe, expect, it } from 'vitest';
import { resolveParams, type DrillParamsOf } from './params';
import { Run } from './run';
import { CLASSIC_DRILLS, DRILL_IDS, RULES_VERSION, TICK_MS, type DrillId, type RunConfig } from './types';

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

  it('lists the seven drills in order, the classic five frozen, at rules version 5', () => {
    expect(DRILL_IDS).toEqual(['gridshot', 'flicks', 'precision', 'tracking', 'clusters', 'switchtrack', 'switchflick']);
    expect(CLASSIC_DRILLS).toEqual(['gridshot', 'flicks', 'precision', 'tracking', 'clusters']);
    expect(Object.isFrozen(CLASSIC_DRILLS)).toBe(true);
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

describe('Run.up', () => {
  /** A drill that counts its ticks and records its releases. */
  const counting = (withUp: boolean) => {
    const seen = { ticks: 0, ups: [] as number[] };
    const factory = () => ({
      targets: () => [],
      onDown: () => false,
      onTick: () => { seen.ticks++; },
      ...(withUp && { onUp: (t: number) => { seen.ups.push(t); } }),
      over: () => false,
      liveScore: () => 0, liveHits: () => 0, liveShots: () => 0,
      result: (durationMs: number) => ({ drill: 'switchtrack' as const, durationMs, score: 0, hits: 0, shots: 0, accuracy: 0 }),
    });
    return { seen, factory };
  };

  it('advances to t, then the drill sees the release; nothing once finished', () => {
    const { seen, factory } = counting(true);
    const run = new Run({ ...cfg, drill: 'switchtrack' }, factory);
    run.up(301);
    expect(seen.ticks).toBe(150);
    expect(seen.ups).toEqual([301]);
    run.up(cfg.durationMs);
    expect(seen.ticks).toBe(cfg.durationMs / TICK_MS);
    expect(seen.ups).toEqual([301]);
    expect(run.finished).toBe(true);
    run.up(cfg.durationMs + 50);
    expect(seen.ups).toEqual([301]);
  });

  it('is a no-op on an arcade run', () => {
    const { seen, factory } = counting(true);
    const run = new Run({ ...cfg, arcade: { v: 1, win: 'score', slot: 0, roster: 2 } }, factory);
    run.up(500);
    expect(seen).toEqual({ ticks: 0, ups: [] });
  });

  it('on a drill without onUp changes nothing', () => {
    for (const drill of DRILL_IDS.filter((d) => d !== 'switchtrack')) {
      for (const modifiers of [undefined, { lifetimeMs: 300, moveDegPerSec: 20 }]) {
        const drive = (ups: boolean) => {
          const run = new Run({ ...cfg, drill, modifiers, durationMs: 3000 });
          let t = 0;
          for (let i = 0; i < 60; i++) {
            t += 23;
            run.move(t, (i * 37) % 200 - 100, (i * 11) % 60 - 30);
            run.down(t + 1);
            if (ups) {
              run.up(t + 1);
              run.up(t + 9);
            }
          }
          run.advance(3000);
          return { result: run.result(), targets: run.targets().map((x) => ({ ...x })) };
        };
        expect(drive(true), drill).toEqual(drive(false));
      }
    }
  });
});
