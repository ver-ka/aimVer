import { describe, expect, it } from 'vitest';
import { anglesTo, normCounts } from './math';
import { LogWriter, replay } from './log';
import { MODIFIER_BOUNDS, PARAM_BOUNDS, resolveModifiers, resolveParams, type DrillParamsOf } from './params';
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
      if (drill !== 'tracking') expect(live.hits, drill).toBeGreaterThanOrEqual(1);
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
};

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
        const tg = ts[i % ts.length];
        ({ yaw, pitch } = anglesTo(tg.x, tg.y, tg.z));
        if (i % 5 === 4) pitch += 20;
      }
      const dx = Math.round(-(yaw - run.aim.yaw) / c.degPerCount);
      const dy = Math.round(-(pitch - run.aim.pitch) / c.degPerCount);
      run.move(t, dx, dy);
      w.move(t, dx, dy);
      if (i % 2 === 1) {
        run.down(t + 1);
        w.down(t + 1);
      }
    }
    run.advance(c.durationMs);
    const live = run.result();
    if (drill === 'tracking') expect(live.onTargetPct).toBeGreaterThan(0);
    else {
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
    if (drill === 'tracking') {
      // Modifiers do not apply to tracking.
      expect(live).toEqual(replay({ ...w.finish(), cfg: { ...c, modifiers: undefined } }));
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
