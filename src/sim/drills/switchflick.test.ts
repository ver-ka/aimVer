import { describe, expect, it } from 'vitest';
import { LogWriter, replay } from '../log';
import { anglesTo } from '../math';
import { DEFAULT_PARAMS } from '../params';
import { Run } from '../run';
import { TICK_MS, type RunConfig, type Target } from '../types';
import { wrapYaw } from './switchtrack';

const DPC = 0.001;
const HOLD = DEFAULT_PARAMS.switchflick.holdMs;
const TICKS = HOLD / TICK_MS;
const cfgOf = (seed: number, over: Partial<RunConfig> = {}): RunConfig => ({ drill: 'switchflick', seed, durationMs: 10000, degPerCount: DPC, ...over });

/** Turns the aim onto `tg`'s centre (plus a pitch offset, degrees) at `t`, in whole counts; logged too if `w` is given. */
function aimAt(run: Run, t: number, tg: Target, w?: LogWriter, pitchOff = 0): void {
  run.advance(t);
  const a = anglesTo(tg.x, tg.y, tg.z);
  const dx = Math.round(-(a.yaw - run.aim.yaw) / DPC);
  const dy = Math.round(-(a.pitch + pitchOff - run.aim.pitch) / DPC);
  run.move(t, dx, dy);
  w?.move(t, dx, dy);
}

