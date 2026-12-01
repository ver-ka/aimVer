import { describe, expect, it } from 'vitest';
import { throughput, type Trial } from './fitts';
import { anglesTo } from './math';
import { TargetMods, shrinkRadius } from './modifiers';
import {
  DEFAULT_SHRINK_LIFETIME_MS,
  MIN_TARGET_RADIUS,
  MODIFIER_BOUNDS,
  MOVE_RANGE_DEG,
  VIEW_PITCH_DEG,
  VIEW_YAW_DEG,
  resolveModifiers,
} from './params';
import { Run } from './run';
import { NO_MODIFIERS, TICK_MS, type Aim, type DrillId, type Modifiers, type RunConfig, type Target } from './types';
import { measureTrial } from './drills/flicks';

const EPS = 1e-9;
const CLICK_DRILLS = ['gridshot', 'flicks', 'precision'] as const;

const cfgOf = (drill: DrillId, modifiers?: Partial<Modifiers>, extra?: Partial<RunConfig>): RunConfig => ({
  drill,
  seed: 3,
  durationMs: 5000,
  degPerCount: 0.001,
  modifiers,
  ...extra,
});

const ids = (run: Run): number[] => run.targets().map((t) => t.id);
const anglesOf = (t: Target): Aim => anglesTo(t.x, t.y, t.z);

/** Moves the aim to (yaw, pitch) at time t, in whole counts. */
function aimTo(run: Run, yaw: number, pitch: number, t: number): void {
  const k = run.cfg.degPerCount;
  run.move(t, Math.round(-(yaw - run.aim.yaw) / k), Math.round(-(pitch - run.aim.pitch) / k));
}

function aimAtTarget(run: Run, i: number, t: number): void {
  run.advance(t);
  const a = anglesOf(run.targets()[i]);
  aimTo(run, a.yaw, a.pitch, t);
}

/** A click far from every target: pitch clamps to 89. */
function miss(run: Run, t: number): boolean {
  run.move(t, 0, -1e9);
  return run.down(t);
}

