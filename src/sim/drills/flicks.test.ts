import { describe, expect, it } from 'vitest';
import { anglesTo } from '../math';
import type { FlicksParams } from '../params';
import { Run } from '../run';
import type { Aim, RunConfig } from '../types';
import { createFlicks, FLICKS_MIN_TRIALS, measureTrial } from './flicks';

const cfg: RunConfig = { drill: 'flicks', seed: 9, durationMs: 60000, degPerCount: 0.01 };
const defaults: FlicksParams = { radius: 0.35, distance: 14, minDeg: 8, maxDeg: 28, maxPitchDeg: 12 };
const custom: FlicksParams = { radius: 0.2, distance: 16, minDeg: 3, maxDeg: 5, maxPitchDeg: 0 };
const EPS = 1e-9;

function targetAngles(run: Run): Aim {
  const tg = run.targets()[0];
  return anglesTo(tg.x, tg.y, tg.z);
}

/** Moves to `off` degrees past the target centre along the movement axis (or onto it), in whole counts. */
function aimAt(run: Run, t: number, off = 0): void {
  const a = targetAngles(run);
  const ay = a.yaw - run.aim.yaw;
  const ap = a.pitch - run.aim.pitch;
  const d = Math.hypot(ay, ap);
  const yaw = d === 0 ? a.yaw : a.yaw + (ay / d) * off;
  const pitch = d === 0 ? a.pitch : a.pitch + (ap / d) * off;
  run.move(t, Math.round(-(yaw - run.aim.yaw) / cfg.degPerCount), Math.round(-(pitch - run.aim.pitch) / cfg.degPerCount));
}

function miss(run: Run, t: number): void {
  run.move(t, 0, -1e6);
  expect(run.down(t + 1)).toBe(false);
}

