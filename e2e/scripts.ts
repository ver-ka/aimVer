import { degPerCount } from '../src/sens';
import { EYE, LogWriter, Run, anglesTo, angularRadiusDeg, mulberry32, replay, trackingAim, type Aim, type RunConfig, type RunLog, type RunResult, type Target } from '../src/sim';
import { DEFAULT_SETTINGS } from '../src/store';

// Realistic scripted input for whole runs, built ahead of time from a local mirror of the run (same
// seed and sens): for screenshots and for seeding history with runs that have logs.

/** Degrees per count under the default settings: what the play pages use in test mode. */
export const K = degPerCount(DEFAULT_SETTINGS.cm360, DEFAULT_SETTINGS.mice[0].dpi);

/** kind 0 a move, 1 a click (button down), 5 a release (`EV_UP`, the switching drills' hold). */
export type Ev = [t: number, kind: 0 | 1 | 5, dx: number, dy: number];

function gauss(rand: () => number): number {
  return (rand() + rand() + rand() + rand() - 2) / 0.58;
}

/** Counts that bring `aim` onto the centre of `target` at k degrees per count. */
export function countsTo(aim: Aim, target: Target, k: number): [dx: number, dy: number] {
  const want = anglesTo(target.x, target.y, target.z);
  return [Math.round(-(want.yaw - aim.yaw) / k), Math.round(-(want.pitch - aim.pitch) / k)];
}

/** Counts that bring the mirror's aim to (yaw, pitch), applied to the mirror at t. */
export function moveTo(run: Run, evs: Ev[], t: number, yaw: number, pitch: number): void {
  const dx = Math.round(-(yaw - run.aim.yaw) / K);
  const dy = Math.round(-(pitch - run.aim.pitch) / K);
  run.move(t, dx, dy);
  evs.push([t, 0, dx, dy]);
}

/**
 * A clicking run: a target every so often, hit a little low-left of centre, sometimes overshot first.
 * Clusters takes the target nearest the aim, quicker than the others, with a pause as each new wave
 * appears, and stops when the run ends on its count.
 */
export function clickScript(cfg: RunConfig, salt = 0, pause: [at: number, ms: number] | null = null): { evs: Ev[]; score: number } {
  const { drill, durationMs: ms } = cfg;
  const rand = mulberry32(99 + salt);
  const run = new Run(cfg);
  const evs: Ev[] = [];
  const clusters = drill === 'clusters';
  const gap = drill === 'gridshot' ? [170, 170] : drill === 'precision' ? [380, 320] : clusters ? [210, 170] : [480, 360];
  const missP = drill === 'precision' ? 0.18 : clusters ? 0.08 : 0.12;
  let t = 300 + rand() * 200;
  // Slower in the middle of the run, faster near the end.
  let paused = false;
  while (t < ms - 120) {
    if (pause && !paused && t >= pause[0]) {
      // An idle stretch: no input at all.
      paused = true;
      t += pause[1];
      run.advance(t);
      continue;
    }
    const list = run.targets();
    if (list.length === 0 || run.finished) break;
    const tg = clusters ? nearest(run, list) : list[Math.floor(rand() * list.length)];
    const lastOfWave = clusters && list.length === 1;
    const c = anglesTo(tg.x, tg.y, tg.z);
    const rad = angularRadiusDeg(tg.r, Math.hypot(tg.x - EYE.x, tg.y - EYE.y, tg.z - EYE.z));
    if (rand() < missP) {
      // Overshoot along the flick, then correct.
      const fy = c.yaw - run.aim.yaw;
      const fp = c.pitch - run.aim.pitch;
      const len = Math.hypot(fy, fp) || 1;
      const over = rad * (1.25 + rand() * 1.4);
      moveTo(run, evs, t, c.yaw + (fy / len) * over, c.pitch + (fp / len) * over);
      run.down(t + 8);
      evs.push([t + 8, 1, 0, 0]);
      t += 110 + rand() * 120;
    }
    let ox = gauss(rand) * 0.4 - 0.12;
    let oy = gauss(rand) * 0.36 - 0.18;
    const m = Math.hypot(ox, oy);
    if (m > 0.85) {
      ox *= 0.85 / m;
      oy *= 0.85 / m;
    }
    // x right is yaw decreasing.
    moveTo(run, evs, t, c.yaw - ox * rad, c.pitch + oy * rad);
    run.down(t + 8);
    evs.push([t + 8, 1, 0, 0]);
    const phase = t / ms;
    const slow = clusters ? 1 : phase > 0.4 && phase < 0.6 ? 1.35 : phase > 0.8 ? 0.85 : 1;
    t += (gap[0] + rand() * gap[1]) * slow + (lastOfWave ? 260 + rand() * 200 : 0);
  }
  return { evs, score: run.result().score };
}

