import { describe, expect, it } from 'vitest';
import { anglesTo, normCounts } from './math';
import { EV_DOWN, EV_INCOMING, EV_MOVE, EV_STOP, EV_TARGET, EV_UP, LogPool, LogWriter, applyEvent, packIncoming, replay, replayRun, unpackIncoming } from './log';
import { MODIFIER_BOUNDS, PARAM_BOUNDS, resolveModifiers, resolveParams, type DrillParamsOf } from './params';
import { ATTACK_KINDS, type ArcadeConfig, type ArcadeWin, type Incoming, type Level } from './arcade/types';
import { Run } from './run';
import { DRILL_IDS, NO_MODIFIERS, TICK_MS, type DrillId, type Modifiers, type RunConfig } from './types';
import { trackingAim } from './drills/tracking';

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

  it('replays moves logged at run time 0, before any tick, exactly: the free aim before a run starts', () => {
    for (const drill of DRILL_IDS) {
      const c: RunConfig = { drill, seed: 11, durationMs: 4000, degPerCount: 0.01 };
      const run = new Run(c);
      const w = new LogWriter(c);
      const opening = run.targets().map((tg) => ({ ...tg }));
      // Looking round before the start: past the pitch clamp and back (so the order matters), many
      // samples, all at 0. Nothing ticks: the targets stay as they opened.
      const free: [number, number][] = [[-12000, -15000], [300, 9000], [7, -3], [-450, 120], [2500, 0], [0, 0], [-1, 1]];
      for (let i = 0; i < 200; i++) free.push([(i % 7) - 3, (i % 5) - 2]);
      for (const [dx, dy] of free) {
        run.move(0, dx, dy);
        w.move(0, dx, dy);
      }
      expect(run.targets().map((tg) => ({ ...tg })), drill).toEqual(opening);
      // The start: a click at 0 on the first listed target, then a run.
      const tg = run.targets()[0];
      const a = anglesTo(tg.x, tg.y, tg.z);
      const dx = Math.round(-(a.yaw - run.aim.yaw) / 0.01);
      const dy = Math.round(-(a.pitch - run.aim.pitch) / 0.01);
      run.move(0, dx, dy);
      w.move(0, dx, dy);
      run.down(0);
      w.down(0);
      for (let t = 7; t < 3000; t += 13) {
        run.move(t, (t % 9) - 4, (t % 7) - 3);
        w.move(t, (t % 9) - 4, (t % 7) - 3);
        if (t % 5 === 0) {
          run.down(t);
          w.down(t);
        }
      }
      run.advance(c.durationMs);
      const live = run.result();
      // Switchtrack: the hold drifts off its target long before killMs of damage.
      if (drill !== 'tracking' && drill !== 'switchtrack') expect(live.hits, drill).toBeGreaterThanOrEqual(1);
      expect(replay(w.finish()), drill).toEqual(live);
    }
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

  it('copies params so later mutation cannot change a replay', () => {
    const params = { cols: 4, rows: 3, live: 4 };
    const c: RunConfig = { ...cfg, durationMs: 3000, params };
    const w = new LogWriter(c);
    const run = new Run(c);
    let t = 0;
    for (let i = 0; i < 40; i++) {
      const tg = run.targets()[i % 4];
      const a = anglesTo(tg.x, tg.y, tg.z);
      const dx = Math.round(-(a.yaw - run.aim.yaw) / 0.01);
      const dy = Math.round(-(a.pitch - run.aim.pitch) / 0.01);
      run.move((t += 20), dx, dy);
      w.move(t, dx, dy);
      run.down((t += 20));
      w.down(t);
    }
    run.advance(c.durationMs);
    const log = w.finish();
    params.cols = 2;
    params.rows = 2;
    params.live = 1;
    expect(log.cfg.params).not.toBe(params);
    expect(log.cfg.params).toEqual({ cols: 4, rows: 3, live: 4 });
    expect(replay(log)).toEqual(run.result());
    expect(run.result().hits).toBe(40);
  });

  it('copies modifiers so later mutation cannot change a replay', () => {
    const modifiers: Partial<Modifiers> = { lifetimeMs: 400, moveDegPerSec: 20 };
    const c: RunConfig = { ...cfg, durationMs: 3000, modifiers };
    const w = new LogWriter(c);
    const run = new Run(c);
    let t = 0;
    for (let i = 0; i < 40; i++) {
      run.advance((t += 20));
      const tg = run.targets()[i % 3];
      const a = anglesTo(tg.x, tg.y, tg.z);
      const dx = Math.round(-(a.yaw - run.aim.yaw) / 0.01);
      const dy = Math.round(-(a.pitch - run.aim.pitch) / 0.01);
      run.move(t, dx, dy);
      w.move(t, dx, dy);
      run.down(t);
      w.down(t);
    }
    run.advance(c.durationMs);
    const log = w.finish();
    modifiers.lifetimeMs = 5000;
    modifiers.moveDegPerSec = null;
    modifiers.suddenDeath = true;
    expect(log.cfg.modifiers).not.toBe(modifiers);
    expect(log.cfg.modifiers).toEqual({ lifetimeMs: 400, moveDegPerSec: 20 });
    const live = run.result();
    expect(live.hits).toBeGreaterThan(20);
    expect(live.shots).toBeGreaterThan(live.hits);
    expect(replay(log)).toEqual(live);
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

const NON_DEFAULT: { [D in DrillId]: Partial<DrillParamsOf[D]> } = {
  gridshot: { cols: 5, rows: 4, spacingX: 1.8, spacingY: 1.1, radius: 0.35, distance: 16, live: 4 },
  flicks: { radius: 0.25, distance: 15, minDeg: 12, maxDeg: 38, maxPitchDeg: 6 },
  precision: { live: 4, radius: 0.2, distance: 12, spreadYawDeg: 15, spreadPitchDeg: 4, minSepDeg: 3 },
  tracking: { radius: 0.4, distance: 15, speedDegPerSec: 45, rangeYawDeg: 15, rangePitchDeg: 6, minHoldMs: 200, maxHoldMs: 900 },
  clusters: { total: 240, radius1: 0.2, radius2: 0.3, radius3: 0.08, distance: 12, spreadYawDeg: 20, spreadPitchDeg: 9 },
  switchtrack: { count: 4, radius: 0.6, distance: 12, minSpeedDegPerSec: 6, maxSpeedDegPerSec: 18, rangeYawDeg: 26, minSpawnDeg: 8, killMs: 300, lanes: 2, laneGapDeg: 9 },
  switchflick: { count: 5, radius: 0.5, distance: 13, spreadYawDeg: 28, spreadPitchDeg: 9, minSpawnDeg: 12, holdMs: 300 },
};

describe('LogWriter copies the arcade config', () => {
  it('mutating the caller object after construction leaves the log config unchanged', () => {
    const arcade: ArcadeConfig = { v: 1, win: 'score', slot: 1, roster: 4 };
    const w = new LogWriter({ drill: 'gridshot', seed: 3, durationMs: 1000, degPerCount: 0.01, arcade });
    arcade.slot = 7;
    arcade.win = 'knockout';
    expect(w.finish().cfg.arcade).toEqual({ v: 1, win: 'score', slot: 1, roster: 4 });
  });
});

describe('replay for every drill', () => {
  const cases = DRILL_IDS.flatMap((drill) => [[drill, 'default'], [drill, 'custom']] as const);
  it.each(cases)('%s with %s params deep-equals the live result', (drill, kind) => {
    const params = kind === 'custom' ? NON_DEFAULT[drill] : undefined;
    // Guard: the custom set must survive resolution unchanged, or it would silently test defaults.
    if (params) expect(resolveParams(drill, params)).toEqual(params);
    const c: RunConfig = { drill, seed: 21, durationMs: 5000, degPerCount: 0.01, params };
    const run = new Run(c);
    const w = new LogWriter(c);
    let t = 0;
    for (let i = 0; i < 300; i++) {
      t += 7 + (i % 5);
      let yaw: number;
      let pitch: number;
      if (drill === 'tracking') {
        ({ yaw, pitch } = trackingAim(c.seed, t + TICK_MS, params));
        if (i % 7 === 0) yaw += 3;
      } else {
        const ts = run.targets();
        // The switching drills hold on one target until it dies, so they kill; the others switch every step.
        const tg = ts[drill === 'switchtrack' || drill === 'switchflick' ? 0 : i % ts.length];
        ({ yaw, pitch } = anglesTo(tg.x, tg.y, tg.z));
        // Switch flicking needs a whole hold on one target, so it looks away less often.
        if (drill === 'switchflick' ? i % 50 === 49 : i % 5 === 4) pitch += 20;
      }
      const dx = Math.round(-(yaw - run.aim.yaw) / c.degPerCount);
      const dy = Math.round(-(pitch - run.aim.pitch) / c.degPerCount);
      run.move(t, dx, dy);
      w.move(t, dx, dy);
      if (i % 2 === 1) {
        run.down(t + 1);
        w.down(t + 1);
      }
      if ((drill === 'switchtrack' || drill === 'switchflick') && i % 40 === 39) {
        run.up(t + 2);
        w.up(t + 2);
      }
    }
    run.advance(c.durationMs);
    const live = run.result();
    if (drill === 'tracking') expect(live.onTargetPct).toBeGreaterThan(0);
    else if (drill === 'switchtrack' || drill === 'switchflick') {
      expect(live.hits).toBeGreaterThan(2);
      expect(live.shots).toBe(live.hits);
      // Every fifth step looks 20 deg above the line.
      expect(live.accuracy).toBeGreaterThan(0.2);
      expect(live.accuracy).toBeLessThan(1);
    } else {
      expect(live.hits).toBeGreaterThan(20);
      expect(live.shots).toBeGreaterThan(live.hits);
    }
    expect(replay(w.finish())).toEqual(live);
  });
});

const MOD_SETS: [string, Partial<Modifiers>][] = [
  ['lifetime min', { lifetimeMs: MODIFIER_BOUNDS.lifetimeMs.min }],
  ['lifetime max', { lifetimeMs: MODIFIER_BOUNDS.lifetimeMs.max }],
  ['shrink min', { shrinkTo: MODIFIER_BOUNDS.shrinkTo.min }],
  ['shrink max', { shrinkTo: MODIFIER_BOUNDS.shrinkTo.max, lifetimeMs: 300 }],
  ['move min', { moveDegPerSec: MODIFIER_BOUNDS.moveDegPerSec.min }],
  ['move max', { moveDegPerSec: MODIFIER_BOUNDS.moveDegPerSec.max }],
  ['sudden death', { suddenDeath: true }],
  ['all, default', { lifetimeMs: 1500, shrinkTo: 0.5, moveDegPerSec: 20, suddenDeath: true }],
  ['all, extreme', { lifetimeMs: 300, shrinkTo: 0.2, moveDegPerSec: 30, suddenDeath: true }],
  ['all off', { ...NO_MODIFIERS }],
];

const paramSide = (drill: DrillId, side: 'min' | 'max'): Record<string, number> => {
  const bounds = PARAM_BOUNDS[drill] as Record<string, { min: number; max: number }>;
  return Object.fromEntries(Object.keys(bounds).map((k) => [k, bounds[k][side]]));
};

// Clusters takes no modifiers at all (see its own tests).
describe('replay with modifiers', () => {
  const cases = DRILL_IDS.filter((d) => d !== 'clusters').flatMap((drill) =>
    MOD_SETS.flatMap(([name, mods]) => (['default', 'min', 'max'] as const).map((params) => [drill, name, params, mods] as const)),
  );
  it.each(cases)('%s, %s, %s params: replay deep-equals the live result', (drill, _name, side, modifiers) => {
    const params = side === 'default' ? undefined : paramSide(drill, side);
    // 8 s: the scripted input ends near 2.3 s, so even a 5 s lifetime expires in the idle tail.
    const c: RunConfig = { drill, seed: 17, durationMs: 8000, degPerCount: 0.01, params, modifiers };
    const run = new Run(c);
    const w = new LogWriter(c);
    let t = 0;
    let clicks = 0;
    for (let i = 0; i < 250; i++) {
      t += 7 + (i % 5);
      let yaw: number;
      let pitch: number;
      if (drill === 'tracking') {
        ({ yaw, pitch } = trackingAim(c.seed, t + TICK_MS, params));
      } else {
        // Aim where the target was when last seen: a moving target may have slid off since.
        const ts = run.targets();
        const tg = ts[i % ts.length];
        ({ yaw, pitch } = anglesTo(tg.x, tg.y, tg.z));
        if (i % 9 === 8) pitch += 20;
        // Straight up, far from every target: a certain miss.
        if (i === 17) pitch = 89;
      }
      const dx = Math.round(-(yaw - run.aim.yaw) / c.degPerCount);
      const dy = Math.round(-(pitch - run.aim.pitch) / c.degPerCount);
      run.move(t, dx, dy);
      w.move(t, dx, dy);
      if (i % 2 === 1) {
        run.down(t + 1);
        w.down(t + 1);
        clicks++;
      }
    }
    run.advance(c.durationMs);
    const live = run.result();
    const mods = resolveModifiers(drill, modifiers);
    if (drill === 'tracking' || drill === 'switchtrack' || drill === 'switchflick') {
      // Modifiers do not apply to tracking or the switch drills.
      expect(live).toEqual(replay({ ...w.finish(), cfg: { ...c, modifiers: undefined } }));
      if (drill === 'switchflick') expect(live.shots).toBe(live.hits);
    } else {
      expect(live.shots).toBeGreaterThan(0);
      if (mods.suddenDeath) {
        // The certain miss at step 17 (or an earlier miss or expiry) ended the run.
        expect(live.endedAtMs).toBeLessThan(c.durationMs);
        expect(live.endedAtMs).toBeLessThanOrEqual(200);
      } else {
        expect(live.endedAtMs).toBe(c.durationMs);
        // Every expiry is a shot without a click; with no lifetime every shot is a click.
        if (mods.lifetimeMs !== null) {
          expect(live.shots).toBeGreaterThan(clicks);
          expect(live.shots).toBeGreaterThan(live.hits);
        } else expect(live.shots).toBe(clicks);
      }
    }
    expect(replay(w.finish())).toEqual(live);
  });
});

/** Plays a short scripted run into `w` and returns the live result. */
function playInto(w: LogWriter, seed: number, moves = 40): ReturnType<Run['result']> {
  const c: RunConfig = { ...cfg, seed };
  const run = new Run(c);
  let t = 0;
  for (let i = 0; i < moves; i++) {
    t += 7;
    const dx = ((i * 37 + seed) % 200) - 100;
    const dy = ((i * 11 + seed) % 60) - 30;
    run.move(t, dx, dy);
    w.move(t, dx, dy);
    t += 3;
    run.down(t);
    w.down(t);
  }
  run.advance(c.durationMs);
  return run.result();
}

/** A pool that has been given one set of `size` events. */
function seededPool(size: number): LogPool {
  const pool = new LogPool();
  new LogWriter(cfg, size, pool).release();
  return pool;
}

describe('LogPool', () => {
  it('a pooled writer borrows the kept set and gives it back on finish', () => {
    const pool = seededPool(2000);
    const probe = pool.take(2000);
    expect(probe).not.toBeNull();
    pool.give(probe!);
    const w = new LogWriter({ ...cfg, seed: 1 }, 1500, pool);
    expect(pool.lent).toBe(true);
    expect(w.capacity).toBe(2000);
    w.move(1, 2, 3);
    const log = w.finish();
    expect(pool.lent).toBe(false);
    expect(log.n).toBe(1);
    expect(pool.take(2000)).toBe(probe);
  });

  it('a finished log keeps its values after the pool arrays are reused', () => {
    const pool = seededPool(1024);
    const a = new LogWriter({ ...cfg, seed: 5 }, 1024, pool);
    const liveA = playInto(a, 5);
    const logA = a.finish();
    const before = { t: Array.from(logA.t), dx: Array.from(logA.dx), dy: Array.from(logA.dy), kind: Array.from(logA.kind) };
    const b = new LogWriter({ ...cfg, seed: 9 }, 1024, pool);
    playInto(b, 9, 60);
    b.finish();
    expect(Array.from(logA.t)).toEqual(before.t);
    expect(Array.from(logA.dx)).toEqual(before.dx);
    expect(Array.from(logA.dy)).toEqual(before.dy);
    expect(Array.from(logA.kind)).toEqual(before.kind);
    expect(replay(logA)).toEqual(liveA);
  });

  it('a second live writer gets fresh arrays', () => {
    const pool = seededPool(1024);
    const a = new LogWriter(cfg, 1024, pool);
    const b = new LogWriter(cfg, 1024, pool);
    a.move(1, 1, 1);
    b.move(2, 9, 9);
    const la = a.finish();
    const lb = b.finish();
    expect([la.n, la.t[0], la.dx[0]]).toEqual([1, 1, 1]);
    expect([lb.n, lb.t[0], lb.dx[0]]).toEqual([1, 2, 9]);
  });

  it('a writer with its own arrays finishing while the set is lent leaves it lent', () => {
    const pool = seededPool(1024);
    const a = new LogWriter(cfg, 1024, pool);
    const b = new LogWriter(cfg, 1024, pool);
    b.finish();
    expect(pool.lent).toBe(true);
    expect(pool.take(1)).toBeNull();
    a.finish();
    expect(pool.lent).toBe(false);
    expect(pool.take(1)).not.toBeNull();
  });

  it('release gives the arrays back and later writes are ignored', () => {
    const pool = seededPool(1024);
    const w = new LogWriter(cfg, 1024, pool);
    w.move(1, 1, 1);
    w.release();
    expect(pool.lent).toBe(false);
    const next = new LogWriter(cfg, 1024, pool);
    next.move(2, 5, 5);
    w.move(3, 7, 7);
    w.down(4);
    w.release();
    expect(pool.lent).toBe(true);
    const log = next.finish();
    expect([log.n, log.t[0], log.dx[0]]).toEqual([1, 2, 5]);
  });

  it('finish after release throws, and does not read arrays another writer now holds', () => {
    const pool = seededPool(1024);
    const w = new LogWriter(cfg, 1024, pool);
    w.move(1, 1, 1);
    w.release();
    const next = new LogWriter(cfg, 1024, pool);
    next.move(2, 5, 5);
    expect(() => w.finish()).toThrow(/after release/);
    const log = next.finish();
    expect([log.n, log.t[0], log.dx[0]]).toEqual([1, 2, 5]);
  });

  it('release after finish still returns the same log from finish', () => {
    const w = new LogWriter(cfg, 1024, seededPool(1024));
    w.move(1, 1, 1);
    const log = w.finish();
    w.release();
    expect(w.finish()).toBe(log);
  });

  it('the pool keeps the largest set it is given', () => {
    const pool = new LogPool();
    const big = { t: new Float64Array(100), dx: new Int32Array(100), dy: new Int32Array(100), kind: new Uint8Array(100) };
    const small = { t: new Float64Array(10), dx: new Int32Array(10), dy: new Int32Array(10), kind: new Uint8Array(10) };
    pool.give(big);
    pool.give(small);
    expect(pool.take(100)).toBe(big);
    pool.give(big);
    expect(pool.take(101)).toBeNull();
  });

  it('a pooled writer that grows gives back its grown set and replays exactly', () => {
    const pool = seededPool(16);
    const w = new LogWriter(cfg, 16, pool);
    const live = playInto(w, 3, 100);
    expect(w.capacity).toBeGreaterThan(16);
    const grown = w.capacity;
    const log = w.finish();
    expect(replay(log)).toEqual(live);
    const set = pool.take(grown);
    expect(set).not.toBeNull();
    expect(set!.t.length).toBe(grown);
  });
});

describe('arcade events', () => {
  it('event kinds are numbered as the wire carries them', () => {
    expect([EV_MOVE, EV_DOWN, EV_TARGET, EV_INCOMING, EV_STOP]).toEqual([0, 1, 2, 3, 4]);
  });

  it('pack and unpack round-trip every kind, level 1–4, from 0–7, seq 1 and 1023, sentMs 0 and 125000', () => {
    let count = 0;
    for (const kind of ATTACK_KINDS)
      for (const level of [1, 2, 3, 4] as const)
        for (let from = 0; from < 8; from++)
          for (const seq of [1, 1023])
            for (const sentMs of [0, 125000]) {
              const a: Incoming = { from, seq, kind, level, sentMs };
              const [dx, dy] = packIncoming(a);
              expect(dx).toBe(from | (ATTACK_KINDS.indexOf(kind) << 3) | (level << 6));
              expect(dy).toBe(sentMs * 1024 + seq);
              // Both fit the log's Int32Array.
              expect(Array.from(Int32Array.from([dx, dy]))).toEqual([dx, dy]);
              expect(unpackIncoming(dx, dy)).toStrictEqual(a);
              count++;
            }
    expect(count).toBe(7 * 4 * 8 * 2 * 2);
  });

  it('packs the largest incoming inside int32', () => {
    const [dx, dy] = packIncoming({ from: 7, seq: 1023, kind: 'fog', level: 4, sentMs: 2_000_000 });
    expect([dx, dy]).toEqual([7 | (6 << 3) | (4 << 6), 2_048_001_023]);
    expect(dy).toBeLessThanOrEqual(2147483647);
    expect(unpackIncoming(dx, dy)).toStrictEqual({ from: 7, seq: 1023, kind: 'fog', level: 4, sentMs: 2_000_000 });
  });

  it('unpackIncoming rejects kind 7, level 0 and 5, and seq 0', () => {
    const dy = 5000 * 1024 + 3;
    expect(unpackIncoming(2 | (0 << 3) | (1 << 6), dy)).not.toBeNull();
    expect(unpackIncoming(2 | (7 << 3) | (1 << 6), dy)).toBeNull();
    expect(unpackIncoming(2 | (0 << 3) | (0 << 6), dy)).toBeNull();
    expect(unpackIncoming(2 | (0 << 3) | (5 << 6), dy)).toBeNull();
    expect(unpackIncoming(2 | (0 << 3) | (1 << 6), 5000 * 1024)).toBeNull();
  });

  it('unpackIncoming rejects a negative dx or dy and a sentMs past 2_000_000', () => {
    expect(unpackIncoming(-1, 1)).toBeNull();
    expect(unpackIncoming(1 << 6, -1)).toBeNull();
    expect(unpackIncoming(1 << 6, 2_000_000 * 1024 + 1)).not.toBeNull();
    expect(unpackIncoming(1 << 6, 2_000_001 * 1024 + 1)).toBeNull();
    expect(unpackIncoming(1 << 6, 2147483647)).toBeNull();
  });

  it('packIncoming throws for an incoming the log cannot carry exactly', () => {
    const ok: Incoming = { from: 1, seq: 1, kind: 'tiny', level: 1, sentMs: 0 };
    expect(() => packIncoming(ok)).not.toThrow();
    const bad: Partial<Incoming>[] = [
      { seq: 0 },
      { seq: 1024 },
      { seq: 1.5 },
      { sentMs: -1 },
      { sentMs: 2_000_001 },
      { sentMs: 0.5 },
      { level: 0 as Level },
      { level: 5 as Level },
      { from: -1 },
      { from: 8 },
      { kind: 'nope' as Incoming['kind'] },
    ];
    for (const b of bad) expect(() => packIncoming({ ...ok, ...b }), JSON.stringify(b)).toThrow(RangeError);
  });

  it('LogWriter logs target, incoming and stop as kinds 2, 3 and 4', () => {
    const a: Incoming = { from: 2, seq: 9, kind: 'drift', level: 3, sentMs: 4321 };
    const w = new LogWriter(arcadeCfg('knockout'));
    w.target(1, 2);
    w.incoming(2, a);
    w.stop(3);
    const log = w.finish();
    expect(Array.from(log.kind)).toEqual([2, 3, 4]);
    expect(Array.from(log.dx)).toEqual([2, packIncoming(a)[0], 0]);
    expect(Array.from(log.dy)).toEqual([0, packIncoming(a)[1], 0]);
    expect(Array.from(log.t)).toEqual([1, 2, 3]);
  });

  it('applyEvent drives target, incoming and stop the same as calling Run directly', () => {
    for (const win of ['score', 'knockout'] as const) {
      const c = arcadeCfg(win);
      const { run, log } = arcadeScript(c);
      const replayed = new Run(c);
      for (let i = 0; i < log.n; i++) applyEvent(replayed, log, i);
      replayed.advance(c.durationMs);
      expect(snapshot(replayed), win).toStrictEqual(snapshot(run));
      // The script did something: attacks went out and came in, the target changed, a knockout stopped.
      const a = run.arcade!;
      expect(a.counts.sends + a.counts.blocks, win).toBeGreaterThan(0);
      expect(a.counts.lands + a.counts.blocks + a.counts.shrugs, win).toBeGreaterThan(0);
      expect(a.target, win).toBe(2);
      expect(a.stopped, win).toBe(win === 'knockout');
      expect(log.kind.includes(EV_INCOMING) && log.kind.includes(EV_TARGET), win).toBe(true);
    }
  });

  it('replayRun is the run after every event and the end; replay is its result', () => {
    for (const win of ['score', 'knockout'] as const) {
      const c = arcadeCfg(win);
      const { run, log } = arcadeScript(c);
      const back = replayRun(log);
      expect(back.finished).toBe(true);
      expect(snapshot(back)).toStrictEqual(snapshot(run));
      expect(replay(log)).toStrictEqual(run.result());
      if (win === 'knockout') expect(replay(log).standing).toBeTypeOf('number');
      else expect('standing' in replay(log)).toBe(false);
    }
  });

  it('applyEvent throws for a kind it does not know', () => {
    const w = new LogWriter(cfg);
    w.down(1);
    const log = w.finish();
    log.kind[0] = 6;
    expect(() => applyEvent(new Run(cfg), log, 0)).toThrow();
    log.kind[0] = 255;
    expect(() => replay(log)).toThrow();
  });

  it('a plain run ignores target, incoming and stop events', () => {
    const w = new LogWriter(cfg);
    w.move(1, 10, 10);
    w.down(2);
    const plain = replay(w.finish());
    const log = w.finish();
    const withArcade: typeof log = {
      ...log,
      n: 5,
      t: Float64Array.from([1, 2, 3, 4, 5]),
      dx: Int32Array.from([10, 0, 1, packIncoming({ from: 1, seq: 1, kind: 'tiny', level: 1, sentMs: 0 })[0], 0]),
      dy: Int32Array.from([10, 0, 0, packIncoming({ from: 1, seq: 1, kind: 'tiny', level: 1, sentMs: 0 })[1], 0]),
      kind: Uint8Array.from([0, 1, 2, 3, 4]),
    };
    expect(replay(withArcade)).toEqual(plain);
  });
});

/** A 20 s gridshot arcade run for slot 0 of 3. */
function arcadeCfg(win: ArcadeWin): RunConfig {
  return { drill: 'gridshot', seed: 5, durationMs: 20000, degPerCount: 0.01, arcade: { v: 1, win, slot: 0, roster: 3 } };
}

/**
 * A live arcade run, every call made on the Run directly and logged: the first listed target shot
 * every 152 ms (every fifth 3 deg high), an attack in every 1704 ms from slots 1 and 2 in turn, the
 * target changed to slot 2 at 7 s and, in a knockout, a stop at 15 s.
 */
function arcadeScript(c: RunConfig): { run: Run; log: ReturnType<LogWriter['finish']> } {
  const run = new Run(c);
  const w = new LogWriter(c);
  const seqs = [0, 0, 0];
  let shots = 0;
  for (let t = 8; t < c.durationMs; t += 8) {
    run.advance(t);
    if (run.finished) break;
    if (c.arcade!.win === 'knockout' && t === 15000) {
      run.stop(t);
      w.stop(t);
      break;
    }
    if (t % 1704 === 0) {
      const from = 1 + (seqs[1] + seqs[2]) % 2;
      const i = seqs[1] + seqs[2];
      const a: Incoming = { from, seq: ++seqs[from], kind: ATTACK_KINDS[i % ATTACK_KINDS.length], level: ((i % 4) + 1) as Level, sentMs: t - 400 };
      run.incoming(t, a);
      w.incoming(t, a);
    }
    if (t === 7000) {
      run.target(t, 2);
      w.target(t, 2);
    }
    if (t % 152 !== 0) continue;
    const tg = run.targets()[0];
    if (!tg) continue;
    const g = anglesTo(tg.x, tg.y, tg.z);
    const sign = run.arcade!.mirrored() ? -1 : 1;
    const dx = sign * Math.round(-(g.yaw - run.aim.yaw) / c.degPerCount);
    const dy = Math.round(-(g.pitch + (++shots % 5 === 0 ? 3 : 0) - run.aim.pitch) / c.degPerCount);
    run.move(t, dx, dy);
    w.move(t, dx, dy);
    run.down(t);
    w.down(t);
  }
  run.advance(c.durationMs);
  return { run, log: w.finish() };
}

const snapshot = (run: Run): Record<string, unknown> => {
  const a = run.arcade!;
  return { result: run.result(), sends: a.sends.map((s) => ({ ...s })), counts: { ...a.counts }, health: a.health, combo: a.combo, target: a.target, stopped: a.stopped };
};

describe('EV_UP', () => {
  it('is kind 5, written by LogWriter.up with dx = dy = 0', () => {
    expect(EV_UP).toBe(5);
    const w = new LogWriter<RunConfig>({ ...cfg, drill: 'switchtrack' });
    w.down(10);
    w.up(20.5);
    const log = w.finish();
    expect(Array.from(log.kind)).toEqual([EV_DOWN, EV_UP]);
    expect(log.t[1]).toBe(20.5);
    expect([log.dx[1], log.dy[1]]).toEqual([0, 0]);
  });

  it('applyEvent applies EV_UP', () => {
    const ups: number[] = [];
    let ticks = 0;
    const run = new Run({ ...cfg, drill: 'switchtrack' }, () => ({
      targets: () => [],
      onDown: () => false,
      onUp: (t: number) => { ups.push(t); },
      onTick: () => { ticks++; },
      over: () => false,
      liveScore: () => 0, liveHits: () => 0, liveShots: () => 0,
      result: (durationMs: number) => ({ drill: 'switchtrack' as const, durationMs, score: 0, hits: 0, shots: 0, accuracy: 0 }),
    }));
    const w = new LogWriter<RunConfig>({ ...cfg, drill: 'switchtrack' });
    w.up(40);
    applyEvent(run, w.finish(), 0);
    expect(ups).toEqual([40]);
    expect(ticks).toBe(20);
  });

  it('a gridshot log with releases replays to the same result', () => {
    const c: RunConfig = { ...cfg, durationMs: 4000, modifiers: { lifetimeMs: 500 } };
    const plain = new LogWriter(c);
    const ups = new LogWriter(c);
    const run = new Run(c);
    for (let i = 0; i < 80; i++) {
      const t = 10 + i * 45;
      const tg = run.targets()[i % 3];
      run.advance(t);
      const a = anglesTo(tg.x, tg.y, tg.z);
      const dx = Math.round(-(a.yaw - run.aim.yaw) / c.degPerCount);
      const dy = Math.round(-(a.pitch - run.aim.pitch) / c.degPerCount) + (i % 4 === 0 ? 900 : 0);
      run.move(t, dx, dy);
      run.down(t);
      for (const lw of [plain, ups]) {
        lw.move(t, dx, dy);
        lw.down(t);
      }
      ups.up(t);
      ups.up(t + 7);
    }
    run.advance(c.durationMs);
    const live = run.result();
    expect(live.hits).toBeGreaterThan(20);
    expect(live.shots).toBeGreaterThan(live.hits);
    expect(replay(ups.finish())).toEqual(replay(plain.finish()));
    expect(replay(ups.finish())).toEqual(live);
  });
});
