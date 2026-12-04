import { describe, expect, it } from 'vitest';
import { DRILL_IDS, LogWriter, RULES_VERSION, anglesTo, type Aim } from '../sim';
import { angularRadiusDeg, minPitchDeg, viewPitchLimitDeg, viewYawLimitDeg } from '../sim/params';
import {
  BLOCK_CAP_MS,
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

const K = 0.01;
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
        aimAt(b, (t += 10));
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

  it('target sizes are small enough that a 3 deg flick from the centre edge still needs a move', () => {
    const centre = angularRadiusDeg(CENTRE_RADIUS, FINDER_DISTANCE);
    for (const r of TARGET_RADII) expect(FLICK_MIN_DEG - centre).toBeGreaterThan(angularRadiusDeg(r, FINDER_DISTANCE));
  });
});
