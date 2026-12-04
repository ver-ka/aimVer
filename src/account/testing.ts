// Builders for tests only: run configs as the play page makes them, and logs of honest, perfect and
// noisy input. Every time they produce is on the microsecond grid, so encodeLog accepts each log.

import { K, logOf, microEvs, scriptFor, type Ev } from '../../e2e/scripts';
import { summaryOf } from '../game/setup';
import { degPerCount } from '../sens';
import { anglesTo, LogWriter, mulberry32, resolveParams, Run, type DrillId, type RunConfig, type RunLog, type RunResult } from '../sim';
import { activeMouse, DEFAULT_SETTINGS, type RunSummary } from '../store';

/** degPerCount of DEFAULT_SETTINGS, params: resolveParams(drill), as the play page builds it. */
export function runCfg(drill: DrillId, durationMs: number, seed: number): RunConfig {
  return {
    drill,
    seed,
    durationMs,
    degPerCount: degPerCount(DEFAULT_SETTINGS.cm360, activeMouse(DEFAULT_SETTINGS).dpi),
    params: resolveParams(drill),
  };
}

/** summaryOf under DEFAULT_SETTINGS (raw input) with a random UUID, then `over`. */
export function summaryFor(run: { log: RunLog; result: RunResult }, over: Partial<RunSummary> = {}): RunSummary {
  const { cfg } = run.log;
  return { ...summaryOf(run.result, cfg.seed, DEFAULT_SETTINGS, true, crypto.randomUUID(), new Date().toISOString(), cfg.params), ...over };
}

/** One move onto the first listed target then a click, every gapMs, from a mirror Run (the pattern of e2e/helpers.ts firstStepHits). */
export function perfectRun(cfg: RunConfig, gapMs: number): { log: RunLog; result: RunResult } {
  const run = new Run(cfg);
  const k = cfg.degPerCount;
  const evs: Ev[] = [];
  for (let i = 1; ; i++) {
    const t = Math.round(i * gapMs * 1000) / 1000;
    if (t >= cfg.durationMs) break;
    run.advance(t);
    if (run.finished) break;
    const tg = run.targets()[0];
    if (!tg) continue; // between targets (flicks)
    const want = anglesTo(tg.x, tg.y, tg.z);
    const dx = Math.round(-(want.yaw - run.aim.yaw) / k);
    const dy = Math.round(-(want.pitch - run.aim.pitch) / k);
    run.move(t, dx, dy);
    run.down(t);
    evs.push([t, 0, dx, dy], [t, 1, 0, 0]);
  }
  return logOf(cfg, evs);
}

/**
 * Each move of a script split into 3 to 6 unequal moves over the end of the time since the previous
 * event, landing where the move did; times and counts both unevenly spaced. Clicks and the aim at each
 * click are unchanged.
 */
function splitMoves(evs: readonly Ev[], rand: () => number): Ev[] {
  const out: Ev[] = [];
  let prev = 0;
  for (const ev of evs) {
    const [t, kind, dx, dy] = ev;
    if (kind === 1) {
      out.push(ev);
      prev = t;
      continue;
    }
    const parts = 3 + Math.floor(rand() * 4);
    const weights = Array.from({ length: parts }, () => 0.4 + rand());
    const sum = weights.reduce((a, b) => a + b, 0);
    const span = (t - prev) * (0.35 + rand() * 0.4);
    let at = 0;
    let doneX = 0;
    let doneY = 0;
    for (let j = 0; j < parts; j++) {
      at += weights[j] / sum;
      const frac = j === parts - 1 ? 1 : at;
      const x = Math.round(dx * frac);
      const y = Math.round(dy * frac);
      out.push([j === parts - 1 ? t : t - span * (1 - frac), 0, x - doneX, y - doneY]);
      doneX = x;
      doneY = y;
    }
    prev = t;
  }
  return out;
}

/**
 * An honest run: e2e/scripts.ts scriptFor (a mirror Run, gaussian aim offsets, overshoots that miss),
 * each flick split into 3 to 6 unequal moves, on the microsecond grid. Tracking follows trackingAim
 * with drift and is not split. `seed` varies the clicking script. `cfg` must aim under the default
 * settings (runCfg), as the script does.
 */
export function humanRun(cfg: RunConfig, seed = 1): { log: RunLog; result: RunResult } {
  if (cfg.degPerCount !== K) throw new Error('humanRun: cfg.degPerCount must be that of DEFAULT_SETTINGS (use runCfg)');
  const { evs } = scriptFor(cfg, seed);
  return logOf(cfg, microEvs(cfg.drill === 'tracking' ? evs : splitMoves(evs, mulberry32(seed))));
}

/** Moves of up to ±3 counts every 1e6 / hz microseconds for `ms`, and `clicks` clicks spread evenly, for size tests. */
export function mouseNoise(hz: number, ms: number, clicks: number): RunLog {
  const rand = mulberry32(hz);
  const count = (): number => Math.floor(rand() * 7) - 3;
  const w = new LogWriter(runCfg('gridshot', ms, 1), Math.ceil((ms * hz) / 1000) + clicks);
  let done = 0;
  for (let i = 0; ; i++) {
    const us = Math.round((i * 1e6) / hz);
    if (us >= ms * 1000) break;
    const t = us / 1000;
    w.move(t, count(), count());
    while (done < clicks && ((done + 0.5) * ms) / clicks <= t) {
      w.down(t);
      done++;
    }
  }
  return w.finish();
}
