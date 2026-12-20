import type { RunSound } from '../audio/sfx';
import type { InputSink, InputSource } from '../input';
import type { Arena } from '../render/arena';
import {
  aimDir,
  isSwitchDrill,
  LogWriter,
  normCounts,
  rayHitsSphere,
  resolveParams,
  resolveVariant,
  Run,
  turnAim,
  type Aim,
  type ClustersParams,
  type RunConfig,
  type RunLog,
  type RunResult,
  type Target,
  type Vec3,
} from '../sim';
import type { Arcade } from '../sim/arcade/layer';
import type { Incoming } from '../sim/arcade/types';
import { ARCADE_TARGETS_MAX, LOG_POOL, packable } from '../sim/log';
import type { StartMode } from '../store';
import { createArcadeCues } from './arcadeCues';
import { FOG_ATTACK_FAR, FOG_ATTACK_NEAR, visualsWatcher } from './arcadeVisuals';
import type { FrameStats } from './frames';
import { scoresPoints } from './setup';
import { createStreak } from './streak';
import { createTrackTicks } from './trackTicks';

/** How a task's session ends: its result and log (`C` its config), or aborted. */
export type TaskEnd<R, C> = { kind: 'finished'; result: R; log: RunLog<C>; raw: boolean } | { kind: 'aborted' };

export type SessionEnd = TaskEnd<RunResult, RunConfig>;

/** What any task's session needs: input, arena, sound, the waiting cue, and the clock. */
export interface TaskDeps {
  input: InputSource;
  arena: Arena;
  /** Read at each hit, so sound that finishes loading mid-run is used. */
  sfx: RunSound | null;
  /**
   * `cue` shows the waiting state: the countdown's seconds, or nothing under first shot; `data-waiting` names the start while it waits; `note` shows the session's
   * `note` beside it. Both are empty once the clock runs.
   */
  hud: { cue?: HTMLElement; note?: HTMLElement };
  /** performance.now, the clock event.timeStamp uses. */
  now(): number;
  /** `cb` gets the frame's timestamp, as requestAnimationFrame passes it. */
  raf(cb: (t: number) => void): number;
  cancelRaf(id: number): void;
  /** Reset when a session opens, then fed each frame's timestamp and work. */
  frames?: FrameStats;
}

export interface SessionDeps extends TaskDeps {
  hud: { time: HTMLElement; primary: HTMLElement; secondary: HTMLElement; cue?: HTMLElement; note?: HTMLElement };
}

/**
 * What a session drives: a drill's Run, or another simulation with the same members (the sens
 * finder's block). It must be a deterministic function of its config and the events given, and its
 * per-event and per-frame members must not allocate.
 */
export interface Task<R> {
  readonly aim: Aim;
  readonly finished: boolean;
  targets(): readonly Target[];
  move(t: number, dx: number, dy: number): void;
  /** True on a hit. */
  down(t: number): boolean;
  advance(t: number): void;
  /** Shots so far; with it, a click that raised it without a hit was a miss. */
  liveShots?(): number;
  /** Whether the aim is on the target now (tracking); with it, the session plays tracking ticks. */
  liveOnTarget?(): boolean;
  /** Called once, when the task has finished. */
  result(): R;
}

/** The numbers a task shows while it runs, written straight into its own HUD elements. */
export interface TaskHud {
  /** The starting numbers, written when the session opens (whatever a previous session left). */
  reset(): void;
  /** Each frame at run time `t`, and once at the end at the result's end time. Must not allocate. */
  write(t: number): void;
}

/** The part of a task's config the session reads. */
export interface TaskConfig {
  /** The planned end: an event at or after it finishes the task (see startTask). */
  durationMs: number;
  degPerCount: number;
  /** A drill's twists (RunConfig.variant); the session reads only `mirror`, for the waiting view. */
  variant?: RunConfig['variant'];
}

export interface Session {
  /** Stops without calling onEnd and releases the lock, unless `keepLock` or the session was started with keepLock. */
  abort(keepLock?: boolean): void;
  /**
   * Switching drills: while the button is held (a press the session logged, not yet released), logs and
   * applies a release at `ts` (deps.now()'s clock, default now), as a pointerup would. The session
   * calls it itself on lock loss, window blur and a hidden tab; a page calls it when it pauses a run
   * it keeps. Nothing when not held, on any other drill or task, or at or past the run's planned end.
   */
  release(ts?: number): void;
  /** The arcade run's control, set exactly when the run's config has `arcade`; null otherwise. */
  readonly arcade: ArcadeControl | null;
}