describe('flicks', () => {
  it('starts with one centre target at the configured distance and radius', () => {
    for (const [params, p] of [[undefined, defaults], [custom, custom]] as const) {
      const run = new Run({ ...cfg, params });
      expect(run.targets()).toHaveLength(1);
      const tg = run.targets()[0];
      const a = targetAngles(run);
      expect(a.yaw).toBeCloseTo(0, 12);
      expect(a.pitch).toBeCloseTo(0, 12);
      expect(Math.hypot(tg.x, tg.y - 2.6, tg.z)).toBeCloseTo(p.distance, 9);
      expect(tg.r).toBe(p.radius);
    }
  });

  it('alternates centre -> outer -> centre on hits; outer targets stay within the ranges', () => {
    for (const [params, p] of [[undefined, defaults], [custom, custom]] as const) {
      for (let seed = 1; seed <= 20; seed++) {
        const run = new Run({ ...cfg, seed, params });
        const list = run.targets();
        let t = 0;
        for (let i = 0; i < 20; i++) {
          const a = targetAngles(run);
          if (i % 2 === 0) {
            expect(Math.abs(a.yaw)).toBeLessThan(EPS);
            expect(Math.abs(a.pitch)).toBeLessThan(EPS);
          } else {
            const d = Math.hypot(a.yaw, a.pitch);
            expect(d).toBeGreaterThanOrEqual(p.minDeg - EPS);
            expect(d).toBeLessThanOrEqual(p.maxDeg + EPS);
            expect(Math.abs(a.pitch)).toBeLessThanOrEqual(p.maxPitchDeg + EPS);
          }
          const tg = run.targets()[0];
          expect(Math.hypot(tg.x, tg.y - 2.6, tg.z)).toBeCloseTo(p.distance, 9);
          expect(tg.r).toBe(p.radius);
          aimAt(run, (t += 10));
          expect(run.down((t += 10))).toBe(true);
        }
        expect(run.targets()).toBe(list);
      }
    }
  });

  it('a miss counts a shot and changes nothing else', () => {
    const run = new Run(cfg);
    const id0 = run.targets()[0].id;
    miss(run, 10);
    expect(run.targets()[0].id).toBe(id0);
    aimAt(run, 20);
    expect(run.down(30)).toBe(true);
    const outer = { ...run.targets()[0] };
    expect(outer.id).not.toBe(id0);
    miss(run, 40);
    miss(run, 50);
    expect(run.targets()[0]).toEqual(outer);
    aimAt(run, 60);
    expect(run.down(70)).toBe(true);
    expect(Math.abs(targetAngles(run).yaw)).toBeLessThan(EPS);
    const r = run.result();
    expect([r.hits, r.shots, r.accuracy]).toEqual([2, 5, 0.4]);
  });

  it('zero hits scores 0', () => {
    const run = new Run(cfg);
    for (let i = 0; i < 10; i++) miss(run, 10 + i * 10);
    run.advance(cfg.durationMs);
    expect(run.result()).toEqual({ drill: 'flicks', durationMs: 60000, score: 0, hits: 0, shots: 10, accuracy: 0, throughput: 0, endedAtMs: 60000 });
  });

  it('measureTrial pins distance and the sign of the error', () => {
    const o = { distanceDeg: 0, errDeg: 0 };
    measureTrial(0, 0, 6, 8, 6.6, 8.8, o); // 1 deg past the centre
    expect(o.distanceDeg).toBeCloseTo(10, 12);
    expect(o.errDeg).toBeCloseTo(1, 12);
    measureTrial(0, 0, 6, 8, 5.4, 7.2, o); // 1 deg short
    expect(o.errDeg).toBeCloseTo(-1, 12);
    measureTrial(0, 0, 6, 8, 6, 8, o);
    expect(o.errDeg).toBeCloseTo(0, 12);
    measureTrial(2, 3, 2, 3, 5, 5, o); // zero-length movement
    expect([o.distanceDeg, o.errDeg]).toEqual([0, 0]);
  });

  it('throughput and score match hand-computed trials with offset clicks and a miss', () => {
    for (const params of [undefined, custom]) {
      const run = new Run({ ...cfg, params });
      // [offset past centre in degrees, ms until the move, ms until the click]
      const plan: [number, number, number][] = [[0, 0, 250], [0.1, 100, 300], [-0.1, 80, 420], [0.05, 120, 380], [-0.05, 60, 510], [0.02, 90, 440]];
      const trials: { d: number; mt: number; err: number }[] = [];
      let t = 0;
      let fromYaw = 0;
      let fromPitch = 0;
      let spawnT = 0;
      for (const [off, moveIn, clickIn] of plan) {
        const target = targetAngles(run);
        if (moveIn > 0) aimAt(run, t + moveIn, off);
        t += clickIn;
        if (trials.length === 1) {
          miss(run, t - 30); // a miss mid-trial does not end it
          aimAt(run, t - 10, off);
        }
        expect(run.down(t)).toBe(true);
        const o = { distanceDeg: 0, errDeg: 0 };
        measureTrial(fromYaw, fromPitch, target.yaw, target.pitch, run.aim.yaw, run.aim.pitch, o);
        // The opening centre hit (no movement) is not a trial.
        if (moveIn > 0) trials.push({ d: o.distanceDeg, mt: t - spawnT, err: o.errDeg });
        fromYaw = run.aim.yaw;
        fromPitch = run.aim.pitch;
        spawnT = t;
      }
      // Hand computation of effective-width throughput.
      const n = trials.length;
      const mean = trials.reduce((s, x) => s + x.err, 0) / n;
      const sd = Math.sqrt(trials.reduce((s, x) => s + (x.err - mean) ** 2, 0) / (n - 1));
      const we = Math.max(4.133 * sd, 0.05);
      const id = trials.reduce((s, x) => s + Math.log2(x.d / we + 1), 0) / n;
      const mt = trials.reduce((s, x) => s + x.mt, 0) / n / 1000;
      const tp = id / mt;
      expect(trials).toHaveLength(FLICKS_MIN_TRIALS);
      expect(trials[0].d).toBeGreaterThanOrEqual((params ? 3 : 8) - 0.01);
      run.advance(cfg.durationMs);
      const r = run.result();
      expect([r.hits, r.shots]).toEqual([6, 7]);
      expect(r.throughput).toBeCloseTo(tp, 9);
      expect(r.score).toBeCloseTo(tp * (6 / 7), 9);
      expect(r.score).toBe((r.throughput ?? NaN) * r.accuracy);
      expect(run.liveScore()).toBe(r.score);
    }
  });

  it('the opening centre hit counts as a hit and a shot and advances, but records no trial', () => {
    const run = new Run(cfg);
    expect(run.down(500)).toBe(true);
    const r = run.result();
    expect([r.hits, r.shots, r.accuracy]).toEqual([1, 1, 1]);
    expect(Math.hypot(targetAngles(run).yaw, targetAngles(run).pitch)).toBeGreaterThanOrEqual(8 - EPS);
    // The flicks after it are the trials: nothing scores until FLICKS_MIN_TRIALS of them, which the
    // opening hit would reach one flick early if it had been recorded.
    let t = 500;
    for (let k = 1; k < FLICKS_MIN_TRIALS; k++) {
      aimAt(run, t + 100, k % 2 === 0 ? 0.1 : -0.1);
      expect(run.down((t += 200))).toBe(true);
      expect([run.result().throughput, run.result().score, run.liveScore()]).toEqual([0, 0, 0]);
    }
    aimAt(run, t + 100, 0.05);
    expect(run.down(t + 200)).toBe(true);
    expect(run.result().throughput).toBeGreaterThan(0);
    expect(run.liveScore()).toBe(run.result().score);
  });

  it('a run that sudden death ends after a few flicks scores nothing, however clean they were', () => {
    const run = new Run({ ...cfg, modifiers: { suddenDeath: true } });
    expect(run.down(100)).toBe(true);
    let t = 100;
    for (let k = 0; k < FLICKS_MIN_TRIALS - 1; k++) {
      aimAt(run, t + 100, 0.01);
      expect(run.down((t += 200))).toBe(true);
    }
    miss(run, t + 100);
    expect(run.finished).toBe(true);
    const r = run.result();
    expect([r.hits, r.throughput, r.score]).toEqual([FLICKS_MIN_TRIALS, 0, 0]);
    expect(r.endedAtMs).toBeLessThan(cfg.durationMs);
  });

  it('a slow first click does not change the throughput of an otherwise identical run', () => {
    const play = (first: number) => {
      const run = new Run(cfg);
      expect(run.down(first)).toBe(true);
      let t = first;
      for (let i = 0; i < 12; i++) {
        aimAt(run, (t += 90), i % 2 ? 0.1 : -0.1);
        expect(run.down((t += 150 + i * 23))).toBe(true);
      }
      run.advance(cfg.durationMs);
      return run.result();
    };
    const quick = play(10);
    const slow = play(4000);
    expect(quick.throughput).toBeGreaterThan(0);
    expect(slow).toEqual(quick);
  });

  it('records no trial for a hit within the target angular radius of where the target appeared', () => {
    // Unresolved params: the outer ring (1..2 deg) sits inside a 30 deg target, so it can be hit without moving.
    const raw: FlicksParams = { radius: 2, distance: 4, minDeg: 1, maxDeg: 2, maxPitchDeg: 12 };
    const run = new Run(cfg, (c, r) => createFlicks(c, r, raw));
    for (let i = 0; i < 4; i++) expect(run.down(100 + i * 100)).toBe(true);
    run.advance(cfg.durationMs);
    const r = run.result();
    expect([r.hits, r.shots, r.throughput, r.score]).toEqual([4, 4, 0, 0]);
  });

  it('the review example, resolved, scores 0 throughput without movement', () => {
    const run = new Run({ ...cfg, params: { radius: 2, distance: 4, minDeg: 1, maxDeg: 2 } });
    for (let i = 0; i < 4; i++) run.down(100 + i * 100);
    run.advance(cfg.durationMs);
    const r = run.result();
    expect([r.hits, r.shots, r.throughput, r.score]).toEqual([1, 4, 0, 0]);
  });

  it('ignores a hit when trial storage is full, with no state change', () => {
    const short: RunConfig = { ...cfg, durationMs: 100 }; // capacity 6
    const run = new Run(short);
    let t = 0;
    // 7 hits: the opening centre hit records no trial.
    for (let i = 0; i < 7; i++) {
      aimAt(run, (t += 5));
      expect(run.down((t += 5))).toBe(true);
    }
    const before = run.result();
    const tg = { ...run.targets()[0] };
    aimAt(run, (t += 5));
    expect(run.down((t += 5))).toBe(false);
    expect(run.targets()[0]).toEqual(tg);
    expect(run.result()).toEqual(before);
  });
});