describe('resolveModifiers', () => {
  it('holds the specified bounds and constants', () => {
    expect(MODIFIER_BOUNDS).toEqual({ lifetimeMs: { min: 300, max: 5000 }, shrinkTo: { min: 0.2, max: 0.9 }, moveDegPerSec: { min: 1, max: 60 } });
    expect([DEFAULT_SHRINK_LIFETIME_MS, MOVE_RANGE_DEG, MIN_TARGET_RADIUS, VIEW_YAW_DEG, VIEW_PITCH_DEG]).toEqual([1500, 3, 0.05, 40, 28]);
    expect(NO_MODIFIERS).toEqual({ lifetimeMs: null, shrinkTo: null, moveDegPerSec: null, suddenDeath: false });
  });

  it('turns every field off by default', () => {
    for (const drill of CLICK_DRILLS) {
      expect(resolveModifiers(drill)).toEqual(NO_MODIFIERS);
      expect(resolveModifiers(drill, {})).toEqual(NO_MODIFIERS);
      expect(resolveModifiers(drill, null as unknown as Partial<Modifiers>)).toEqual(NO_MODIFIERS);
    }
  });

  it('passes values within the bounds through, the bounds included', () => {
    const all: Modifiers = { lifetimeMs: 800, shrinkTo: 0.5, moveDegPerSec: 20, suddenDeath: true };
    for (const drill of CLICK_DRILLS) expect(resolveModifiers(drill, all)).toEqual(all);
    for (const v of [300, 5000, 1234.5]) expect(resolveModifiers('gridshot', { lifetimeMs: v }).lifetimeMs).toBe(v);
    for (const v of [0.2, 0.9]) expect(resolveModifiers('gridshot', { shrinkTo: v, lifetimeMs: 400 }).shrinkTo).toBe(v);
    for (const v of [1, 60, 7.5]) expect(resolveModifiers('gridshot', { moveDegPerSec: v }).moveDegPerSec).toBe(v);
  });

  it('turns off a field that is out of bounds, non-finite or the wrong type, leaving the others', () => {
    const bad: unknown[] = [NaN, Infinity, -Infinity, '800', null, true, {}];
    for (const v of [299, 5001, ...bad]) {
      expect(resolveModifiers('flicks', { lifetimeMs: v as number, moveDegPerSec: 5 })).toEqual({ ...NO_MODIFIERS, moveDegPerSec: 5 });
    }
    for (const v of [0.19, 0.91, 0, 1, ...bad]) {
      expect(resolveModifiers('flicks', { shrinkTo: v as number, lifetimeMs: 400 })).toEqual({ ...NO_MODIFIERS, lifetimeMs: 400 });
    }
    for (const v of [0, 0.99, 60.01, -5, ...bad]) {
      expect(resolveModifiers('precision', { moveDegPerSec: v as number, suddenDeath: true })).toEqual({ ...NO_MODIFIERS, suddenDeath: true });
    }
  });

  it('sudden death is on only for the literal true', () => {
    for (const v of ['true', 1, 'yes', {}, null]) {
      expect(resolveModifiers('gridshot', { suddenDeath: v as boolean }).suddenDeath).toBe(false);
    }
    expect(resolveModifiers('gridshot', { suddenDeath: true }).suddenDeath).toBe(true);
  });

  it('shrinking sets the default lifetime when none is set', () => {
    expect(resolveModifiers('gridshot', { shrinkTo: 0.5 })).toEqual({ ...NO_MODIFIERS, shrinkTo: 0.5, lifetimeMs: 1500 });
    expect(resolveModifiers('gridshot', { shrinkTo: 0.5, lifetimeMs: 9000 })).toEqual({ ...NO_MODIFIERS, shrinkTo: 0.5, lifetimeMs: 1500 });
    expect(resolveModifiers('gridshot', { shrinkTo: 0.5, lifetimeMs: 700 }).lifetimeMs).toBe(700);
    expect(resolveModifiers('gridshot', { shrinkTo: 2 }).lifetimeMs).toBeNull();
  });

  it('tracking never has modifiers', () => {
    const all: Modifiers = { lifetimeMs: 800, shrinkTo: 0.5, moveDegPerSec: 20, suddenDeath: true };
    expect(resolveModifiers('tracking', all)).toEqual(NO_MODIFIERS);
  });

  it('Run hands the resolved modifiers to the drill factory', () => {
    let seen: Modifiers | undefined;
    const mods = { shrinkTo: 0.4, moveDegPerSec: 99, suddenDeath: true };
    new Run(cfgOf('precision', mods), (_c, _r, _p, m) => {
      seen = m;
      return { targets: () => [], onDown: () => false, onTick() {}, over: () => false, liveScore: () => 0, result: (durationMs) => ({ drill: 'precision', durationMs, score: 0, hits: 0, shots: 0, accuracy: 0 }) };
    });
    expect(seen).toEqual(resolveModifiers('precision', mods));
    expect(seen).toEqual({ lifetimeMs: 1500, shrinkTo: 0.4, moveDegPerSec: null, suddenDeath: true });
  });
});