describe('switchflick', () => {
  it('a press counts no shot; shots equal kills', () => {
    const run = new Run(cfgOf(2));
    expect(run.down(10)).toBe(false);
    run.up(20);
    expect(run.liveShots()).toBe(0);
    aimAt(run, 30, run.targets()[0]);
    expect(run.down(30)).toBe(false);
    run.advance(30 + HOLD);
    expect(run.liveHits()).toBe(1);
    expect(run.liveShots()).toBe(1);
    expect(run.liveScore()).toBe(1);
  });

  it('held on a target for holdMs kills it; one tick less leaves it alive', () => {
    const run = new Run(cfgOf(4));
    const first = run.targets()[0].id;
    aimAt(run, 0, run.targets()[0]);
    run.down(0);
    run.advance((TICKS - 1) * TICK_MS);
    expect(run.liveHits()).toBe(0);
    expect(run.targets()[0].id).toBe(first);
    expect(run.liveOnTarget()).toBe(true);
    expect(run.liveHealth(0)).toBeCloseTo(1 / TICKS, 12);
    run.advance(TICKS * TICK_MS);
    expect(run.liveHits()).toBe(1);
    expect(run.liveScore()).toBe(1);
    expect(run.targets()[0].id).not.toBe(first);
    expect(run.liveHealth(0)).toBe(1);
  });

  it('leaving the target resets its progress; so does a release, at once', () => {
    const left = new Run(cfgOf(4));
    aimAt(left, 0, left.targets()[0]);
    left.down(0);
    left.advance(80);
    expect(left.liveHealth(0)).toBeCloseTo(1 - 80 / HOLD, 12);
    aimAt(left, 80, left.targets()[0], undefined, 30);
    left.advance(82);
    expect(left.liveHealth(0)).toBe(1);
    expect(left.liveOnTarget()).toBe(false);
    // Back on it: a fresh hold, not the 80 ms from before.
    aimAt(left, 82, left.targets()[0]);
    left.advance(82 + HOLD - TICK_MS);
    expect(left.liveHits()).toBe(0);
    left.advance(82 + HOLD);
    expect(left.liveHits()).toBe(1);

    const released = new Run(cfgOf(4));
    aimAt(released, 0, released.targets()[0]);
    released.down(0);
    released.advance(80);
    released.up(80);
    for (let i = 0; i < released.targets().length; i++) expect(released.liveHealth(i)).toBe(1);
    released.advance(80 + 2 * HOLD);
    expect(released.liveHits()).toBe(0);
    expect(released.liveHealth(0)).toBe(1);
  });

  it('a press and release inside one tick does nothing', () => {
    const run = new Run(cfgOf(4));
    aimAt(run, 0, run.targets()[0]);
    run.down(0);
    run.up(1);
    run.advance(5 * HOLD);
    expect(run.liveHits()).toBe(0);
    expect(run.liveHealth(0)).toBe(1);
    expect(run.result().accuracy).toBe(0);
  });

  it('only the first target in list order progresses; the others are at zero', () => {
    const run = new Run(cfgOf(9));
    aimAt(run, 0, run.targets()[1]);
    run.down(0);
    run.advance(60);
    expect(run.liveHealth(1)).toBeCloseTo(1 - 60 / HOLD, 12);
    expect(run.liveHealth(0)).toBe(1);
    expect(run.liveHealth(2)).toBe(1);
  });

  it('targets never move: over 5000 ticks each is unchanged unless it respawned', () => {
    const run = new Run(cfgOf(12, { durationMs: 12000 }));
    let prev = run.targets().map((t) => ({ ...t }));
    aimAt(run, 0, run.targets()[0]);
    run.down(0);
    let respawns = 0;
    for (let k = 1; k <= 5000; k++) {
      const t = k * TICK_MS;
      run.advance(t);
      const ts = run.targets();
      ts.forEach((tg, i) => {
        if (tg.id === prev[i].id) expect(tg).toEqual(prev[i]);
        else respawns++;
      });
      prev = ts.map((tg) => ({ ...tg }));
      // Back onto target 0 every so often, so there are kills.
      if (k % 25 === 0) aimAt(run, t, ts[0]);
    }
    expect(respawns).toBeGreaterThan(5);
  });

  it('accuracy is held ticks on a target / held ticks, 0 if never held', () => {
    const c = cfgOf(6, { durationMs: 1000 });
    const run = new Run(c);
    aimAt(run, 0, run.targets()[0], undefined, 30);
    run.down(0);
    run.advance(100);
    aimAt(run, 100, run.targets()[0]);
    run.advance(150);
    expect(run.liveAccuracy()).toBeCloseTo(25 / 75, 12);
    run.advance(c.durationMs);
    const r = run.result();
    expect(r).toMatchObject({ drill: 'switchflick', hits: r.score, shots: r.score });
    const idle = new Run(c);
    idle.advance(c.durationMs);
    expect(idle.result()).toMatchObject({ score: 0, hits: 0, shots: 0, accuracy: 0 });
  });

  it('a respawn keeps minSpawnDeg from the aim', () => {
    let kills = 0;
    for (let seed = 1; seed <= 20; seed++) {
      const run = new Run(cfgOf(seed, { durationMs: 20000 }));
      aimAt(run, 0, run.targets()[0]);
      run.down(0);
      for (let k = 0; k < 25; k++) {
        const t0 = k * (HOLD + 2);
        const tg = run.targets()[k % 3];
        const before = tg.id;
        aimAt(run, t0, tg);
        run.advance(t0 + HOLD);
        expect(run.targets()[k % 3].id).not.toBe(before);
        kills++;
        const now = run.targets()[k % 3];
        const a = anglesTo(now.x, now.y, now.z);
        expect(Math.hypot(a.yaw - wrapYaw(run.aim.yaw), a.pitch - run.aim.pitch), `seed ${seed} k ${k}`).toBeGreaterThanOrEqual(9);
      }
    }
    expect(kills).toBe(500);
  });

  it('deterministic replay, with a hold that never releases', () => {
    const c = cfgOf(17, { durationMs: 5000 });
    const run = new Run(c);
    const w = new LogWriter(c);
    let t = 0;
    for (let i = 0; i < 600; i++) {
      t += 5 + (i % 4);
      const ts = run.targets();
      aimAt(run, t, ts[Math.floor(i / 120) % ts.length], w, i % 50 < 5 ? 3 : 0);
      if (i === 0) {
        run.down(t);
        w.down(t);
      }
      if (i === 300) {
        run.up(t + 1);
        w.up(t + 1);
      }
      if (i === 301) {
        run.down(t);
        w.down(t);
      }
    }
    run.advance(c.durationMs);
    const live = run.result();
    expect(live.hits).toBeGreaterThan(0);
    expect(replay(w.finish())).toEqual(live);
  });
});
