import { describe, expect, it } from 'vitest';
import { DRILL_IDS, LogWriter, RULES_VERSION, anglesTo, type Aim } from '../sim';
import { angularRadiusDeg, minPitchDeg, viewPitchLimitDeg, viewYawLimitDeg } from '../sim/params';
import {
  ANTICIPATION_MS,
  BLOCK_CAP_MS,
  FINDER_RULES,
  CENTRE_RADIUS,
  FINDER_DISTANCE,
  FLICK_MAX_DEG,
  FLICK_MIN_DEG,
  FinderBlock,
  TARGET_RADII,
  blockConfig,
  warmupConfig,
  type BlockConfig,
} from './block';
import { measureFlick, wrapDeg } from './measure';
import { scoredThroughput } from './trials';

const K = 0.01;

// Pinned under FINDER_RULES 1: change these only with a FINDER_RULES bump.
const PINNED_TARGETS: number[][] = [
  [5.439335, 1.857447, 0.15],
  [-13.732552, 1.685197, 0.4],
  [-1.580597, 5.15295, 0.4],
  [-5.61291, 16.595725, 0.25],
];
const PINNED_THROUGHPUT = 11.36523461633981;
const cfg: BlockConfig = blockConfig(11, K);

function angles(b: FinderBlock): Aim {
  const tg = b.targets()[0];
  return anglesTo(tg.x, tg.y, tg.z);
}

/** Moves the aim to `off` degrees past the current target's centre along the flick axis, in whole counts. */
function aimAt(b: FinderBlock, t: number, off = 0, w?: LogWriter<BlockConfig>): void {
  const a = angles(b);
  const ay = a.yaw - b.aim.yaw;
  const ap = a.pitch - b.aim.pitch;
  const d = Math.hypot(ay, ap);
  const yaw = d === 0 ? a.yaw : a.yaw + (ay / d) * off;
  const pitch = d === 0 ? a.pitch : a.pitch + (ap / d) * off;
  const k = b.cfg.degPerCount;
  const dx = Math.round(-(yaw - b.aim.yaw) / k);
  const dy = Math.round(-(pitch - b.aim.pitch) / k);
  w?.move(t, dx, dy);
  b.move(t, dx, dy);
}

function click(b: FinderBlock, t: number, w?: LogWriter<BlockConfig>): boolean {
  w?.down(t);
  return b.down(t);
}

/** Plays `count` flicks: click the centre, move onto the outer target (plus `off`), click. */
function play(b: FinderBlock, count: number, off: (i: number) => number = () => 0, w?: LogWriter<BlockConfig>, t0 = 0): number {
  let t = t0;
  for (let i = 0; i < count; i++) {
    aimAt(b, (t += 50), 0, w);
    expect(click(b, (t += 10), w)).toBe(true);
    aimAt(b, (t += 200), off(i), w);
    click(b, (t += 100), w);
  }
  return t;
}

