import { describe, expect, it } from 'vitest';
import { LogWriter, replay } from '../log';
import { anglesTo } from '../math';
import { Run } from '../run';
import type { RunConfig, Target } from '../types';
import { wrapYaw } from './switchtrack';

const DPC = 0.001;
const cfgOf = (seed: number, over: Partial<RunConfig> = {}): RunConfig => ({ drill: 'switchflick', seed, durationMs: 10000, degPerCount: DPC, ...over });

function aimAt(run: Run, t: number, tg: Target, w?: LogWriter, pitchOff = 0): void {
  // The target where it is at `t` (the list's objects move in place).
  run.advance(t);
  const a = anglesTo(tg.x, tg.y, tg.z);
  const dx = Math.round(-(a.yaw - run.aim.yaw) / DPC);
  const dy = Math.round(-(a.pitch + pitchOff - run.aim.pitch) / DPC);
  run.move(t, dx, dy);
  w?.move(t, dx, dy);
}

describe('switchflick', () => {
  it('a click on a target kills it and scores 100; a miss scores -50, floored at 0', () => {
    const run = new Run(cfgOf(2));
    // Well above every target: a miss, and the floor holds the score at 0.
    aimAt(run, 10, run.targets()[0], undefined, 30);
    expect(run.down(10)).toBe(false);
    expect(run.liveScore()).toBe(0);
    const tg = run.targets()[1];
    const id = tg.id;
    aimAt(run, 20, tg);
    expect(run.down(20)).toBe(true);
    expect(run.liveScore()).toBe(100);
    expect(run.targets()[1].id).not.toBe(id);
    aimAt(run, 30, run.targets()[0]);
    expect(run.down(30)).toBe(true);
    expect(run.liveScore()).toBe(200);
    aimAt(run, 40, run.targets()[0], undefined, 30);
    expect(run.down(40)).toBe(false);
    expect(run.liveScore()).toBe(150);
    for (const t of [50, 60, 70, 80]) run.down(t);
    expect(run.liveScore()).toBe(0);
    expect(run.liveHealth(0)).toBe(1);
  });

  it('respawn keeps minSpawnDeg from the aim', () => {
    let hits = 0;
    for (let seed = 1; seed <= 30; seed++) {
      const run = new Run(cfgOf(seed));
      for (let k = 0; k < 40; k++) {
        const t = 50 + k * 200;
        const before = run.targets().map((x) => x.id);
        aimAt(run, t, run.targets()[k % run.targets().length]);
        expect(run.down(t)).toBe(true);
        hits++;
        const ts = run.targets();
        const i = ts.findIndex((x, j) => x.id !== before[j]);
        expect(i).toBeGreaterThanOrEqual(0);
        const a = anglesTo(ts[i].x, ts[i].y, ts[i].z);
        expect(Math.abs(a.yaw - wrapYaw(run.aim.yaw)), `seed ${seed} k ${k}`).toBeGreaterThanOrEqual(10 - 1e-9);
      }
    }
    expect(hits).toBe(1200);
  });

  it('hits, shots and accuracy as gridshot counts them', () => {
    const c = cfgOf(6, { durationMs: 6000 });
    const run = new Run(c);
    const w = new LogWriter(c);
    for (let k = 0; k < 40; k++) {
      const t = 30 + k * 120;
      aimAt(run, t, run.targets()[k % 3], w, k % 4 === 3 ? 30 : 0);
      run.down(t);
      w.down(t);
    }
    run.advance(c.durationMs);
    const r = run.result();
    expect(r).toMatchObject({ drill: 'switchflick', hits: 30, shots: 40, accuracy: 0.75, score: 30 * 100 - 10 * 50 });
    expect(replay(w.finish())).toEqual(r);
    const idle = new Run(c);
    idle.advance(c.durationMs);
    expect(idle.result()).toMatchObject({ score: 0, hits: 0, shots: 0, accuracy: 0 });
  });
});
