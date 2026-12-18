import { describe, expect, it } from 'vitest';
import { DRILL_IDS, LogWriter, RULES_VERSION, anglesTo, type Aim } from '../sim';
import { angularRadiusDeg, minPitchDeg, viewPitchLimitDeg, viewYawLimitDeg } from '../sim/params';
import {
  ANTICIPATION_MS,
  RETURN_MOVE_MIN_DEG,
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
import { RETURN_WEIGHT, blockThroughput, scoredThroughput } from './trials';

const K = 0.01;

// Pinned under FINDER_RULES 2: change these only with a FINDER_RULES bump.
const PINNED_TARGETS: number[][] = [
  [5.439335, 1.857447, 0.15],
  [-13.732552, 1.685197, 0.4],
  [-1.580597, 5.15295, 0.4],
  [-5.61291, 16.595725, 0.25],
];
const PINNED_FLICKS = 11.360678461769139;
const PINNED_RETURNS = 28.7982955496574;
const PINNED_THROUGHPUT = 16.591963588136082;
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

/**
 * Plays `count` flicks: click the centre (the return from the flick before, 160 ms after its click),
 * move onto the outer target (plus `off`), click. `home` adds the return from the last one.
 */
function play(b: FinderBlock, count: number, off: (i: number) => number = () => 0, w?: LogWriter<BlockConfig>, t0 = 0, home = false): number {
  let t = t0;
  for (let i = 0; i < count; i++) {
    aimAt(b, (t += 150), 0, w);
    expect(click(b, (t += 10), w)).toBe(true);
    aimAt(b, (t += 200), off(i), w);
    click(b, (t += 100), w);
  }
  if (home) {
    aimAt(b, (t += 150), 0, w);
    click(b, (t += 10), w);
  }
  return t;
}

describe('finder block', () => {
  it('is not a drill: no drill id, rules unchanged', () => {
    expect(DRILL_IDS).toEqual(['gridshot', 'flicks', 'precision', 'tracking', 'clusters', 'switchtrack', 'switchflick']);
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
      for (let i = 0; i <= cfg.flicks; i++) {
        aimAt(b, (t += 150));
        expect(b.down((t += 10))).toBe(true);
        if (i === cfg.flicks) break;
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
        expect(angles(b).yaw).toBeCloseTo(0, 12);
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

  it('ends after its flicks on the return from the last one, and ignores input after', () => {
    const b = new FinderBlock(cfg);
    const last = play(b, cfg.flicks);
    // Every flick is done; the centre is back up and the block waits for the last return.
    expect(b.trials.count).toBe(cfg.flicks);
    expect(b.returns.count).toBe(cfg.flicks - 1);
    // The counter is still one short: it reaches the total only on the click that ends the block.
    expect(b.liveScore()).toBe(cfg.flicks - 1);
    expect(b.liveShots()).toBe(cfg.flicks);
    expect(b.finished).toBe(false);
    expect(b.result().complete).toBe(false);
    expect(angles(b).yaw).toBeCloseTo(0, 12);
    aimAt(b, last + 150);
    const t = last + 160;
    expect(b.down(t)).toBe(true);
    expect(b.finished).toBe(true);
    expect(b.returns.count).toBe(cfg.flicks);
    expect(b.liveScore()).toBe(cfg.flicks);
    const r = b.result();
    expect(r).toEqual({ kind: 'finder-block', flicks: cfg.flicks, hits: cfg.flicks, complete: true, endedAtMs: t });
    b.move(t + 10, 500, 0);
    expect(b.down(t + 200)).toBe(false);
    expect(b.trials.count).toBe(cfg.flicks);
    expect(b.returns.count).toBe(cfg.flicks);
  });

  it('the click after a flick ends its return, a miss too: timed from the flick click, measured from that aim to the centre', () => {
    const b = new FinderBlock(cfg);
    aimAt(b, 10);
    b.down(20);
    const a = angles(b);
    aimAt(b, 300, 0.2);
    expect(b.down(400)).toBe(true);
    const from = { ...b.aim };
    expect(b.returns.count).toBe(0);
    // The flick is done but not counted until its return is.
    expect(b.liveScore()).toBe(0);
    // Back to the centre, 0.5 deg past it along the way home: a hit on the 1 deg centre.
    aimAt(b, 600, 0.5);
    expect(b.down(650)).toBe(true);
    const rt = b.returns;
    expect(rt.count).toBe(1);
    expect(rt.spawnT[0]).toBe(400);
    expect(rt.clickT[0]).toBe(650);
    expect(rt.mtMs[0]).toBe(250);
    expect(rt.distanceDeg[0]).toBeCloseTo(Math.hypot(from.yaw, from.pitch), 9);
    expect(rt.distanceDeg[0]).toBeCloseTo(Math.hypot(a.yaw, a.pitch) + 0.2, 1);
    expect(rt.errDeg[0]).toBeCloseTo(0.5, 1);
    expect(rt.hit[0]).toBe(1);
    expect(rt.fromYaw[0]).toBe(from.yaw);
    expect(rt.targetYaw[0]).toBe(0);
    expect(rt.radius[0]).toBe(CENTRE_RADIUS);
    // The hit showed the next target; the counter moves with the return, the shots and hits are the outward ones.
    expect(b.outerShown).toBe(true);
    expect(b.liveScore()).toBe(1);
    expect(b.liveShots()).toBe(1);
    expect(b.liveHits()).toBe(1);
    // A missed return is a return too, with its error; the centre stays until it is hit.
    aimAt(b, 900);
    b.down(1000);
    aimAt(b, 1200, 3);
    expect(b.down(1300)).toBe(false);
    expect(rt.count).toBe(2);
    expect(rt.hit[1]).toBe(0);
    expect(rt.errDeg[1]).toBeCloseTo(3, 1);
    expect(rt.mtMs[1]).toBe(300);
    expect(b.down(1500)).toBe(false);
    expect(rt.count).toBe(2);
    expect(b.outerShown).toBe(false);
    aimAt(b, 1600);
    expect(b.down(1700)).toBe(true);
    expect(rt.count).toBe(2);
    expect(b.outerShown).toBe(true);
  });

  it('ignores a click sooner than a movement after a flick click; the return keeps running', () => {
    const b = new FinderBlock(cfg);
    aimAt(b, 10);
    b.down(20);
    aimAt(b, 300);
    expect(b.down(400)).toBe(true);
    // A double click on the outer target, and a jump home faster than anyone moves.
    expect(b.down(480)).toBe(false);
    aimAt(b, 500);
    expect(b.down(400 + ANTICIPATION_MS - 0.001)).toBe(false);
    expect(b.returns.count).toBe(0);
    expect(b.outerShown).toBe(false);
    expect(b.down(400 + ANTICIPATION_MS)).toBe(true);
    expect(b.returns.count).toBe(1);
    expect(b.returns.mtMs[0]).toBe(ANTICIPATION_MS);
    expect(b.outerShown).toBe(true);
  });

  it('a click with the aim still on the flick\'s target is no return, however late, and the return starts again at it: its time and its aim', () => {
    const b = new FinderBlock(cfg);
    aimAt(b, 10);
    b.down(20);
    const outer = angles(b);
    aimAt(b, 300);
    expect(b.down(400)).toBe(true);
    // Well past the anticipation limit, the aim where the flick left it: no return, the centre stays up.
    expect(b.down(400 + ANTICIPATION_MS + 70)).toBe(false);
    expect(b.down(900)).toBe(false);
    expect(b.returns.count).toBe(0);
    expect(b.outerShown).toBe(false);
    expect(b.liveShots()).toBe(1);
    // The return is timed from the last of those clicks, not from the flick's: the wait is not movement time.
    aimAt(b, 1000);
    expect(b.down(1100)).toBe(true);
    expect(b.returns.count).toBe(1);
    expect(b.returns.spawnT[0]).toBe(900);
    expect(b.returns.mtMs[0]).toBe(200);
    expect(b.returns.hit[0]).toBe(1);
    // A missed flick 3 deg past its target, then a second try that lands where the target was: no return either.
    const second = angles(b);
    const far = Math.hypot(second.yaw, second.pitch);
    aimAt(b, 1400, 3);
    expect(b.down(1500)).toBe(false);
    expect(b.trials.count).toBe(2);
    const k = b.cfg.degPerCount;
    b.move(1600, Math.round(-(second.yaw - b.aim.yaw) / k), Math.round(-(second.pitch - b.aim.pitch) / k));
    expect(b.down(1700)).toBe(false);
    expect(b.returns.count).toBe(1);
    // Half-way home, off that target and off the centre, is a missed return: from the second try, in time and in distance.
    b.move(1800, Math.round(-(second.yaw / 2 - b.aim.yaw) / k), Math.round(-(second.pitch / 2 - b.aim.pitch) / k));
    expect(b.down(1900)).toBe(false);
    expect(b.returns.count).toBe(2);
    expect(b.returns.hit[1]).toBe(0);
    expect(b.returns.spawnT[1]).toBe(1700);
    expect(b.returns.mtMs[1]).toBe(200);
    expect(b.returns.distanceDeg[1]).toBeCloseTo(far, 1);
    expect(b.returns.distanceDeg[1]).toBeLessThan(far + 0.1);
    expect(b.returns.errDeg[1]).toBeCloseTo(-far / 2, 1);
    expect(Math.hypot(outer.yaw, outer.pitch)).toBeGreaterThan(2.7);
  });

  it('twenty clicks on the spot after a flick add nothing to its return', () => {
    const b = new FinderBlock(cfg);
    aimAt(b, 10);
    b.down(20);
    aimAt(b, 300);
    expect(b.down(400)).toBe(true);
    for (let i = 1; i <= 20; i++) expect(b.down(400 + 150 * i)).toBe(false);
    expect(b.returns.count).toBe(0);
    aimAt(b, 3500);
    expect(b.down(3700)).toBe(true);
    expect(b.returns.count).toBe(1);
    expect(b.returns.spawnT[0]).toBe(3400);
    expect(b.returns.mtMs[0]).toBe(300);
  });

  it('a click with the aim not moved from a missed flick\'s click is no return either: a slow double click off the target', () => {
    const b = new FinderBlock(cfg);
    aimAt(b, 10);
    b.down(20);
    const tg = angles(b);
    const far = Math.hypot(tg.yaw, tg.pitch);
    const k = b.cfg.degPerCount;
    // Counts that move the aim `deg` straight toward the centre.
    const home = (t: number, deg: number) => {
      const d = Math.hypot(b.aim.yaw, b.aim.pitch);
      b.move(t, Math.round(((b.aim.yaw / d) * deg) / k), Math.round(((b.aim.pitch / d) * deg) / k));
    };
    // A miss 4 deg past the target, clear of it (the largest target is 1.6 deg in radius).
    aimAt(b, 300, 4);
    expect(b.down(400)).toBe(false);
    expect(b.trials.count).toBe(1);
    // The same aim 200 ms later, then 0.3 deg nearer home 200 ms after that: not moved, no return.
    expect(b.down(600)).toBe(false);
    home(700, 0.3);
    expect(b.down(800)).toBe(false);
    expect(RETURN_MOVE_MIN_DEG).toBe(0.5);
    // 0.45 deg from the last of them: still not moved (each ignored click is the new start).
    home(900, 0.45);
    expect(b.down(1000)).toBe(false);
    expect(b.returns.count).toBe(0);
    expect(b.outerShown).toBe(false);
    // A click on the centre sooner than a movement after the last ignored click is ignored like one after the flick's.
    const at = { ...b.aim };
    b.move(1050, Math.round(b.aim.yaw / k), Math.round(b.aim.pitch / k));
    expect(b.down(1000 + ANTICIPATION_MS - 1)).toBe(false);
    expect(b.returns.count).toBe(0);
    b.move(1140, Math.round(-at.yaw / k), Math.round(-at.pitch / k));
    // 0.6 deg from the last ignored click is a move: off both targets, a missed return from that click and that aim.
    home(1200, 0.6);
    expect(b.down(1300)).toBe(false);
    expect(b.returns.count).toBe(1);
    expect(b.returns.hit[0]).toBe(0);
    expect(b.returns.spawnT[0]).toBe(1000);
    expect(b.returns.mtMs[0]).toBe(300);
    expect(b.returns.fromYaw[0]).toBeCloseTo(at.yaw, 9);
    expect(b.returns.fromPitch[0]).toBeCloseTo(at.pitch, 9);
    expect(b.returns.distanceDeg[0]).toBeCloseTo(far + 4 - 0.75, 1);
    expect(b.returns.errDeg[0]).toBeCloseTo(-(far + 4 - 0.75 - 0.6), 1);
  });

  it('stops at its time cap, incomplete', () => {
    expect(cfg.durationMs).toBe(BLOCK_CAP_MS);
    const b = new FinderBlock({ ...cfg, durationMs: 1000 });
    play(b, 2);
    b.advance(1000);
    expect(b.finished).toBe(true);
    expect(b.result()).toMatchObject({ flicks: 2, complete: false, endedAtMs: 1000 });
    // All the flicks but not the last return: still incomplete.
    const c = new FinderBlock({ ...cfg, flicks: 2, unscored: 0, durationMs: 2000 });
    play(c, 2);
    c.advance(2000);
    expect(c.result()).toMatchObject({ flicks: 2, complete: false, endedAtMs: 2000 });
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
    // A warm-up counts its flicks as they are clicked.
    expect(w.liveScore()).toBe(60);
    w.advance(45000);
    expect(w.finished).toBe(true);
    expect(w.result()).toMatchObject({ kind: 'finder-warmup', flicks: 60, complete: true, endedAtMs: 45000 });
  });

  it('carries the finder rules version, not a drill rules version', () => {
    expect(FINDER_RULES).toBe(2);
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
    for (let i = 0; i <= 20; i++) {
      // The return lands 0.05 deg short or long of the centre, 180 to 240 ms after the flick's click.
      aimAt(b, t + 100, 0.05 * ((i % 3) - 1));
      b.down((t += 180 + 20 * (i % 4)));
      if (i === 20) break;
      const a = angles(b);
      if (i < 4) seen.push([+a.yaw.toFixed(6), +a.pitch.toFixed(6), b.targets()[0].r]);
      aimAt(b, t + 200, 0.1 * ((i % 5) - 2));
      b.down((t += 250 + 10 * i));
    }
    expect(b.finished).toBe(true);
    expect(seen).toEqual(PINNED_TARGETS);
    expect(scoredThroughput(b.trials, 4)).toBeCloseTo(PINNED_FLICKS, 9);
    expect(scoredThroughput(b.returns, 4)).toBeCloseTo(PINNED_RETURNS, 9);
    expect(blockThroughput(b, 4)).toBeCloseTo(PINNED_THROUGHPUT, 9);
    expect(RETURN_WEIGHT).toBe(0.3);
    expect(PINNED_THROUGHPUT).toBeCloseTo(0.7 * PINNED_FLICKS + 0.3 * PINNED_RETURNS, 12);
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