describe('finder block', () => {
  it('is not a drill: no drill id, rules unchanged', () => {
    expect(DRILL_IDS).toEqual(['gridshot', 'flicks', 'precision', 'tracking', 'clusters']);
    expect(RULES_VERSION).toBe(5);
    expect((DRILL_IDS as readonly string[]).includes(cfg.kind)).toBe(false);
    expect(warmupConfig(1, K, 45000).kind).not.toBe(cfg.kind);
  });

  it('starts on one centre target with the aim on it', () => {
    const b = new FinderBlock(cfg);
    expect(b.targets()).toHaveLength(1);
    const a = angles(b);
    expect(a.yaw).toBeCloseTo(0, 12);
    expect(a.pitch).toBeCloseTo(0, 12);
    expect(b.targets()[0].r).toBe(CENTRE_RADIUS);
    expect(b.aim).toEqual({ yaw: 0, pitch: 0 });
  });

  it('turns at its own degPerCount', () => {
    const b = new FinderBlock(blockConfig(1, 0.05));
    b.move(5, 100, -20);
    expect(b.aim.yaw).toBeCloseTo(-5, 12);
    expect(b.aim.pitch).toBeCloseTo(1, 12);
  });

  it('a centre hit shows an outer target 3-35 deg out, in view, above the floor, at one of the sizes', () => {
    for (let seed = 1; seed <= 40; seed++) {
      const b = new FinderBlock(blockConfig(seed, K));
      const list = b.targets();
      const target = list[0];
      let t = 0;
      for (let i = 0; i < cfg.flicks; i++) {
        aimAt(b, (t += 10));
        expect(b.down((t += 10))).toBe(true);
        const tg = b.targets()[0];
        const a = angles(b);
        const d = Math.hypot(a.yaw, a.pitch);
        expect(d).toBeGreaterThanOrEqual(FLICK_MIN_DEG - 1e-9);
        expect(d).toBeLessThanOrEqual(FLICK_MAX_DEG + 1e-9);
        expect(TARGET_RADII).toContain(tg.r);
        expect(Math.hypot(tg.x, tg.y - 2.6, tg.z)).toBeCloseTo(FINDER_DISTANCE, 9);
        expect(Math.abs(a.yaw)).toBeLessThanOrEqual(viewYawLimitDeg(tg.r, FINDER_DISTANCE) + 1e-9);
        expect(a.pitch).toBeLessThanOrEqual(viewPitchLimitDeg(tg.r, FINDER_DISTANCE) + 1e-9);
        expect(a.pitch).toBeGreaterThanOrEqual(minPitchDeg(tg.r, FINDER_DISTANCE) - 1e-9);
        aimAt(b, (t += 150));
        expect(b.down((t += 10))).toBe(true);
        if (i < cfg.flicks - 1) expect(angles(b).yaw).toBeCloseTo(0, 12);
      }
      expect(b.finished).toBe(true);
      // One target object, one list, reused for the whole block.
      expect(b.targets()).toBe(list);
      expect(b.targets()[0]).toBe(target);
    }
  });

  it('the scored flicks cover every log-spaced distance band once, with the sizes balanced', () => {
    const m = cfg.flicks - cfg.unscored;
    const ratio = Math.log(FLICK_MAX_DEG / FLICK_MIN_DEG);
    for (let seed = 1; seed <= 20; seed++) {
      const b = new FinderBlock(blockConfig(seed, K));
      play(b, cfg.flicks);
      const tr = b.trials;
      const bands = new Set<number>();
      const sizes = [0, 0, 0];
      for (let i = cfg.unscored; i < tr.count; i++) {
        // Measured from the aim at spawn, which sits on the centre target: allow the centre's angular radius.
        const tYaw = tr.targetYaw[i];
        const tPitch = tr.targetPitch[i];
        const fromCentre = Math.hypot(tYaw, tPitch);
        bands.add(Math.floor((m * Math.log(fromCentre / FLICK_MIN_DEG)) / ratio));
        sizes[TARGET_RADII.indexOf(tr.radius[i])]++;
      }
      expect(bands.size).toBe(m);
      expect(Math.max(...sizes) - Math.min(...sizes)).toBeLessThanOrEqual(1);
    }
  });

  it('every outer click ends a trial, a miss too, with its time, distance and signed error', () => {
    const b = new FinderBlock(cfg);
    aimAt(b, 10);
    b.down(20);
    const a = angles(b);
    aimAt(b, 300, 2.5); // overshoot by 2.5 deg: a miss for every size
    expect(b.down(400)).toBe(false);
    const tr = b.trials;
    expect(tr.count).toBe(1);
    expect(tr.hit[0]).toBe(0);
    expect(tr.mtMs[0]).toBe(380);
    expect(tr.distanceDeg[0]).toBeCloseTo(Math.hypot(a.yaw, a.pitch), 1);
    expect(tr.errDeg[0]).toBeCloseTo(2.5, 1);
    expect(b.liveShots()).toBe(1);
    expect(b.liveHits()).toBe(0);
    // The centre comes back.
    expect(angles(b).yaw).toBeCloseTo(0, 12);
    // A centre miss does nothing.
    b.move(500, 0, -100000);
    expect(b.down(510)).toBe(false);
    expect(tr.count).toBe(1);
    expect(angles(b).yaw).toBeCloseTo(0, 12);
  });

  it('ends after its flicks, at the last click, and ignores input after', () => {
    const b = new FinderBlock(cfg);
    const t = play(b, cfg.flicks);
    expect(b.finished).toBe(true);
    const r = b.result();
    expect(r).toEqual({ kind: 'finder-block', flicks: cfg.flicks, hits: cfg.flicks, complete: true, endedAtMs: t });
    b.move(t + 10, 500, 0);
    expect(b.down(t + 20)).toBe(false);
    expect(b.trials.count).toBe(cfg.flicks);
  });

  it('stops at its time cap, incomplete', () => {
    expect(cfg.durationMs).toBe(BLOCK_CAP_MS);
    const b = new FinderBlock({ ...cfg, durationMs: 1000 });
    play(b, 2);
    b.advance(1000);
    expect(b.finished).toBe(true);
    expect(b.result()).toMatchObject({ flicks: 2, complete: false, endedAtMs: 1000 });
  });

  it('is deterministic by seed', () => {
    const run = (seed: number) => {
      const b = new FinderBlock(blockConfig(seed, K));
      play(b, cfg.flicks);
      return Array.from(b.trials.targetYaw.subarray(0, b.trials.count));
    };
    expect(run(5)).toEqual(run(5));
    expect(run(5)).not.toEqual(run(6));
  });

  it('warm-up runs on time, not on a flick count', () => {
    const w = new FinderBlock(warmupConfig(3, K, 45000));
    const t = play(w, 60);
    expect(t).toBeLessThan(45000);
    expect(w.finished).toBe(false);
    expect(w.trials.count).toBe(60);
    w.advance(45000);
    expect(w.finished).toBe(true);
    expect(w.result()).toMatchObject({ kind: 'finder-warmup', flicks: 60, complete: true, endedAtMs: 45000 });
  });

  it('carries the finder rules version, not a drill rules version', () => {
    expect(FINDER_RULES).toBe(1);
    expect(cfg.rules).toBe(FINDER_RULES);
    expect(warmupConfig(1, K, 1000).rules).toBe(FINDER_RULES);
  });

  it('ignores a click sooner than a reaction after the outer target appears; the trial keeps running', () => {
    expect(ANTICIPATION_MS).toBe(130);
    const b = new FinderBlock(cfg);
    b.down(100); // centre click: the outer target appears at 100
    expect(b.outerShown).toBe(true);
    // A double click on the centre, 80 ms later: nothing happens.
    expect(b.down(180)).toBe(false);
    expect(b.down(100 + ANTICIPATION_MS - 0.001)).toBe(false);
    expect(b.trials.count).toBe(0);
    expect(b.liveShots()).toBe(0);
    expect(b.outerShown).toBe(true);
    aimAt(b, 300);
    expect(b.down(400)).toBe(true);
    expect(b.trials.count).toBe(1);
    expect(b.trials.mtMs[0]).toBe(300);
    // At exactly the gap, a click counts.
    const c = new FinderBlock(cfg);
    c.down(0);
    expect(c.down(ANTICIPATION_MS)).toBe(false);
    expect(c.trials.count).toBe(1);
  });

  it('long flicks are spread over the directions that fit the view, not piled at the pitch limits', () => {
    let long = 0;
    let atLimit = 0;
    const pitches = new Set<string>();
    for (let seed = 1; seed <= 60; seed++) {
      const b = new FinderBlock(blockConfig(seed, K));
      play(b, cfg.flicks);
      const tr = b.trials;
      for (let i = 0; i < tr.count; i++) {
        const d = Math.hypot(tr.targetYaw[i], tr.targetPitch[i]);
        if (d < 25) continue;
        long++;
        const r = tr.radius[i];
        const hi = viewPitchLimitDeg(r, FINDER_DISTANCE);
        const lo = minPitchDeg(r, FINDER_DISTANCE);
        if (Math.abs(tr.targetPitch[i] - hi) < 1e-9 || Math.abs(tr.targetPitch[i] - lo) < 1e-9) atLimit++;
        pitches.add(tr.targetPitch[i].toFixed(9));
      }
    }
    expect(long).toBeGreaterThan(100);
    expect(atLimit).toBe(0);
    expect(pitches.size).toBe(long);
  });

  it('pinned: seed 1 shows these first targets, and this scripted block scores this throughput', () => {
    const b = new FinderBlock(blockConfig(1, 0.02));
    const seen: number[][] = [];
    // Click the centre, read the target, land 0.1 deg past it at 250 ms, click; the next centre.
    let t = 0;
    for (let i = 0; i < 20; i++) {
      aimAt(b, (t += 50));
      b.down((t += 10));
      const a = angles(b);
      if (i < 4) seen.push([+a.yaw.toFixed(6), +a.pitch.toFixed(6), b.targets()[0].r]);
      aimAt(b, t + 200, 0.1 * ((i % 5) - 2));
      b.down((t += 250 + 10 * i));
    }
    expect(seen).toEqual(PINNED_TARGETS);
    expect(scoredThroughput(b.trials, 4)).toBeCloseTo(PINNED_THROUGHPUT, 9);
  });

  it('target sizes are small enough that a 3 deg flick from the centre edge still needs a move', () => {
    const centre = angularRadiusDeg(CENTRE_RADIUS, FINDER_DISTANCE);
    for (const r of TARGET_RADII) expect(FLICK_MIN_DEG - centre).toBeGreaterThan(angularRadiusDeg(r, FINDER_DISTANCE));
  });
});

