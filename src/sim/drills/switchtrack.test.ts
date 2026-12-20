import { describe, expect, it } from 'vitest';
import { LogWriter, replay } from '../log';
import { aimDir, anglesTo } from '../math';
import { Run } from '../run';
import type { RunConfig, Target } from '../types';
import { wrapYaw } from './switchtrack';

const DPC = 0.001;
const cfgOf = (seed: number, over: Partial<RunConfig> = {}): RunConfig => ({ drill: 'switchtrack', seed, durationMs: 3000, degPerCount: DPC, ...over });

/** Turns the aim onto `tg`'s centre (plus offsets, degrees) at `t`, in whole counts; logged too if `w` is given. */
function aimAt(run: Run, t: number, tg: Target, w?: LogWriter, yawOff = 0, pitchOff = 0): void {
  // The target where it is at `t` (the list's objects move in place).
  run.advance(t);
  const a = anglesTo(tg.x, tg.y, tg.z);
  const dx = Math.round(-(a.yaw + yawOff - run.aim.yaw) / DPC);
  const dy = Math.round(-(a.pitch + pitchOff - run.aim.pitch) / DPC);
  run.move(t, dx, dy);
  w?.move(t, dx, dy);
}

describe('switchtrack', () => {
  it('damages only while held and on target', () => {
    const idle = new Run(cfgOf(5));
    for (let t = 0; t <= 1000; t += 2) aimAt(idle, t, idle.targets()[0]);
    expect(idle.liveHits()).toBe(0);
    expect(idle.liveHealth(0)).toBe(1);
    expect(idle.liveOnTarget()).toBe(false);

    const run = new Run(cfgOf(5));
    const first = run.targets()[0].id;
    aimAt(run, 0, run.targets()[0]);
    run.down(0);
    for (let t = 2; t <= 500; t += 2) {
      run.advance(t);
      expect(run.liveOnTarget()).toBe(true);
      // TICK_MS of damage a tick: 500 ms is tick 250.
      if (t < 500) {
        expect(run.liveHits(), String(t)).toBe(0);
        expect(run.liveHealth(0)).toBeCloseTo(1 - t / 500, 12);
      }
      aimAt(run, t, run.targets()[0]);
    }
    expect(run.liveHits()).toBe(1);
    expect(run.liveScore()).toBe(1);
    expect(run.targets()[0].id).not.toBe(first);
    expect(run.liveHealth(0)).toBe(1);
  });

  it('a release stops damage', () => {
    const run = new Run(cfgOf(8));
    const w = new LogWriter(cfgOf(8));
    aimAt(run, 0, run.targets()[0], w);
    run.down(0);
    w.down(0);
    for (let t = 2; t <= 1000; t += 2) {
      if (t === 200) {
        run.up(200);
        w.up(200);
      }
      aimAt(run, t, run.targets()[0], w);
    }
    expect(run.liveHealth(0)).toBe(0.6);
    expect(run.liveHits()).toBe(0);
    expect(run.liveOnTarget()).toBe(false);
    // A second hold picks up where the damage stopped.
    run.down(1000);
    w.down(1000);
    for (let t = 1002; t <= 1300; t += 2) aimAt(run, t, run.targets()[0], w);
    expect(run.liveHits()).toBe(1);
    run.advance(3000);
    expect(replay(w.finish())).toEqual(run.result());
  });

  it('a kill respawns ≥ minSpawnDeg from the aim', () => {
    let kills = 0;
    for (let seed = 1; seed <= 30; seed++) {
      // Every third seed aims a full turn round: the same direction, so the same rule.
      const turn = seed % 3 === 0 ? 360 : 0;
      const run = new Run(cfgOf(seed, { durationMs: 8000 }));
      aimAt(run, 0, run.targets()[0], undefined, turn);
      run.down(0);
      let hits = 0;
      let id = Math.max(...run.targets().map((x) => x.id));
      for (let t = 2; t <= 8000; t += 2) {
        run.advance(t);
        const ts = run.targets();
        if (run.liveHits() !== hits) {
          hits = run.liveHits();
          kills++;
          const i = ts.findIndex((x) => x.id > id);
          expect(i).toBeGreaterThanOrEqual(0);
          id = ts[i].id;
          // The 2D angle between the aim and the new target's centre.
          const a = anglesTo(ts[i].x, ts[i].y, ts[i].z);
          const d = { x: 0, y: 0, z: 0 };
          const e = { x: 0, y: 0, z: 0 };
          aimDir(a, d);
          aimDir(run.aim, e);
          const ang = (Math.acos(Math.min(1, d.x * e.x + d.y * e.y + d.z * e.z)) * 180) / Math.PI;
          expect(ang, `seed ${seed} t ${t}`).toBeGreaterThanOrEqual(10 - 1e-9);
          expect(run.liveHealth(i)).toBe(1);
        }
        aimAt(run, t, ts[0], undefined, turn);
      }
    }
    expect(kills).toBeGreaterThan(30 * 10);
  });

  it('a kill replaces the target in another lane; each lane keeps its height; one lane is as before', () => {
    const pitchOf = (t: Target): number => anglesTo(t.x, t.y, t.z).pitch;
    const lanes = [-6, 0, 6];
    const run = new Run(cfgOf(9, { durationMs: 20000 }));
    const heightOk = (): boolean => run.targets().every((t) => lanes.some((l) => Math.abs(pitchOf(t) - l) < 1e-6));
    expect(heightOk()).toBe(true);
    expect(run.targets().map((t) => Math.round(pitchOf(t))).sort((a, b) => a - b)).toEqual([-6, 0, 6]);
    aimAt(run, 0, run.targets()[0]);
    run.down(0);
    let kills = 0;
    for (let t = 2; t <= 20000; t += 2) {
      const before = run.targets().map((x) => x.id);
      const pitches = run.targets().map(pitchOf);
      run.advance(t);
      const ts = run.targets();
      const i = ts.findIndex((x, k) => x.id !== before[k]);
      if (i >= 0) {
        kills++;
        expect(Math.abs(pitchOf(ts[i]) - pitches[i]), `t ${t}`).toBeGreaterThan(1);
      }
      expect(heightOk()).toBe(true);
      aimAt(run, t, ts[0]);
    }
    expect(kills).toBeGreaterThan(10);

    // lanes: 1 is today's line: every target at eye level
    const flat = new Run(cfgOf(9, { params: { lanes: 1 } }));
    flat.targets().forEach((t) => expect(Math.abs(pitchOf(t))).toBeLessThan(1e-6));
  });

  it('score is kills; accuracy is held-on ÷ held', () => {
    // killMs 1000: no kill inside the 500 ms on target.
    const c = cfgOf(3, { params: { killMs: 1000 } });
    const run = new Run(c);
    aimAt(run, 0, run.targets()[0]);
    run.down(0);
    // Ticks 1..250 on target (the aim set at 498 serves tick 250), then 250 off it: well above every target.
    for (let t = 2; t < 500; t += 2) aimAt(run, t, run.targets()[0]);
    expect(run.liveAccuracy()).toBe(1);
    aimAt(run, 500, run.targets()[0], undefined, 0, 30);
    run.advance(750);
    expect(run.liveAccuracy()).toBeCloseTo(250 / 375, 12);
    run.up(1000);
    run.advance(3000);
    const r = run.result();
    expect(r.accuracy).toBe(0.5);
    expect(run.liveAccuracy()).toBe(r.accuracy);
    expect(r).toMatchObject({ drill: 'switchtrack', score: 0, hits: 0, shots: 0 });
    expect('onTargetPct' in r).toBe(false);

    const never = new Run(cfgOf(3));
    for (let t = 0; t <= 3000; t += 10) aimAt(never, t, never.targets()[0]);
    never.advance(3000);
    expect(never.result()).toMatchObject({ score: 0, hits: 0, shots: 0, accuracy: 0 });
    expect(never.liveAccuracy()).toBe(0);

    const killer = new Run(cfgOf(3));
    aimAt(killer, 0, killer.targets()[0]);
    killer.down(0);
    for (let t = 2; t <= 3000; t += 2) aimAt(killer, t, killer.targets()[0]);
    const k = killer.result();
    expect(k.score).toBeGreaterThan(2);
    expect(k.hits).toBe(k.score);
    expect(k.shots).toBe(k.score);
    expect(k.accuracy).toBeGreaterThan(0.5);
  });

  it('onDown returns false and counts no shot', () => {
    const run = new Run(cfgOf(4));
    for (let t = 0; t < 400; t += 40) {
      aimAt(run, t, run.targets()[0]);
      expect(run.down(t)).toBe(false);
    }
    expect(run.liveShots()).toBe(0);
    expect(run.liveHits()).toBe(0);
  });

  it('deterministic replay', () => {
    const c = cfgOf(17, { durationMs: 5000 });
    const run = new Run(c);
    const w = new LogWriter(c);
    let t = 0;
    for (let i = 0; i < 600; i++) {
      t += 5 + (i % 4);
      const ts = run.targets();
      aimAt(run, t, ts[Math.floor(i / 120) % ts.length], w, i % 50 < 5 ? 3 : 0);
      if (i % 30 === 0) {
        run.down(t);
        w.down(t);
      }
      if (i % 30 === 25) {
        run.up(t + 1);
        w.up(t + 1);
      }
    }
    run.advance(c.durationMs);
    const live = run.result();
    const log = w.finish();
    expect(live.hits).toBeGreaterThan(0);
    expect(replay(log)).toEqual(live);
    expect(replay(log)).toEqual(replay(log));
  });

  it('wrapYaw', () => {
    expect(wrapYaw(0)).toBe(0);
    expect(wrapYaw(370)).toBeCloseTo(10, 12);
    expect(wrapYaw(-190)).toBeCloseTo(170, 12);
    expect(wrapYaw(180)).toBe(-180);
    expect(wrapYaw(-720 + 5)).toBeCloseTo(5, 12);
  });
});