/**
 * An arcade run's events from outside the frame loop (the room's link calls them). Each logs at once,
 * at the run time of the call (never before anything already logged or any frame's advance), then
 * applies the same event to the run: both or neither, never waiting for a frame. Each is ignored
 * before the clock starts (the countdown), once the run has finished, at or past its planned end
 * (the next frame ends it), and after the session ended.
 */
export interface ArcadeControl {
  /** The run's arcade layer, live: read it, never call it. */
  readonly state: Arcade;
  /**
   * An attack row aimed at this player arrived. Dropped unless the log can carry it exactly (see
   * packable) and `from` is another roster slot, and dropped when its seq is not above the last one
   * logged from that sender (a row fetched again). A kind the drill has no use for is still logged.
   */
  incoming(a: Incoming): void;
  /**
   * Sends go to roster slot `slot` from now: another roster slot than this player's, not the current
   * target. Ignored once ARCADE_TARGETS_MAX changes are logged (badShape would void the run).
   */
  target(slot: number): void;
  /** Last standing (knockout only): logs the stop, plays the win cue and ends the session as finished, at once. */
  stop(): void;
  /**
   * The run time now, never behind anything logged or any frame's advance; -1 before the clock starts
   * (the countdown, or a first shot not yet taken) and once the session has ended. Reads only: it
   * starts no clock and logs nothing.
   */
  now(): number;
}

/** When the run clock starts: at the call (`now`), or after free aim, on the first click or a countdown. */
export type StartOn = 'now' | StartMode;

/** The countdown before a run, 3, 2, 1. */
export const START_COUNTDOWN_MS = 3000;

/**
 * `first shot`, right after the lock: clicks this soon after the session opens are ignored (not
 * logged), so a double click on the start overlay does not fire the first shot at once.
 */
export const FIRST_SHOT_GUARD_MS = 200;

export interface SessionOptions {
  /** Leave the pointer lock held at the end and on abort. */
  keepLock?: boolean;
  /** False when the lock was taken before an earlier session: no stale first sample to drop. */
  freshLock?: boolean;
  /** Default `now`. */
  start?: StartOn;
  /** Countdown length for `countdown` (browser tests shorten it). */
  countdownMs?: number;
  /** Shown in `hud.note` while waiting (a playlist names its next step); default none. */
  note?: string;
  /**
   * Run time is Math.round(t * 1000) / 1000 (whole microseconds) before it is logged or applied, so
   * the log fits the wire format (src/account/wire.ts) exactly. Default false.
   */
  microClock?: boolean;
  /**
   * Called with the hit streak (hits since the last miss) when the session opens and whenever it
   * changes, from the frame loop. Only a session given it does the counting: a run without it does
   * no extra work in its frames.
   */
  onStreak?: (streak: number) => void;
  /**
   * A room run's fixed start: a `deps.now()` instant at which the clock starts. It implies the `countdown` start ending at
   * `startAt`, whatever `start` and `countdownMs` say; the cue shows only 3, 2, 1 and is empty before. A `startAt` already past
   * when the session opens starts the clock at `startAt` on the first event or frame.
   */
  startAt?: number;
  /**
   * Losing the pointer lock neither stops nor aborts the session: the clock and frames go on, and the next movement sample
   * (the next lock's first) is dropped, as after a fresh lock. `abort()` and the run's end are unchanged.
   */
  keepOnLockLoss?: boolean;
  /**
   * Called with the run's live score from the frame loop, after the HUD write, whenever it changes, and once at the end
   * with the final live score. Only a session given it reads the score for it.
   */
  onLive?: (score: number) => void;
  /**
   * The solo pitch setting (settings.sound.pitchClimb): `streak` plays each hit as many steps higher as
   * the hit streak after it (hits since the last miss). Default none: every hit plays at its own pitch.
   * An arcade run ignores it: its hits and tracking ticks always climb with the arcade combo.
   */
  pitch?: 'streak' | null;
  /**
   * An arcade run's blackout attack, told on and off as it changes (never per frame), and off at the end
   * if it was on. The page draws it; the session draws gold and fog itself. Render-only.
   */
  onBlackout?: (on: boolean) => void;
  /** Called after each frame's HUD write, from the frame loop (no loop of its own): an arcade HUD's per-frame meter and combo. */
  onFrame?: () => void;
}

/** Tracking's live percentage is refreshed this often (run time), not every frame. */
const TRACKING_HUD_MS = 100;

