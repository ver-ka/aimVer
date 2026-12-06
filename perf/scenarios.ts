import { runLengthMs } from '../src/game/setup';
import { BUILTIN_PRESETS, stepConfig, type Preset } from '../src/preset';
import { degPerCount } from '../src/sens';
import { anglesTo, resolveParams, Run, type DrillId, type RunConfig } from '../src/sim';
import { DEFAULT_SETTINGS, type Settings } from '../src/store';
import type { DriverPlan, Ev, ProbeRecord } from './driver';

// The spec's seven scenarios (A3), in its order. Each script is built here from a mirror Run with the
// page's seed and the default settings, as e2e/scripts.ts builds its scripts.

/** The page's seed in test mode (`seed=1`). */
const SEED = 1;
/** Degrees per count under the default settings: what the play pages use in test mode. */
const K = degPerCount(DEFAULT_SETTINGS.cm360, DEFAULT_SETTINGS.mice[0].dpi);
/** The single drills' countdown (`cd=500`): the clock starts this long after the session opens. */
const CD = 500;
/** A click follows its move by this much. */
const CLICK_AFTER_MS = 4;
/** Windows begin after this much play; the draw samples cover it and the windows. */
export const WARM_MS = 2000;
const WINDOW_MS = 6000;

/** What one scenario run recorded, for its state check. Page times (ms). */
export interface Measured {
  record: ProbeRecord;
  /** Window B as the counter ran it, or null without one. */
  b: { from: number; to: number } | null;
}

export interface Scenario {
  name: string;
  /** The page, in test mode. */
  path: string;
  /** Stored before the page loads, as withStart does. */
  settings: Settings;
  plan: DriverPlan;
  /** Window B follows window A (all but playlist-end). */
  windowB: boolean;
  /** Why the scenario did not reach its state, or null when it did. */
  check(m: Measured): string | null;
}

/** The single drills: the countdown start, so the clock starts a known time after the session opens. */
const COUNTDOWN: Settings = { ...DEFAULT_SETTINGS, start: 'countdown' };
const OUTLINED: Settings = {
  ...COUNTDOWN,
  display: { ...COUNTDOWN.display, target: { ...COUNTDOWN.display.target, outline: { ...COUNTDOWN.display.target.outline, on: true } } },
};

function drillConfig(drill: DrillId): RunConfig {
  return { drill, seed: SEED, durationMs: runLengthMs(drill, DEFAULT_SETTINGS.durationMs), degPerCount: K, params: resolveParams(drill) };
}

/** On `run` at t: a move onto its first listed target, then a click that hits it. */
function hit(run: Run, evs: Ev[], t: number): void {
  const tg = run.targets()[0];
  const want = anglesTo(tg.x, tg.y, tg.z);
  const dx = Math.round(-(want.yaw - run.aim.yaw) / K);
  const dy = Math.round(-(want.pitch - run.aim.pitch) / K);
  run.move(t, dx, dy);
  evs.push([t, 0, dx, dy]);
  run.down(t + CLICK_AFTER_MS);
  evs.push([t + CLICK_AFTER_MS, 1, 0, 0]);
}

/** Hits from `from`, one every `every` ms, `n` of them or until 100 ms before the run's end; checks that each hit. */
function hits(run: Run, from: number, every: number, n = Infinity, evs: Ev[] = []): Ev[] {
  const before = run.result().hits;
  let made = 0;
  for (let t = from; made < n && t < run.cfg.durationMs - 100 && !run.finished; t += every, made++) hit(run, evs, t);
  const got = run.result().hits - before;
  if (got !== made) throw new Error(`${run.cfg.drill}: the mirror hit ${got} of ${made}`);
  return evs;
}

/** `builtin-precision`, each step `ms` long when given (`ms=`). */
function precisionPlaylist(ms: number | null): Preset {
  const p = BUILTIN_PRESETS.find((x) => x.id === 'builtin-precision')!;
  return ms === null ? p : { ...p, steps: p.steps.map((s) => ({ ...s, durationMs: ms })) };
}

