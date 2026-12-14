import { describe, expect, it } from 'vitest';
import { aimDir, anglesTo, rayHitsSphere } from '../math';
import { resolveParams } from '../params';
import { Run } from '../run';
import type { Aim, DrillId, RunConfig, Target, Vec3 } from '../types';

/** Every MISS_EVERY-th click is aimed OFF_DEG off its target: about 85.7% of clicks hit. */
const MISS_EVERY = 7;
const OFF_DEG = 3;

/**
 * Milliseconds between clicks, one target each, at a pace an average player keeps (the e2e honest
 * script, e2e/scripts.ts, averages 255, 660 and 540 ms: a good player). The oldest live target is
 * taken first, so a target waits about `live` gaps: gridshot 3 × 400 = 1200 ms, precision
 * 6 × 600 = 3600 ms, flicks 700 ms, each well inside its knockout lifetime.
 */
const GAP_MS = { gridshot: 400, flicks: 700, precision: 600 } as const;

/** Tracking: on target but for one TRACK_OFF_MS slip every TRACK_CYCLE_MS (85% on), aim set every 8 ms. */
const TRACK_CYCLE_MS = 4000;
const TRACK_OFF_MS = 600;
const TRACK_MOVE_MS = 8;
/** How far off the slip aims: well clear of the tracking target's 2 deg angular radius. */
const TRACK_SLIP_DEG = 6;

/** Health a player must still have at the cap with nothing incoming, so landed attacks decide rounds. */
const SURVIVE_HEALTH = 20;

const koCfg = (drill: DrillId, durationMs: number): RunConfig => ({
  drill,
  seed: 5,
  durationMs,
  degPerCount: 0.022,
  params: resolveParams(drill),
  arcade: { v: 1, win: 'knockout', slot: 0, roster: 2 },
});

/** Turns the aim onto (yaw, pitch) at t in whole counts, as perfectRun does (src/account/testing.ts). */
function aimAt(run: Run, t: number, yaw: number, pitch: number): void {
  const k = run.cfg.degPerCount;
  const sign = run.arcade?.mirrored() ? -1 : 1;
  run.move(t, sign * Math.round(-(yaw - run.aim.yaw) / k), Math.round(-(pitch - run.aim.pitch) / k));
}

/** The oldest live target: ids rise with every spawn. */
const oldest = (list: readonly Target[]): Target => list.reduce((a, b) => (b.id < a.id ? b : a));

/** OFF_DEG off target `tg`, on the first side (up, down, left, right) that misses every live target. */
function offAim(list: readonly Target[], tg: Target): Aim {
  const c = anglesTo(tg.x, tg.y, tg.z);
  const dir: Vec3 = { x: 0, y: 0, z: 0 };
  for (const [dy, dp] of [[0, OFF_DEG], [0, -OFF_DEG], [OFF_DEG, 0], [-OFF_DEG, 0]]) {
    const a = { yaw: c.yaw + dy, pitch: c.pitch + dp };
    aimDir(a, dir);
    if (list.every((x) => !rayHitsSphere(dir, x))) return a;
  }
  throw new Error('no clear side to miss on');
}

/** A clicking drill: one click every gap on the oldest target, every MISS_EVERY-th aimed off. */
function clickRun(cfg: RunConfig, gapMs: number): Run {
  const run = new Run(cfg);
  for (let i = 1; ; i++) {
    const t = i * gapMs;
    if (t >= cfg.durationMs) break;
    run.advance(t);
    if (run.finished) break;
    const list = run.targets();
    const tg = oldest(list);
    const a = i % MISS_EVERY === 0 ? offAim(list, tg) : anglesTo(tg.x, tg.y, tg.z);
    aimAt(run, t, a.yaw, a.pitch);
    run.down(t);
  }
  run.advance(cfg.durationMs);
  return run;
}

/** Tracking: on the target every TRACK_MOVE_MS, but for the last TRACK_OFF_MS of every TRACK_CYCLE_MS. */
function trackRun(cfg: RunConfig): Run {
  const run = new Run(cfg);
  for (let t = TRACK_MOVE_MS; t < cfg.durationMs; t += TRACK_MOVE_MS) {
    run.advance(t);
    if (run.finished) break;
    const tg = run.targets()[0];
    const a = anglesTo(tg.x, tg.y, tg.z);
    const slip = t % TRACK_CYCLE_MS >= TRACK_CYCLE_MS - TRACK_OFF_MS;
    aimAt(run, t, a.yaw, a.pitch + (slip ? TRACK_SLIP_DEG : 0));
  }
  run.advance(cfg.durationMs);
  return run;
}

/** The scripted player's run of `drill` in a knockout of `durationMs` with nothing incoming. */
function scriptedKnockout(drill: 'gridshot' | 'flicks' | 'precision' | 'tracking', durationMs: number): Run {
  const cfg = koCfg(drill, durationMs);
  return drill === 'tracking' ? trackRun(cfg) : clickRun(cfg, GAP_MS[drill]);
}

describe('arcade tuning', () => {
  it("an 85%-accuracy scripted player with nothing incoming survives a knockout round's cap", () => {
    for (const durationMs of [90000, 120000]) {
      for (const drill of ['gridshot', 'flicks', 'precision', 'tracking'] as const) {
        const run = scriptedKnockout(drill, durationMs);
        const r = run.result();
        const a = run.arcade!;
        const at = `${drill} ${durationMs / 1000} s`;
        // The script plays as it says: about 85%.
        if (drill === 'tracking') expect(r.onTargetPct!, at).toBeGreaterThan(84);
        else expect(r.accuracy, at).toBeGreaterThan(0.8);
        expect(a.over, at).toBe(false);
        expect(r.endedAtMs, at).toBe(durationMs);
        expect(a.health, at).toBeGreaterThanOrEqual(SURVIVE_HEALTH);
      }
    }
  });
});