/** The listed target closest to the aim. */
function nearest(run: Run, list: readonly Target[]): Target {
  let best = list[0];
  let bestD = Infinity;
  for (const tg of list) {
    const c = anglesTo(tg.x, tg.y, tg.z);
    const d = Math.hypot(c.yaw - run.aim.yaw, c.pitch - run.aim.pitch);
    if (d < bestD) {
      bestD = d;
      best = tg;
    }
  }
  return best;
}

/** Tracking: follow the target with a short lag and a slow wandering drift that sometimes slips off. */
export function trackScript(cfg: RunConfig): { evs: Ev[]; score: number } {
  const ms = cfg.durationMs;
  const run = new Run(cfg);
  const evs: Ev[] = [];
  for (let t = 4; t < ms - 20; t += 8) {
    const a = trackingAim(cfg.seed, Math.max(0, t - 30), cfg.params);
    const dy = 1.15 * Math.sin(t / 610) + 0.95 * Math.sin(t / 1730 + 1.3) + 0.35 * Math.sin(t / 233);
    const dp = 0.6 * Math.sin(t / 940 + 0.4) + 0.25 * Math.sin(t / 310);
    moveTo(run, evs, t, a.yaw + dy, a.pitch + dp);
  }
  return { evs, score: run.result().score };
}

/**
 * The switching drills: press on the target nearest the aim and hold, staying on the nearest live target
 * (switch tracking: following it as it slides; switch flicking: dwelling on it until the hold time kills
 * it), flicking to the next as each dies, then release a moment before the run ends.
 */
export function holdScript(cfg: RunConfig): { evs: Ev[]; score: number } {
  const ms = cfg.durationMs;
  const run = new Run(cfg);
  const evs: Ev[] = [];
  let pressed = false;
  for (let t = 304; t < ms - 60; t += 8) {
    run.advance(t);
    const tg = nearest(run, run.targets());
    const c = anglesTo(tg.x, tg.y, tg.z);
    moveTo(run, evs, t, c.yaw, c.pitch);
    if (!pressed) {
      pressed = true;
      run.down(t + 1);
      evs.push([t + 1, 1, 0, 0]);
    }
  }
  run.up(ms - 50);
  evs.push([ms - 50, 5, 0, 0]);
  return { evs, score: run.result().score };
}

/** A realistic script for any step. */
export function scriptFor(cfg: RunConfig, salt = 0, pause: [number, number] | null = null): { evs: Ev[]; score: number } {
  return cfg.drill === 'tracking' ? trackScript(cfg) : cfg.drill === 'switchtrack' || cfg.drill === 'switchflick' ? holdScript(cfg) : clickScript(cfg, salt, pause);
}


/** The script with each time rounded to whole microseconds, as the microsecond run clock logs it (and the wire format needs). */
export function microEvs(evs: readonly Ev[]): Ev[] {
  return evs.map(([t, kind, dx, dy]): Ev => [Math.round(t * 1000) / 1000, kind, dx, dy]);
}

/** The log a run with this script records, and its result as the store would hold it. */
export function logOf(cfg: RunConfig, evs: readonly Ev[]): { log: RunLog; result: RunResult } {
  const w = new LogWriter(cfg);
  for (const [t, kind, dx, dy] of evs) {
    if (kind === 0) w.move(t, dx, dy);
    else if (kind === 5) w.up(t);
    else w.down(t);
  }
  const log = w.finish();
  return { log, result: replay(log) };
}