describe('finder endpoint measure', () => {
  it('distance from the start aim, error along the flick axis, overshoot positive', () => {
    const out = { distanceDeg: 0, errDeg: 0 };
    measureFlick(0, 0, 3, 4, 3.6, 4.8, out);
    expect(out.distanceDeg).toBeCloseTo(5, 12);
    expect(out.errDeg).toBeCloseTo(1, 12);
    measureFlick(0, 0, 3, 4, 3 - 0.8, 4 + 0.6, out);
    expect(out.errDeg).toBeCloseTo(0, 12);
  });

  it('wraps yaw, so a hit after a full turn is not 360 deg off', () => {
    expect(wrapDeg(359)).toBeCloseTo(-1, 12);
    expect(wrapDeg(-540)).toBeCloseTo(-180, 12);
    const out = { distanceDeg: 0, errDeg: 0 };
    measureFlick(0, 0, 10, 0, 370.5, 0, out);
    expect(out.distanceDeg).toBeCloseTo(10, 12);
    expect(out.errDeg).toBeCloseTo(0.5, 12);
    measureFlick(720, 0, 10, 0, 10.5, 0, out);
    expect(out.distanceDeg).toBeCloseTo(10, 12);
    expect(out.errDeg).toBeCloseTo(0.5, 12);
  });
});
