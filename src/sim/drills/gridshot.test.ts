import { describe, expect, it } from 'vitest';
import { anglesTo } from '../math';
import { Run } from '../run';
import type { RunConfig, Target } from '../types';

const cfg: RunConfig = { drill: 'gridshot', seed: 5, durationMs: 60000, degPerCount: 0.01 };
const cellKey = (t: Target) => `${t.x.toFixed(3)},${t.y.toFixed(3)}`;

function aimAt(run: Run, target: { x: number; y: number; z: number }, t: number): void {
  const a = anglesTo(target.x, target.y, target.z);
  const dx = Math.round(-(a.yaw - run.aim.yaw) / cfg.degPerCount);
  const dy = Math.round(-(a.pitch - run.aim.pitch) / cfg.degPerCount);
  run.move(t, dx, dy);
}

describe('gridshot', () => {
  it('starts with 3 targets in distinct cells', () => {
    const run = new Run(cfg);
    const ts = run.targets();
    expect(ts).toHaveLength(3);
    expect(new Set(ts.map(cellKey)).size).toBe(3);
    for (const t of ts) {
      expect(t.r).toBe(0.45);
      expect(t.z).toBe(-14);
    }
  });

  it('hit scores and respawns in a free, different cell', () => {
    const run = new Run(cfg);
    const target = run.targets()[0];
    const before = cellKey(target);
    aimAt(run, target, 10);
    expect(run.down(20)).toBe(true);
    const r = run.result();
    expect([r.hits, r.shots, r.accuracy]).toEqual([1, 1, 1]);
    const keys = run.targets().map(cellKey);
    expect(keys[0]).not.toBe(before);
    expect(new Set(keys).size).toBe(3);
  });

  it('a respawn never lands on the cell it left or on another live target', () => {
    const run = new Run(cfg);
    let t = 0;
    for (let i = 0; i < 200; i++) {
      const idx = i % 3;
      const before = cellKey(run.targets()[idx]);
      aimAt(run, run.targets()[idx], (t += 5));
      expect(run.down((t += 5))).toBe(true);
      const keys = run.targets().map(cellKey);
      expect(keys[idx]).not.toBe(before);
      expect(new Set(keys).size).toBe(3);
    }
  });

  it('miss counts a shot and leaves targets alone', () => {
    const run = new Run(cfg);
    const before = run.targets().map((t) => ({ ...t }));
    run.move(10, 0, -8000); // pitch 80
    expect(run.aim.pitch).toBe(80);
    expect(run.down(20)).toBe(false);
    const r = run.result();
    expect([r.hits, r.shots]).toEqual([0, 1]);
    expect(run.targets()).toEqual(before);
  });

  it('5 hits and 5 misses score 2.5', () => {
    const run = new Run(cfg);
    let t = 10;
    for (let i = 0; i < 5; i++) {
      aimAt(run, run.targets()[0], (t += 10));
      expect(run.down((t += 10))).toBe(true);
    }
    run.move((t += 10), 0, -1e6); // pitch clamps to 89, far from every target
    for (let i = 0; i < 5; i++) expect(run.down((t += 10))).toBe(false);
    expect(run.result().score).toBe(2.5);
  });
});