describe('lifetime', () => {
  it('gridshot: staggered start ages, expiry on the tick the age reaches the lifetime, respawn like a hit', () => {
    // 300 ms = 150 ticks; three targets start at ages 0, 50 and 100, so expire at ticks 150, 100 and 50.
    const run = new Run(cfgOf('gridshot', { lifetimeMs: 300 }));
    const start = ids(run);
    const cell = (t: Target) => `${t.x},${t.y}`;
    run.advance(98);
    expect(ids(run)).toEqual(start);
    const before2 = cell(run.targets()[2]);
    run.advance(100);
    expect(ids(run).slice(0, 2)).toEqual(start.slice(0, 2));
    expect(ids(run)[2]).not.toBe(start[2]);
    expect(cell(run.targets()[2])).not.toBe(before2);
    expect(new Set(run.targets().map(cell)).size).toBe(3);
    expect(run.result()).toMatchObject({ hits: 0, shots: 1, score: 0 });
    run.advance(198);
    expect(run.result().shots).toBe(1);
    run.advance(200);
    expect(ids(run)[1]).not.toBe(start[1]);
    run.advance(300);
    expect(ids(run)[0]).not.toBe(start[0]);
    // Target 2 respawned at tick 50 with age 0: it expires again at tick 200 (400 ms).
    const second = ids(run)[2];
    run.advance(398);
    expect(ids(run)[2]).toBe(second);
    run.advance(400);
    expect(ids(run)[2]).not.toBe(second);
    expect(run.result()).toMatchObject({ hits: 0, shots: 4, accuracy: 0 });
  });

  it('rounds the lifetime up to whole ticks', () => {
    // 301 ms = 151 ticks; target 2 starts at age floor(2 * 151 / 3) = 100, so expires at tick 51.
    const run = new Run(cfgOf('gridshot', { lifetimeMs: 301 }));
    run.advance(100);
    expect(run.result().shots).toBe(0);
    run.advance(102);
    expect(run.result().shots).toBe(1);
  });

  it('a hit target restarts at age 0', () => {
    const run = new Run(cfgOf('gridshot', { lifetimeMs: 300 }));
    aimAtTarget(run, 0, 60);
    expect(run.down(60)).toBe(true);
    const id = ids(run)[0];
    run.advance(358);
    expect(ids(run)[0]).toBe(id);
    run.advance(360);
    expect(ids(run)[0]).not.toBe(id);
  });

  it.each(['gridshot', 'precision'] as const)('%s: an expiry costs a shot and 50 points, floored at 0', (drill) => {
    // Lifetime 600 ms = 300 ticks; precision's 6 targets start at ages 0, 50 .. 250 and gridshot's 3 at 0, 100, 200.
    const run = new Run(cfgOf(drill, { lifetimeMs: 600 }));
    aimAtTarget(run, 0, 20);
    expect(run.down(20)).toBe(true);
    expect(run.liveScore()).toBe(100);
    const n = run.targets().length;
    const firstExpiry = (300 - Math.floor(((n - 1) * 300) / n)) * TICK_MS;
    run.advance(firstExpiry);
    expect(run.result()).toMatchObject({ hits: 1, shots: 2, score: 50 });
    run.advance(1199);
    const r = run.result();
    expect(r.shots).toBeGreaterThan(3);
    expect(r.score).toBe(0);
    expect(r.accuracy).toBe(1 / r.shots);
    expect(run.liveScore()).toBe(0);
  });

  it('flicks: an expiry moves on to the next target, costs a shot and records no trial', () => {
    const run = new Run(cfgOf('flicks', { lifetimeMs: 400 }));
    const id = ids(run)[0];
    run.advance(398);
    expect(ids(run)[0]).toBe(id);
    run.advance(400);
    const outer = anglesOf(run.targets()[0]);
    expect(Math.hypot(outer.yaw, outer.pitch)).toBeGreaterThanOrEqual(8 - EPS);
    expect(run.result()).toMatchObject({ hits: 0, shots: 1, throughput: 0 });
    run.advance(800);
    const centre = anglesOf(run.targets()[0]);
    expect(Math.hypot(centre.yaw, centre.pitch)).toBeLessThan(EPS);
    expect(run.result()).toMatchObject({ hits: 0, shots: 2, throughput: 0, score: 0 });
  });

  it('flicks: throughput counts only the hits, measured from the aim when each target appeared', () => {
    const run = new Run(cfgOf('flicks', { lifetimeMs: 1000 }));
    expect(run.down(10)).toBe(true); // opening centre hit: no trial
    // Rest on the outer target without clicking; it expires at tick 5 + 500 (1010 ms) and the centre appears.
    aimAtTarget(run, 0, 200);
    run.advance(1010);
    const fromA = { ...run.aim };
    const trials: Trial[] = [];
    const o = { distanceDeg: 0, errDeg: 0 };
    aimTo(run, 0.05, -0.03, 1200);
    expect(run.down(1300)).toBe(true);
    measureTrial(fromA.yaw, fromA.pitch, 0, 0, run.aim.yaw, run.aim.pitch, o);
    trials.push({ distanceDeg: o.distanceDeg, mtMs: 290, errDeg: o.errDeg });
    const fromB = { ...run.aim };
    const outer = anglesOf(run.targets()[0]);
    aimTo(run, outer.yaw, outer.pitch, 1400);
    expect(run.down(1500)).toBe(true);
    measureTrial(fromB.yaw, fromB.pitch, outer.yaw, outer.pitch, run.aim.yaw, run.aim.pitch, o);
    trials.push({ distanceDeg: o.distanceDeg, mtMs: 200, errDeg: o.errDeg });
    run.advance(1600);
    const r = run.result();
    expect([r.hits, r.shots]).toEqual([3, 4]);
    expect(r.throughput).toBeCloseTo(throughput(trials), 6);
    expect(r.score).toBeCloseTo(throughput(trials) * 0.75, 6);
  });
});