/**
 * Runs one drill. Input goes to the log and the simulation inside the event handler; the frame
 * loop only advances time, draws and writes changed HUD text. Call it once the pointer lock has
 * resolved: events stamped before the call are discarded.
 *
 * With `start` `now` the clock starts at the call. Otherwise the run waits with its clock at 0: the
 * targets are drawn and moves turn the view. While waiting the moves add up as net counts (pitch
 * counts held within the pitch clamp) and the view is drawn from them; when the clock starts they are
 * logged and applied as one move at run time 0, so the log grows by one event however long the wait,
 * and replay(log) starts from the aim that was drawn. `first shot`: the first left click starts the
 * clock at its own time and is the run's first shot, at 0 (after a fresh lock, clicks in the first
 * FIRST_SHOT_GUARD_MS are ignored). `countdown`: clicks stamped before `countdownMs` after the call
 * are ignored (not logged), whenever they arrive; then the clock starts, and an event stamped after
 * that counts at its own run time even if no frame has seen the start yet.
 *
 * The session ends on the first frame after its run reports finished, whether time ran out or the
 * drill ended itself (sudden death, inside an input handler or on a tick); input after the ending
 * event is neither logged nor applied. `keepLock` leaves the pointer lock held at the end and on abort, for a caller
 * that runs several sessions under one lock; such a caller passes `freshLock` false for every session after the
 * first, so only the first movement sample after the lock itself is dropped.
 */
export function startSession(
  cfg: RunConfig,
  raw: boolean,
  deps: SessionDeps,
  onEnd: (e: SessionEnd) => void,
  opts: SessionOptions = {},
): Session {
  const run = new Run(cfg);
  const log = new LogWriter(cfg, Math.ceil((cfg.durationMs / 1000) * 10000) + 1024, LOG_POOL);
  let hud = drillHud(cfg, run, deps.hud);
  if (opts.onStreak) hud = streakHud(hud, run, opts.onStreak);
  if (opts.onLive) hud = liveHud(hud, run, opts.onLive);
  if (opts.onFrame) hud = frameHud(hud, run, opts.onFrame);
  return startTask(cfg, run, log, hud, raw, deps, onEnd, opts, run);
}

/** `hud`, and after each of its writes the run's live score, told to `onLive` when it changes and once at the end. */
function liveHud(hud: TaskHud, run: Run, onLive: (score: number) => void): TaskHud {
  let shown = NaN;
  return {
    reset() {
      hud.reset();
      shown = NaN;
    },
    write(t) {
      hud.write(t);
      const score = run.liveScore();
      // the frame loop writes a finished run exactly once, at its end
      if (score !== shown || run.finished) {
        shown = score;
        onLive(score);
      }
    },
  };
}

/** `hud`, and `onFrame` after each of its writes, unless a caller inside the write (onLive) has just ended the run. */
function frameHud(hud: TaskHud, run: Run, onFrame: () => void): TaskHud {
  return {
    reset() {
      hud.reset();
    },
    write(t) {
      hud.write(t);
      if (!run.finished) onFrame();
    },
  };
}

/** `hud`, and after each of its writes the run's hit streak, told to `onStreak` when it changes. */
function streakHud(hud: TaskHud, run: Run, onStreak: (streak: number) => void): TaskHud {
  const s = createStreak();
  return {
    reset() {
      hud.reset();
      s.reset();
      onStreak(0);
    },
    write(t) {
      hud.write(t);
      if (s.see(run.liveHits(), run.liveShots())) onStreak(s.streak);
    },
  };
}

/**
 * A drill's HUD: the remaining time (clusters: kills of its count), the running score or hits (tracking:
 * on target, refreshed every TRACKING_HUD_MS of run time; switching: kills) and accuracy (switching:
 * held on a target / held). Every text it can show is formatted up front, so a frame never builds a string.
 */