/** Each step's script: its first shot at the clock start (fired by the driver, so not in the script), then a hit every 500 ms. */
function playlistScripts(preset: Preset): Ev[][] {
  return preset.steps.map((_, i) => {
    const run = new Run(stepConfig(preset, i, SEED, K));
    run.down(0); // the first shot, straight ahead
    return hits(run, 500, 500);
  });
}

/** Samples in [from, to]. */
function within(m: Measured, from: number, to: number): number[] {
  const out: number[] = [];
  m.record.sampleT.forEach((t, i) => {
    if (t >= from && t <= to) out.push(i);
  });
  return out;
}

/** 50 visible targets (and, `withHulls`, 50 hulls) in every sample of windows A and B. */
function fiftyTargets(m: Measured, withHulls: boolean): string | null {
  const [a0, a1] = m.record.marks;
  for (const [label, from, to] of [['A', a0, a1], ['B', m.b!.from, m.b!.to]] as const) {
    const idx = within(m, from, to);
    if (idx.length === 0) return `no draw samples in window ${label}`;
    const bad = idx.find((i) => m.record.targets[i] !== 50 || (withHulls && m.record.hulls[i] !== 50));
    if (bad !== undefined) return `window ${label}: ${m.record.targets[bad]} targets and ${m.record.hulls[bad]} hulls at ${Math.round(m.record.sampleT[bad])}`;
  }
  return null;
}

const gridshot = drillConfig('gridshot');
const clusters = drillConfig('clusters');

/** Clusters: waves 1 and 2 cleared at a hit every 40 ms, the aim back to the centre, then wave 3, drift only. */
function clustersW3(): Ev[] {
  const run = new Run(clusters);
  const evs = hits(run, 200, 40, 100);
  if (run.targets().length !== 50) throw new Error(`clusters: ${run.targets().length} targets after waves 1 and 2`);
  // Back to straight ahead, so wave 3 and the static scene are in view as at the start.
  const back: [number, number] = [Math.round(run.aim.yaw / K), Math.round(run.aim.pitch / K)];
  run.move(4200, back[0], back[1]);
  evs.push([4200, 0, back[0], back[1]]);
  if (Math.abs(run.aim.yaw) > K || Math.abs(run.aim.pitch) > K) throw new Error('clusters: the aim did not come back to the centre');
  return evs;
}

/**
 * Window A in clusters: the last hit of wave 2 is at 4,164 ms and its ring fades by 4,284 ms
 * (a ring lives 120 ms); the aim is back at the centre at 4,200 ms. The warm-up then has 2 s of
 * wave 3 alone.
 */
const CLUSTERS_W3_AT = 4500 + WARM_MS;

const PAUSE_STEP_MS = 10000;
const PAUSE_MS = 14000;
const playlistPause = precisionPlaylist(PAUSE_STEP_MS);
const playlistEnd = precisionPlaylist(null);
const RESTART_EVERY_MS = 1500;

