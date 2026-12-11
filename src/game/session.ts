import type { RunSound } from '../audio/sfx';
import type { InputSink, InputSource } from '../input';
import type { Arena } from '../render/arena';
import {
  aimDir,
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
import { LOG_POOL } from '../sim/log';
import type { StartMode } from '../store';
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
  return startTask(cfg, run, log, hud, raw, deps, onEnd, opts);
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
 * on target, refreshed every TRACKING_HUD_MS of run time) and accuracy. Every text it can show is
 * formatted up front, so a frame never builds a string.
 */
function drillHud(cfg: RunConfig, run: Run, hud: SessionDeps['hud']): TaskHud {
  const tracking = cfg.drill === 'tracking';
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
      captureAimed();
      const shotsBefore = run.liveShots?.() ?? 0;
      if (run.down(t)) {
        deps.sfx?.fire('hit');
        if (aimed) arena.pop(aimedX, aimedY, aimedZ, aimedR);
      } else if (run.liveShots && run.liveShots() > shotsBefore) deps.sfx?.fire('miss');
    },
  };

  let unsubscribeLost: () => void = () => {};

  const stop = (): void => {
    live = false;
    if (rafId !== 0) deps.cancelRaf(rafId);
    rafId = 0;
    input.setSink(null);
    unsubscribeLost();
    frames?.end();
    // no stale wait mark once the session is over (an abort mid-wait included)
    if (hud.cue) delete hud.cue.dataset.waiting;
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
    if (!waiting && !run.finished && run.liveOnTarget && ticks.step(t, run.liveOnTarget())) deps.sfx?.fire('track');
    arena.setTargets(run.targets());
    if (waiting) {
      waitAim.yaw = 0;
      waitAim.pitch = 0;
      turnAim(waitAim, waitDrawX, waitY, k);
      arena.render(waitAim);
    } else arena.render(run.aim);

    if (run.finished) {
      // The last HUD shows the run as it ended: its own end time, not this frame's (clusters: the
      // points as of its last kill).
      const result = run.result();
      taskHud.write(result.endedAtMs);
      frames?.work(deps.now() - begin); // before onEnd: it can open the next session, which resets the stats
      stop();
      if (!holdsLock) input.unlock();
      onEnd({ kind: 'finished', result, log: log.finish(), raw });
      return;
    }
    taskHud.write(t);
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
    if (keepOnLockLoss) {
      primed = false; // the next lock's first sample can carry a stale offset
      return;
    }
    stop();
    log.release();
    onEnd({ kind: 'aborted' });
  });
  input.setSink(sink);
  rafId = deps.raf(frame);

  return {
    abort(keepLock = false) {
      if (!live) return;
      stop();
      log.release();
      if (!holdsLock && !keepLock) input.unlock();
    },
  };
}