function drillHud(cfg: RunConfig, run: Run, hud: SessionDeps['hud']): TaskHud {
  const tracking = cfg.drill === 'tracking';
  const hold = isSwitchDrill(cfg.drill);
  // Clusters shows its points (falling with time), accuracy, and kills of its count where the others
  // show the time: the run ends on the count.
  const clusters = cfg.drill === 'clusters';
  // Gridshot, precision and clusters show their running points; flicks shows hits (its score needs the whole run).
  const points = scoresPoints(cfg.drill);

  // Remaining time in tenths of a second, formatted up front so the frame never builds a string.
  const tenths = clusters ? 0 : Math.ceil(cfg.durationMs / 100);
  const timeText: string[] = [];
  for (let n = 0; n <= tenths; n++) timeText.push((n / 10).toFixed(1));
  // Clusters: `47 / 150` for every kill count, and every score it can show (it falls every few
  // frames), likewise up front.
  const killText: string[] = [];
  const scoreText: string[] = [];
  if (clusters) {
    const total = resolveParams('clusters', cfg.params as Partial<ClustersParams> | undefined).total;
    for (let n = 0; n <= total; n++) killText.push(`${n} / ${total}`);
    for (let n = 0; n <= 10 * total; n++) scoreText.push(String(n));
  }
  // The switching drills' accuracy, `0%` to `100%`.
  const pctText: string[] = [];
  if (hold) for (let n = 0; n <= 100; n++) pctText.push(`${n}%`);
  let shownTenths = -1;
  let shownKills = -1;
  let shownShots = -1;
  let shownHits = -1;
  let shownScore = NaN;
  let shownPct = -1;
  let nextTrackingT = 0;

  return {
    reset() {
      // Start from this run's zeroes, whatever the elements showed before (a previous step, a late
      // render). The caches stay unset, so the first frame writes every element again regardless.
      hud.time.textContent = clusters ? killText[0] : timeText[tenths];
      hud.primary.textContent = tracking ? '0%' : '0';
      hud.secondary.textContent = tracking ? '' : '0%';
    },
    write(t) {
      if (clusters) {
        const kills = run.liveHits();
        if (kills !== shownKills) {
          shownKills = kills;
          hud.time.textContent = killText[Math.min(kills, killText.length - 1)];
        }
      } else {
        const remaining = cfg.durationMs - t;
        const n = remaining > 0 ? Math.ceil(remaining / 100) : 0;
        if (n !== shownTenths) {
          shownTenths = n;
          hud.time.textContent = timeText[n];
        }
      }
      if (hold) {
        const kills = run.liveHits();
        if (kills !== shownKills) {
          shownKills = kills;
          hud.primary.textContent = String(kills);
        }
        const pct = Math.round(100 * run.liveAccuracy());
        if (pct !== shownPct) {
          shownPct = pct;
          hud.secondary.textContent = pctText[pct];
        }
        return;
      }
      if (tracking) {
        if (t < nextTrackingT && !run.finished) return;
        nextTrackingT = t + TRACKING_HUD_MS;
        const pct = Math.round(run.liveScore());
        if (pct !== shownPct) {
          shownPct = pct;
          hud.primary.textContent = `${pct}%`;
        }
        return;
      }
      // Read from the run every frame (three number compares), so a target that expires with no click
      // shows as the miss it is.
      const hits = run.liveHits();
      const shots = run.liveShots();
      const primary = points ? run.liveScore() : hits;
      if (primary !== shownScore) {
        shownScore = primary;
        hud.primary.textContent = clusters ? scoreText[Math.min(primary, scoreText.length - 1)] : String(primary);
      }
      if (shots !== shownShots || hits !== shownHits) {
        shownShots = shots;
        shownHits = hits;
        hud.secondary.textContent = `${shots === 0 ? 0 : Math.round((100 * hits) / shots)}%`;
      }
    },
  };
}

/**
 * startSession for any task (see Task): `log` records its input (sized by the caller), `hud` writes
 * its numbers. Everything else, the waiting start, the clock, the lock, the end, is startSession's.
 * `drill` is the same task when it is a drill's Run (startSession passes it): only a drill has the
 * hit streak `pitch` reads and, on an arcade run, the layer behind the arcade control, its cues and
 * the combo's pitch.
 */
