import { describe, expect, it } from 'vitest';
import { aimDir, anglesTo, rayHitsSphere } from '../math';
import type { PrecisionParams } from '../params';
import { Run } from '../run';
import type { RunConfig, Target } from '../types';

const cfg: RunConfig = { drill: 'precision', seed: 13, durationMs: 60000, degPerCount: 0.01 };
const custom: PrecisionParams = { live: 3, radius: 0.3, distance: 10, spreadYawDeg: 20, spreadPitchDeg: 2, minSepDeg: 5 };
const defaults: PrecisionParams = { live: 6, radius: 0.14, distance: 14, spreadYawDeg: 22, spreadPitchDeg: 9, minSepDeg: 2 };
const EPS = 1e-9;

function aimAt(run: Run, target: Target, t: number): void {
  const a = anglesTo(target.x, target.y, target.z);
  run.move(t, Math.round(-(a.yaw - run.aim.yaw) / cfg.degPerCount), Math.round(-(a.pitch - run.aim.pitch) / cfg.degPerCount));
}

function expectValid(run: Run, p: PrecisionParams, checkSep = true): void {
  const ts = run.targets();
  expect(ts).toHaveLength(p.live);
  const angles = ts.map((t) => anglesTo(t.x, t.y, t.z));
  for (let i = 0; i < ts.length; i++) {
    expect(ts[i].r).toBe(p.radius);
    expect(Math.hypot(ts[i].x, ts[i].y - 2.6, ts[i].z)).toBeCloseTo(p.distance, 9);
    expect(Math.abs(angles[i].yaw)).toBeLessThanOrEqual(p.spreadYawDeg + EPS);
    expect(Math.abs(angles[i].pitch)).toBeLessThanOrEqual(p.spreadPitchDeg + EPS);
    if (!checkSep) continue;
    for (let j = 0; j < i; j++) {
      expect(Math.hypot(angles[i].yaw - angles[j].yaw, angles[i].pitch - angles[j].pitch)).toBeGreaterThanOrEqual(p.minSepDeg - EPS);
    }
  }
}

describe('precision', () => {
  it('keeps live targets inside the spread and separated by minSepDeg over 200 hits', () => {
    for (const [params, p] of [[undefined, defaults], [custom, custom]] as const) {
      const run = new Run({ ...cfg, params });
      const list = run.targets();
      expectValid(run, p);
      let t = 0;
      for (let i = 0; i < 200; i++) {
        const idx = (i * 5) % p.live;
        const id = run.targets()[idx].id;
        aimAt(run, run.targets()[idx], (t += 5));
        expect(run.down((t += 5))).toBe(true);
        expect(run.targets()[idx].id).not.toBe(id);
        expectValid(run, p);
      }
      expect(run.targets()).toBe(list);
    }
  });

  it('a respawn keeps max(minSepDeg, angular diameter) from the spot it left, over 500 hits', () => {
    const tight: PrecisionParams = { live: 3, radius: 0.3, distance: 10, spreadYawDeg: 5, spreadPitchDeg: 3, minSepDeg: 0 };
    for (const p of [defaults, tight]) {
      const gap = Math.max(p.minSepDeg, (2 * Math.asin(p.radius / p.distance) * 180) / Math.PI);
      const run = new Run({ ...cfg, params: p });
      let t = 0;
      for (let i = 0; i < 500; i++) {
        const before = run.targets().map((x) => ({ id: x.id, a: anglesTo(x.x, x.y, x.z) }));
        aimAt(run, run.targets()[(i * 7) % p.live], (t += 5));
        expect(run.down((t += 5))).toBe(true);
        // With minSepDeg 0 the aimed target may overlap another; check whichever one was hit.
        const idx = run.targets().findIndex((x, j) => x.id !== before[j].id);
        const old = before[idx].a;
        const now = anglesTo(run.targets()[idx].x, run.targets()[idx].y, run.targets()[idx].z);
        expect(Math.hypot(now.yaw - old.yaw, now.pitch - old.pitch)).toBeGreaterThanOrEqual(gap - EPS);
        expect(rayHitsSphere(aimDir(run.aim, { x: 0, y: 0, z: 0 }), run.targets()[idx])).toBe(false);
      }
    }
  });

  it('gives up re-rolling when separation is impossible and still respawns', () => {
    const p: PrecisionParams = { live: 12, radius: 0.05, distance: 14, spreadYawDeg: 1, spreadPitchDeg: 1, minSepDeg: 20 };
    const run = new Run({ ...cfg, params: p });
    expectValid(run, p, false);
    let t = 0;
    for (let i = 0; i < 20; i++) {
      const tg = run.targets()[i % 12];
      const id = tg.id;
      aimAt(run, tg, (t += 5));
      // Overlapping targets: whichever is hit respawns; the shot must still hit something.
      expect(run.down((t += 5))).toBe(true);
      expect(run.targets().some((x) => x.id > id)).toBe(true);
      expectValid(run, p, false);
    }
  });

  it('scores +100 per hit and -50 per miss, never below 0 at any point', () => {
    const run = new Run(cfg);
    let t = 10;
    const hit = () => {
      aimAt(run, run.targets()[0], (t += 10));
      expect(run.down((t += 10))).toBe(true);
    };
    const miss = () => {
      run.move((t += 10), 0, -1e6);
      expect(run.down((t += 10))).toBe(false);
    };
    const seen: number[] = [];
    for (const step of [hit, hit, miss, miss, miss, miss, miss, hit]) {
      step();
      seen.push(run.liveScore());
      expect(run.result().score).toBe(run.liveScore());
    }
    expect(seen).toEqual([100, 200, 150, 100, 50, 0, 0, 100]);
    const r = run.result();
    expect(r).toEqual({ drill: 'precision', durationMs: 60000, score: 100, hits: 3, shots: 8, accuracy: 3 / 8, endedAtMs: 60000 });
  });

  it('a miss leaves targets alone', () => {
    const run = new Run(cfg);
    const before = run.targets().map((x) => ({ ...x }));
    run.move(10, 0, -1e6);
    expect(run.down(20)).toBe(false);
    expect(run.targets()).toEqual(before);
  });

  it('is deterministic per seed', () => {
    const a = new Run(cfg).targets().map((x) => ({ ...x }));
    expect(new Run(cfg).targets()).toEqual(a);
    expect(new Run({ ...cfg, seed: 14 }).targets()).not.toEqual(a);
  });
});