describe('shrink', () => {
  it('shrinkRadius: full at age 0, linear to the end size at the lifetime, floored at the minimum', () => {
    expect(shrinkRadius(1, 0.5, 0, 100)).toBe(1);
    expect(shrinkRadius(1, 0.5, 50, 100)).toBeCloseTo(0.75, 12);
    expect(shrinkRadius(1, 0.5, 100, 100)).toBeCloseTo(0.5, 12);
    expect(shrinkRadius(0.06, 0.2, 100, 100)).toBe(MIN_TARGET_RADIUS);
    expect(shrinkRadius(0.06, 0.2, 10, 100)).toBeCloseTo(0.06 * (1 - 0.8 * 0.1), 12);
  });

  it('targets() reports the current radius of each target from its age', () => {
    // 1000 ms = 500 ticks; ages start at 0, 166 and 333.
    const run = new Run(cfgOf('gridshot', { lifetimeMs: 1000, shrinkTo: 0.5 }));
    const expectR = (ages: number[]) => ages.forEach((a, i) => expect(run.targets()[i].r).toBeCloseTo(shrinkRadius(0.5, 0.5, a, 500), 12));
    expect(run.targets()[0].r).toBe(0.5);
    expectR([0, 166, 333]);
    run.advance(200);
    expectR([100, 266, 433]);
    run.advance(332);
    expectR([166, 332, 499]);
    // Target 2 expires at tick 167 and respawns full size.
    run.advance(334);
    expectR([167, 333, 0]);
  });

  it('a target never shrinks below the minimum radius', () => {
    // Radius 0.1 would shrink to 0.02; it stops at 0.05.
    const run = new Run(cfgOf('precision', { lifetimeMs: 5000, shrinkTo: 0.2 }, { params: { radius: 0.1 } }));
    let floored = 0;
    for (let t = 0; t < 5000; t += 50) {
      run.advance(t);
      for (const tg of run.targets()) {
        expect(tg.r).toBeGreaterThanOrEqual(MIN_TARGET_RADIUS);
        if (tg.r === MIN_TARGET_RADIUS) floored++;
      }
    }
    expect(floored).toBeGreaterThan(0);
  });

  it('shrinking alone uses the default lifetime', () => {
    const run = new Run(cfgOf('flicks', { shrinkTo: 0.5 }));
    run.advance(1498);
    expect(run.result().shots).toBe(0);
    run.advance(1500);
    expect(run.result().shots).toBe(1);
  });

  it('a click within the full size but outside the shrunk size misses', () => {
    const params = { live: 1, radius: 0.5, distance: 10 };
    const play = (mods: Partial<Modifiers>) => {
      const run = new Run(cfgOf('precision', mods, { params }));
      run.advance(4000);
      const a = anglesOf(run.targets()[0]);
      // 0.4 units to the side at distance 10: inside radius 0.5, outside 0.18 (age 2000 of 2500 at 0.2).
      aimTo(run, a.yaw + (Math.atan(0.4 / 10) * 180) / Math.PI, a.pitch, 4000);
      return run.down(4000);
    };
    expect(play({ lifetimeMs: 5000 })).toBe(true);
    expect(play({ lifetimeMs: 5000, shrinkTo: 0.2 })).toBe(false);
  });
});