export const SCENARIOS: readonly Scenario[] = [
  {
    name: 'gridshot',
    path: `/play/gridshot?e2e=1&seed=${SEED}&cd=${CD}`,
    settings: COUNTDOWN,
    plan: { scripts: [[]], countdownMs: CD, restartEveryMs: 0, anchor: 'clock', windowAt: WARM_MS, windowMs: WINDOW_MS },
    windowB: true,
    check: () => null,
  },
  {
    name: 'gridshot-hits',
    path: `/play/gridshot?e2e=1&seed=${SEED}&cd=${CD}`,
    settings: COUNTDOWN,
    // From 1 s, so the first second has no ring live: its samples give `draws`.
    plan: { scripts: [hits(new Run(gridshot), 1000, 60)], countdownMs: CD, restartEveryMs: 0, anchor: 'clock', windowAt: WARM_MS, windowMs: WINDOW_MS },
    windowB: true,
    check(m) {
      const live = within(m, m.record.marks[0], m.record.marks[1]).some((i) => m.record.pops[i] > 0);
      return live ? null : 'no hit ring live in window A';
    },
  },
  {
    name: 'clusters-w3',
    path: `/play/clusters?e2e=1&seed=${SEED}&cd=${CD}`,
    settings: COUNTDOWN,
    plan: { scripts: [clustersW3()], countdownMs: CD, restartEveryMs: 0, anchor: 'clock', windowAt: CLUSTERS_W3_AT, windowMs: WINDOW_MS },
    windowB: true,
    check: (m) => fiftyTargets(m, false),
  },
  {
    name: 'clusters-w3-outlines',
    path: `/play/clusters?e2e=1&seed=${SEED}&cd=${CD}`,
    settings: OUTLINED,
    plan: { scripts: [clustersW3()], countdownMs: CD, restartEveryMs: 0, anchor: 'clock', windowAt: CLUSTERS_W3_AT, windowMs: WINDOW_MS },
    windowB: true,
    check: (m) => fiftyTargets(m, true),
  },
  {
    name: 'playlist-pause',
    path: `/play/custom/builtin-precision?e2e=1&seed=${SEED}&ms=${PAUSE_STEP_MS}&cd=${PAUSE_MS}`,
    settings: DEFAULT_SETTINGS,
    plan: { scripts: playlistScripts(playlistPause), countdownMs: null, restartEveryMs: 0, anchor: 'pause', windowAt: WARM_MS, windowMs: WINDOW_MS },
    windowB: true,
    check(m) {
      // the pause runs from step 1 letting go of the input to step 2 taking it
      const { closes, opens, marks } = m.record;
      const pauseFrom = closes[0];
      const pauseTo = opens.length > 1 ? opens[1] : Infinity;
      if (!(pauseFrom > 0)) return 'step 1 never ended';
      if (marks[0] < pauseFrom + WARM_MS) return `window A began ${Math.round(marks[0] - pauseFrom)} ms into the pause`;
      if (m.b!.to > pauseTo) return `window B ended ${Math.round(m.b!.to - pauseTo)} ms after the pause`;
      return null;
    },
  },
  {
    name: 'playlist-end',
    path: `/play/custom/builtin-precision?e2e=1&seed=${SEED}`,
    settings: DEFAULT_SETTINGS,
    // From 4 s before the final frame (the last step's clock start plus its length) to 2 s after it.
    plan: {
      scripts: playlistScripts(playlistEnd),
      countdownMs: null,
      restartEveryMs: 0,
      anchor: 'last clock',
      windowAt: playlistEnd.steps[playlistEnd.steps.length - 1].durationMs - 4000,
      windowMs: WINDOW_MS,
    },
    windowB: false,
    check(m) {
      const { closes, marks } = m.record;
      const last = closes[playlistEnd.steps.length - 1];
      if (!(last > 0)) return 'the last step never ended';
      return last > marks[0] && last < marks[1] ? null : 'the final frame lies outside window A';
    },
  },
  {
    name: 'restarts',
    path: `/play/clusters?e2e=1&seed=${SEED}&cd=${CD}`,
    settings: COUNTDOWN,
    // Restarts at 1.5 s, 3 s, ... after the opening; each window covers 8, the first at 750 ms into window A.
    plan: { scripts: [], countdownMs: CD, restartEveryMs: RESTART_EVERY_MS, anchor: 'open', windowAt: WARM_MS + 250, windowMs: 8 * RESTART_EVERY_MS },
    windowB: true,
    check(m) {
      const restarts = m.record.opens.slice(1);
      const inA = restarts.filter((t) => t >= m.record.marks[0] && t < m.record.marks[1]).length;
      const inB = restarts.filter((t) => t >= m.b!.from && t <= m.b!.to).length;
      return inA === 8 && inB === 8 ? null : `${inA} restarts in window A and ${inB} in window B, not 8 and 8`;
    },
  },
];