export function startTask<C extends TaskConfig, R extends { endedAtMs: number }>(
  cfg: C,
  run: Task<R>,
  log: LogWriter<C>,
  taskHud: TaskHud,
  raw: boolean,
  deps: TaskDeps,
  onEnd: (e: TaskEnd<R, C>) => void,
  opts: SessionOptions = {},
  drill: Run | null = null,
): Session {
  const { keepLock: holdsLock = false, freshLock = true, note = '', microClock = false, startAt, keepOnLockLoss = false } = opts;
  // A fixed start is a countdown ending at startAt.
  const fixed = startAt !== undefined;
  const start: StartOn = fixed ? 'countdown' : (opts.start ?? 'now');
  const countdownMs = opts.countdownMs ?? START_COUNTDOWN_MS;
  const { input, arena, hud, frames } = deps;
  frames?.reset();
  const openTs = deps.now();
  // The clock's zero: the call, the first click, or the countdown's end.
  let startTs = openTs;
  let waiting = start !== 'now';
  const countdownEnd = fixed ? startAt : start === 'countdown' ? openTs + countdownMs : Infinity;
  // The countdown's whole seconds, formatted up front: '1', '2', '3'. A fixed start shows only the last three.
  const countText: string[] = [''];
  if (fixed) countText.push('1', '2', '3');
  else if (start === 'countdown') for (let n = 1; n <= Math.ceil(countdownMs / 1000); n++) countText.push(String(n));
  /** The cue's text for `n` whole seconds left: empty at 0 and, for a fixed start, above 3. */
  const countIndex = (n: number): number => (n <= 0 || (fixed && n >= countText.length) ? 0 : Math.min(n, countText.length - 1));
  let shownCount = -1;
  // The cue (and note) still show: the frame empties them once the clock runs, never an input handler.
  let cueShown = false;
  // While waiting: the net counts moved, and the aim drawn from them (see startSession).
  const k = cfg.degPerCount;
  const pitchCounts = Math.ceil(89 / k);
  let waitX = 0;
  let waitY = 0;
  // The drawn yaw counts: waitX turned as the run will turn it (mirrored aim), kept by sink.move so the frame does no new work.
  const xSign = resolveVariant(cfg.variant).mirror ? -1 : 1;
  let waitDrawX = 0;
  const waitAim: Aim = { yaw: 0, pitch: 0 };

  // Fresh per session: a restart or retry opens a new one, so no tick state carries over.
  const ticks = createTrackTicks();
  let live = true;
  let rafId = 0;
  // Run time never goes backwards: an event stamped before the last frame is applied at the last
  // frame's time, and logged at that time too, so replay(log) sees exactly what the live run did.
  let clock = 0;
  // Chromium's first movement sample after pointer lock can carry the cursor's pre-lock offset
  // (seen as 162, 389 in headed Chromium, stamped after the lock promise resolved). Dropping the
  // first sample costs at most one poll of real movement at the instant of the start click.
  // Provisional: the evidence is Playwright's synthetic mouse; pending the owner's physical-mouse check.
  let primed = !freshLock;
  // The aimed-at target as it was before a click, for the hit pop: the drill moves it on a hit.
  const dir: Vec3 = { x: 0, y: 0, z: 0 };
  let aimed = false;
  let aimedX = 0;
  let aimedY = 0;
  let aimedZ = 0;
  let aimedR = 0;
  // Arcade: the layer, whose combo pitches the hits and ticks and whose changes play the cues. Else,
  // under pitch `streak`, the hit streak pitches the hits.
  const layer = drill?.arcade ?? null;
  const cues = layer === null ? null : createArcadeCues();
  // Arcade, render-only: gold targets from the start, and fog and blackout as the layer's attacks come and go.
  const visuals =
    layer === null
      ? null
      : visualsWatcher({
          fog: (on) => (on ? arena.setFog(FOG_ATTACK_NEAR, FOG_ATTACK_FAR) : arena.resetFog()),
          blackout: (on) => opts.onBlackout?.(on),
        });
  if (layer !== null) arena.setGold((id) => layer.isGold(id));
  const streak = drill !== null && layer === null && opts.pitch === 'streak' ? createStreak() : null;

  // The switching drills' hold: the button is held from a press the session logged to its release. A press it
  // ignored (the countdown, the first-shot guard) holds nothing. Every other drill logs no releases.
  const hold = drill !== null && layer === null && isSwitchDrill(drill.cfg.drill) ? drill : null;
  let held = false;
  // The switching drills kill on ticks, not clicks: each frame compares the kills with the last frame's, and a
  // target whose id changed since then was killed (its slot respawned in place). It pops where that frame
  // drew it, from these copies of the drawn targets; one kill sound a frame. Sized once: the line's
  // targets never change in number.
  const drawnN = hold === null ? 0 : hold.targets().length;
  const drawnId = new Float64Array(drawnN);
  const drawnX = new Float64Array(drawnN);
  const drawnY = new Float64Array(drawnN);
  const drawnZ = new Float64Array(drawnN);
  const drawnR = new Float64Array(drawnN);
  let seenKills = 0;

  /** Run time for an event or frame at `ts`: -1 before the session opened, 0 while waiting. */
  const runTime = (ts: number): number => {
    if (ts < openTs) return -1;
    if (waiting) return 0;
    const t = microClock ? Math.round((ts - startTs) * 1000) / 1000 : ts - startTs;
    if (t > clock) clock = t;
    return clock;
  };

  /** The clock starts at `ts` (run time 0), from the aim the wait left: one move at 0. */
  const startClock = (ts: number): void => {
    waiting = false;
    startTs = ts;
    if (waitX !== 0 || waitY !== 0) {
      log.move(0, waitX, waitY);
      run.move(0, waitX, waitY);
    }
  };

  /** Starts the clock if the countdown has reached 0 by `ts`. */
  const countdownDone = (ts: number): void => {
    if (waiting && ts >= countdownEnd) startClock(countdownEnd);
  };

  /** First target the aim ray hits, in list order as the drills test them. Allocation-free. */
  const captureAimed = (): void => {
    aimed = false;
    aimDir(run.aim, dir);
    const list = run.targets();
    for (let i = 0; i < list.length; i++) {
      const tg = list[i];
      if (!rayHitsSphere(dir, tg)) continue;
      aimed = true;
      aimedX = tg.x;
      aimedY = tg.y;
      aimedZ = tg.z;
      aimedR = tg.r;
      return;
    }
  };

  /** Copies the run's targets as about to be drawn, for the next frame's kill pops. Allocation-free. */
  const keepDrawn = (run: Run): void => {
    const list = run.targets();
    for (let i = 0; i < drawnN; i++) {
      const tg = list[i];
      drawnId[i] = tg.id;
      drawnX[i] = tg.x;
      drawnY[i] = tg.y;
      drawnZ[i] = tg.z;
      drawnR[i] = tg.r;
    }
  };

  /** Switchtrack, each frame: kills since the last frame play the hit sound and pop each killed target where it was drawn. */
  const seeKills = (run: Run): void => {
    const kills = run.liveHits();
    if (kills !== seenKills) {
      seenKills = kills;
      // No misses, so no streak to climb: the kill plays at its own pitch, as the tracking ticks do.
      deps.sfx?.fire('hit', 0);
      const list = run.targets();
      for (let i = 0; i < drawnN; i++) if (list[i].id !== drawnId[i]) arena.pop(drawnX[i], drawnY[i], drawnZ[i], drawnR[i]);
    }
    keepDrawn(run);
  };

  /**
   * The hold ends at `ts` (see Session.release): logged and applied at its run time, the drill damaging
   * nothing after it. Nothing when not held, once the session ended, or at or past the planned end (a run
   * that ends held needs no release).
   */
  const release = (ts: number): void => {
    if (!held || hold === null || !live) return;
    held = false;
    const t = runTime(ts);
    if (t < 0 || t >= cfg.durationMs || overAt(t)) return;
    log.up(t);
    hold.up(t);
  };

  /**
   * True once the run is over at run time t. Before the planned end, the run is first brought up to
   * t, so a drill that ended itself on a tick before t (an expired target under sudden death) refuses
   * the event unlogged. An event at or after the planned end is left to log and finish the run as
   * before, so runs without modifiers log exactly what they always have.
   */
  const overAt = (t: number): boolean => {
    if (t < cfg.durationMs) run.advance(t);
    return run.finished;
  };

  const sink: InputSink = {
    move(ts, dx, dy) {
      countdownDone(ts);
      const t = runTime(ts);
      if (t < 0) return;
      if (!primed) {
        primed = true;
        return;
      }
      if (waiting) {
        // Net counts, as LogWriter stores them (int32); pitch counts held where the clamp holds the aim.
        waitX = normCounts(waitX + normCounts(dx));
        waitDrawX = waitX * xSign;
        const y = waitY + normCounts(dy);
        waitY = y > pitchCounts ? pitchCounts : y < -pitchCounts ? -pitchCounts : y;
        return;
      }
      if (overAt(t)) return;
      log.move(t, dx, dy);
      run.move(t, dx, dy);
    },
    down(ts) {
      if (ts < openTs) return;
      if (start === 'countdown' && ts < countdownEnd) return; // a click during the countdown does nothing, however late it arrives
      countdownDone(ts);
      if (waiting) {
        if (freshLock && ts - openTs < FIRST_SHOT_GUARD_MS) return; // the overlay's double click
        startClock(ts); // first shot: this click starts the clock and is a shot at 0
      }
      const t = runTime(ts);
      if (t < 0 || overAt(t)) return;
      log.down(t);
      // Bring the run up to t (down would do the same), then note the target under the aim.
      run.advance(t);
      if (run.finished) return; // time ran out at t: not a shot
      if (hold !== null) held = true; // a switching drill's press holds; it is no shot
      captureAimed();
      const shotsBefore = run.liveShots?.() ?? 0;
      // The streak takes the misses since it last looked (expired targets too) before this click counts.
      if (streak !== null && drill !== null) streak.see(drill.liveHits(), shotsBefore);
      if (run.down(t)) {
        const step = hitStep();
        deps.sfx?.fire('hit', step);
        if (aimed) arena.pop(aimedX, aimedY, aimedZ, aimedR);
      } else if (run.liveShots && run.liveShots() > shotsBefore) {
        deps.sfx?.fire('miss');
        arena.miss(dir); // dir: this click's aim, from captureAimed
      }
    },
    up(ts) {
      release(ts);
    },
  };

  // A hold must never outlast what the page can see: a blur or a hidden tab releases it (as lock loss does).
  const onBlur = (): void => release(deps.now());
  const onVisibility = (): void => {
    if (document.visibilityState === 'hidden') release(deps.now());
  };
  const page = hold !== null && typeof window !== 'undefined' && typeof document !== 'undefined';

  /** The pitch step of the hit just applied: the arcade combo after it, else the streak after it (pitch `streak`), else 0. */
  const hitStep = (): number => {
    if (layer !== null) return layer.combo;
    if (streak === null || drill === null) return 0;
    streak.see(drill.liveHits(), drill.liveShots());
    return streak.streak;
  };

  let unsubscribeLost: () => void = () => {};

  const stop = (): void => {
    live = false;
    if (rafId !== 0) deps.cancelRaf(rafId);
    rafId = 0;
    input.setSink(null);
    unsubscribeLost();
    if (page) {
      window.removeEventListener('blur', onBlur);
      document.removeEventListener('visibilitychange', onVisibility);
    }
    if (hold !== null) arena.setHealth(null);
    frames?.end();
    // the next run in this arena starts plain
    if (visuals !== null) {
      visuals.clear();
      arena.setGold(null);
    }
    // no stale wait mark once the session is over (an abort mid-wait included)
    if (hud.cue) delete hud.cue.dataset.waiting;
    // No miss mark left on the last frame (it stays up behind the result) or carried into the next run.
    if (arena.clearMarks()) arena.render(waiting ? waitAim : run.aim);
  };

  /**
   * The run has finished: the last HUD shows it as it ended, at its own end time, not this frame's
   * (clusters: the points as of its last kill); then the stop, and onEnd with the log. `begin` is when
   * the frame doing this began, for its work; null outside a frame (the arcade control's stop).
   */
  const end = (begin: number | null): void => {
    const result = run.result();
    taskHud.write(result.endedAtMs);
    if (begin !== null) frames?.work(deps.now() - begin); // before onEnd: it can open the next session, which resets the stats
    stop();
    if (!holdsLock) input.unlock();
    onEnd({ kind: 'finished', result, log: log.finish(), raw });
  };

  /**
   * The run time an arcade event from outside the frame loop logs at, or -1 to ignore it: once the
   * session or run is over, before the clock starts, and at or past the planned end (the next frame
   * ends the run). The clock first starts if its countdown has run out, as an input event starts it.
   * `clock` is the latest run time anything was logged at or any frame advanced the run to, so the
   * event never logs before either. The run is brought up to that time: one that ended itself on a
   * tick before it (knocked out) refuses the event unlogged.
   */
  const outsideTime = (): number => {
    if (!live || run.finished) return -1;
    const now = deps.now();
    countdownDone(now);
    if (waiting) return -1;
    const t = Math.max(clock, runTime(now));
    if (t >= cfg.durationMs) return -1;
    run.advance(t);
    return run.finished ? -1 : t;
  };

  /** The arcade run's control (see ArcadeControl): each call checks, then logs, then applies. */
  const arcadeControl = (arcadeRun: Run, state: Arcade): ArcadeControl | null => {
    const seat = arcadeRun.cfg.arcade;
    if (seat === undefined) return null;
    // The latest seq logged from each roster slot (a packable from is 0..7); seqs start at 1.
    const lastSeq = new Int32Array(8);
    /** Target events logged so far. */
    let targets = 0;
    const other = (slot: number): boolean => Number.isInteger(slot) && slot >= 0 && slot < seat.roster && slot !== seat.slot;
    return {
      state,
      incoming(a) {
        if (!packable(a) || !other(a.from) || a.seq <= lastSeq[a.from]) return;
        const t = outsideTime();
        if (t < 0) return;
        log.incoming(t, a);
        lastSeq[a.from] = a.seq;
        arcadeRun.incoming(t, a);
      },
      target(slot) {
        // Past ARCADE_TARGETS_MAX logged changes badShape voids the run: keys mashed that long change nothing more.
        if (!other(slot) || slot === state.target || targets >= ARCADE_TARGETS_MAX) return;
        const t = outsideTime();
        if (t < 0) return;
        targets++;
        log.target(t, slot);
        arcadeRun.target(t, slot);
      },
      stop() {
        if (seat.win !== 'knockout') return;
        const t = outsideTime();
        if (t < 0) return;
        log.stop(t);
        arcadeRun.stop(t);
        // The win cue plays before the end.
        cues?.see(state, deps.sfx);
        end(null);
      },
      now() {
        if (!live) return -1;
        const ts = deps.now();
        // While waiting the clock starts at the countdown's end (Infinity for a first shot not yet taken).
        const zero = waiting ? countdownEnd : startTs;
        return ts < zero ? -1 : Math.max(clock, ts - zero);
      },
    };
  };

  const frame = (ts: number): void => {
    rafId = 0;
    if (!live) return;
    frames?.frame(ts);
    const begin = deps.now();

    countdownDone(begin);
    if (waiting && start === 'countdown') {
      const n = Math.ceil((countdownEnd - begin) / 1000);
      if (n !== shownCount && hud.cue) {
        shownCount = n;
        hud.cue.textContent = countText[countIndex(n)];
      }
    }
    if (!waiting && cueShown) {
      cueShown = false;
      if (hud.cue) hud.cue.textContent = '';
      if (hud.cue) delete hud.cue.dataset.waiting;
      if (hud.note) hud.note.textContent = '';
    }
    const t = runTime(begin);
    run.advance(t);
    if (hold !== null) seeKills(hold);
    if (!waiting && !run.finished && run.liveOnTarget && ticks.step(t, run.liveOnTarget())) deps.sfx?.fire('track', layer === null ? 0 : layer.combo);
    if (cues !== null && layer !== null) cues.see(layer, deps.sfx);
    if (visuals !== null && layer !== null) visuals.see(layer, t);
    arena.setTargets(run.targets());
    if (waiting) {
      waitAim.yaw = 0;
      waitAim.pitch = 0;
      turnAim(waitAim, waitDrawX, waitY, k);
      arena.render(waitAim);
    } else arena.render(run.aim);

    if (run.finished) {
      end(begin);
      return;
    }
    taskHud.write(t);
    // A stop from inside the write (its onLive caller) has ended the session: no frame work, no next frame.
    if (!live) return;
    frames?.work(deps.now() - begin);
    rafId = deps.raf(frame);
  };

  taskHud.reset();
  if (hud.cue) {
    shownCount = fixed ? Math.ceil((countdownEnd - openTs) / 1000) : start === 'countdown' ? countText.length - 1 : -1;
    hud.cue.textContent = start === 'countdown' ? countText[countIndex(shownCount)] : '';
    if (start === 'now') delete hud.cue.dataset.waiting;
    else hud.cue.dataset.waiting = start;
  }
  if (hud.note) hud.note.textContent = waiting ? note : '';
  cueShown = waiting;
  unsubscribeLost = input.onLockLost(() => {
    if (!live) return;
    release(deps.now());
    if (keepOnLockLoss) {
      primed = false; // the next lock's first sample can carry a stale offset
      return;
    }
    stop();
    log.release();
    onEnd({ kind: 'aborted' });
  });
  if (hold !== null) {
    arena.setHealth((i) => hold.liveHealth(i));
    keepDrawn(hold);
  }
  if (page) {
    window.addEventListener('blur', onBlur);
    document.addEventListener('visibilitychange', onVisibility);
  }
  input.setSink(sink);
  rafId = deps.raf(frame);
  // The cues' baseline: the layer as the run opens, so the first frame plays what came before it.
  if (cues !== null && layer !== null) cues.see(layer, null);

  return {
    arcade: drill !== null && layer !== null ? arcadeControl(drill, layer) : null,
    abort(keepLock = false) {
      if (!live) return;
      stop();
      log.release();
      if (!holdsLock && !keepLock) input.unlock();
    },
    release(ts = deps.now()) {
      release(ts);
    },
  };
}