describe('move', () => {
  it('the offset stays within the range, steps at the speed and reverses at each edge', () => {
    const mods = new TargetMods({ ...NO_MODIFIERS, moveDegPerSec: 60 }, 1, 1);
    mods.spawn(0, MOVE_RANGE_DEG);
    const step = (60 * TICK_MS) / 1000;
    let prev = mods.offset[0];
    expect(prev).toBe(0);
    let top = 0;
    let bottom = 0;
    let reversals = 0;
    let lastDir = 0;
    for (let k = 0; k < 2000; k++) {
      mods.tick(0);
      const o = mods.offset[0];
      expect(Math.abs(o)).toBeLessThanOrEqual(MOVE_RANGE_DEG);
      expect(Math.abs(o - prev)).toBeLessThanOrEqual(step + EPS);
      const dir = Math.sign(o - prev);
      if (lastDir !== 0 && dir !== 0 && dir !== lastDir) reversals++;
      if (dir !== 0) lastDir = dir;
      top = Math.max(top, o);
      bottom = Math.min(bottom, o);
      prev = o;
    }
    expect(top).toBe(MOVE_RANGE_DEG);
    expect(bottom).toBe(-MOVE_RANGE_DEG);
    // A full sweep is 6 deg at 0.12 deg per tick: 50 ticks.
    expect(reversals).toBeGreaterThanOrEqual(38);
  });

  it('the starting direction comes from the modifier stream: both occur across seeds', () => {
    const dirs = new Set<number>();
    for (let seed = 1; seed <= 20; seed++) {
      const mods = new TargetMods({ ...NO_MODIFIERS, moveDegPerSec: 10 }, seed, 1);
      mods.spawn(0, 3);
      mods.tick(0);
      dirs.add(Math.sign(mods.offset[0]));
    }
    expect([...dirs].sort()).toEqual([-1, 1]);
  });

  it('a moving target spawns where the unmodified one does and slides only in yaw within the range', () => {
    const plain = new Run(cfgOf('precision'));
    const run = new Run(cfgOf('precision', { moveDegPerSec: 30 }));
    expect(run.targets()[0]).toEqual(plain.targets()[0]);
    const spawn = run.targets().map(anglesOf);
    let moved = 0;
    for (let t = 2; t <= 1000; t += 2) {
      run.advance(t);
      run.targets().forEach((tg, i) => {
        const a = anglesOf(tg);
        expect(a.pitch).toBeCloseTo(spawn[i].pitch, 9);
        expect(Math.abs(a.yaw - spawn[i].yaw)).toBeLessThanOrEqual(MOVE_RANGE_DEG + 1e-6);
        expect(Math.hypot(tg.x, tg.y - 2.6, tg.z)).toBeCloseTo(14, 9);
        if (Math.abs(a.yaw - spawn[i].yaw) > 2.9) moved++;
      });
    }
    expect(moved).toBeGreaterThan(0);
  });

  it('precision: moving targets never overlap, cutting a range when the spread is crowded', () => {
    // Twelve full 6 deg ranges do not fit the default 18 x 12 deg spread, so some ranges are cut.
    for (const params of [undefined, { live: 12 }]) {
      let worst = Infinity;
      for (let seed = 1; seed <= 10; seed++) {
        const run = new Run(cfgOf('precision', { moveDegPerSec: 60, lifetimeMs: 800 }, { seed, durationMs: 10000, params }));
        const ang = (Math.asin(run.targets()[0].r / 14) * 180) / Math.PI;
        for (let t = 0; t < 10000; t += 10) {
          run.advance(t);
          const a = run.targets().map(anglesOf);
          for (let i = 0; i < a.length; i++) {
            for (let j = 0; j < i; j++) worst = Math.min(worst, Math.hypot(a[i].yaw - a[j].yaw, a[i].pitch - a[j].pitch) - 2 * ang);
          }
        }
      }
      expect(worst).toBeGreaterThanOrEqual(-1e-6);
    }
  });

  it('a click is judged against the moved position', () => {
    const play = (atSpawn: boolean) => {
      const run = new Run(cfgOf('precision', { moveDegPerSec: 60 }, { params: { live: 1 } }));
      const spawn = anglesOf(run.targets()[0]);
      run.advance(40); // 20 ticks: 2.4 deg away
      const now = anglesOf(run.targets()[0]);
      expect(Math.abs(now.yaw - spawn.yaw)).toBeCloseTo(2.4, 6);
      const a = atSpawn ? spawn : now;
      aimTo(run, a.yaw, a.pitch, 40);
      return run.down(40);
    };
    expect(play(true)).toBe(false);
    expect(play(false)).toBe(true);
  });

  it('gridshot: targets slide in x only, never overlap and stay in view', () => {
    for (const params of [undefined, { cols: 4, rows: 2, spacingX: 2, spacingY: 1, radius: 0.3, distance: 16, live: 5 }]) {
      const run = new Run(cfgOf('gridshot', { moveDegPerSec: 60 }, { params }));
      const r = run.targets()[0].r;
      const z = run.targets()[0].z;
      let moved = 0;
      const ys = run.targets().map((t) => t.y);
      const xs = run.targets().map((t) => t.x);
      for (let t = 2; t <= 2000; t += 2) {
        run.advance(t);
        const ts = run.targets();
        ts.forEach((tg, i) => {
          expect(tg.y).toBe(ys[i]);
          expect(tg.z).toBe(z);
          if (tg.x !== xs[i]) moved++;
          expect(Math.abs(anglesOf(tg).yaw)).toBeLessThanOrEqual(VIEW_YAW_DEG);
          for (let j = 0; j < i; j++) expect(Math.hypot(tg.x - ts[j].x, tg.y - ts[j].y)).toBeGreaterThanOrEqual(2 * r - EPS);
        });
      }
      expect(moved).toBeGreaterThan(0);
    }
  });

  it('flicks: the trial distance and error are measured at the target position on the tick of the hit', () => {
    const run = new Run(cfgOf('flicks', { moveDegPerSec: 60 }));
    expect(run.down(10)).toBe(true); // opening centre hit, no trial
    const trials: Trial[] = [];
    const o = { distanceDeg: 0, errDeg: 0 };
    let from = { ...run.aim };
    let spawnT = 10;
    let t = 10;
    for (let i = 0; i < 8; i++) {
      t += 150 + 17 * i;
      run.advance(t);
      const a = anglesOf(run.targets()[0]);
      const off = i % 2 ? 0.05 : -0.05;
      const d = Math.hypot(a.yaw - from.yaw, a.pitch - from.pitch);
      aimTo(run, a.yaw + ((a.yaw - from.yaw) / d) * off, a.pitch + ((a.pitch - from.pitch) / d) * off, t);
      expect(run.down(t)).toBe(true);
      measureTrial(from.yaw, from.pitch, a.yaw, a.pitch, run.aim.yaw, run.aim.pitch, o);
      trials.push({ distanceDeg: o.distanceDeg, mtMs: t - spawnT, errDeg: o.errDeg });
      from = { ...run.aim };
      spawnT = t;
    }
    run.advance(5000);
    const r = run.result();
    expect([r.hits, r.shots]).toEqual([9, 9]);
    expect(r.throughput).toBeCloseTo(throughput(trials), 6);
  });
});

describe('sudden death', () => {
  it.each(CLICK_DRILLS)('%s: a missed click ends the run on its tick; later events are ignored', (drill) => {
    const run = new Run(cfgOf(drill, { suddenDeath: true }));
    aimAtTarget(run, 0, 20);
    expect(run.down(20)).toBe(true);
    expect(run.finished).toBe(false);
    expect(miss(run, 41)).toBe(false);
    expect(run.finished).toBe(true);
    const r = run.result();
    expect(r).toMatchObject({ hits: 1, shots: 2, durationMs: 5000, endedAtMs: 40 });
    if (drill !== 'flicks') expect(r.score).toBe(50);
    aimAtTarget(run, 0, 60);
    expect(run.down(60)).toBe(false);
    run.advance(5000);
    expect(run.result()).toEqual(r);
  });

  it.each([['gridshot', 100], ['precision', 50], ['flicks', 300]] as const)('%s: an expiry ends the run on its tick', (drill, at) => {
    const play = (chunked: boolean) => {
      const run = new Run(cfgOf(drill, { suddenDeath: true, lifetimeMs: 300 }));
      if (chunked) for (let t = 0; t < 5000; t += 0.7) run.advance(t);
      run.advance(5000);
      expect(run.finished).toBe(true);
      return run.result();
    };
    const r = play(false);
    expect(r).toMatchObject({ hits: 0, shots: 1, endedAtMs: at, durationMs: 5000 });
    expect(play(true)).toEqual(r);
  });

  it('without sudden death the run ends at its duration', () => {
    for (const drill of CLICK_DRILLS) {
      const run = new Run(cfgOf(drill, { lifetimeMs: 300 }));
      miss(run, 10);
      run.advance(5000);
      expect(run.result().endedAtMs).toBe(5000);
    }
  });
});
