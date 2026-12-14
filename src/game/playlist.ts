import { stepConfig, type Preset } from '../preset';
import type { Aim, DrillId, RunConfig, RunLog, RunResult, Target } from '../sim';
import { START_COUNTDOWN_MS, startSession, type Session, type SessionDeps, type SessionEnd, type StartOn } from './session';

/** The pause between two steps (`now` and `first shot`; under `countdown` the step's own countdown is the pause). */
export const COUNTDOWN_MS = 3000;

export type PlaylistEnd =
  | { kind: 'finished'; steps: { result: RunResult; log: RunLog; cfg: RunConfig }[]; raw: boolean }
  | { kind: 'aborted' };

export interface PlaylistHooks {
  /** Called just before step `index` starts. */
  onStepStart(index: number, total: number, drill: DrillId): void;
  /**
   * During the pause before step `index`, whenever the whole seconds left change: 3, 2, 1. Not under
   * `countdown`, where the step's own countdown names it (the session's `note`).
   */
  onCountdown(index: number, total: number, drill: DrillId, secondsLeft: number): void;
}

export interface Playlist {
  /** Stops without calling onEnd and releases the lock, unless `keepLock`. */
  abort(keepLock?: boolean): void;
}

export interface PlaylistOptions {
  /** The pause between steps, when not `countdown` (browser tests shorten it). */
  countdownMs?: number;
  /** How each step's clock starts; default `now`. */
  start?: StartOn;
  /** Each step's own countdown, for `countdown`. */
  startCountdownMs?: number;
  /** False when the lock was already held before (a restart in place): no stale first sample to drop. */
  freshLock?: boolean;
  /** Every step's hit pitch (see SessionOptions.pitch). */
  pitch?: 'streak' | null;
}

const NO_TARGETS: readonly Target[] = [];

/**
 * Plays a preset's steps in order under one pointer lock (already held), each as an ordinary
 * session. Every step starts as `opts.start` says (see startSession), and each is a new Run, so it
 * starts aimed at centre. Between steps, `now` and `first shot` pause `countdownMs` with no targets,
 * naming the next drill (onCountdown); input then reaches no run and no log, so clicks that end a step
 * cannot shoot the next one. Under `countdown` the next step starts at once in its own countdown over
 * its targets, which names it (`note`) and ignores clicks, so that is the only pause. Losing the lock
 * (or the page hiding) at any point ends it with `aborted`.
 */
export function startPlaylist(
  preset: Preset,
  playlistSeed: number,
  degPerCount: number,
  raw: boolean,
  deps: SessionDeps,
  hooks: PlaylistHooks,
  onEnd: (e: PlaylistEnd) => void,
  opts: PlaylistOptions = {},
): Playlist {
  const { countdownMs = COUNTDOWN_MS, start = 'now', startCountdownMs = START_COUNTDOWN_MS, freshLock = true, pitch = null } = opts;
  const { input, arena } = deps;
  const cfgs = preset.steps.map((_, i) => stepConfig(preset, i, playlistSeed, degPerCount));
  const total = cfgs.length;
  const done: { result: RunResult; log: RunLog; cfg: RunConfig }[] = [];
  const centre: Aim = { yaw: 0, pitch: 0 };
  const notes = cfgs.map((c) => `next ${c.drill}`);

  let live = true;
  let index = 0;
  let session: Session | null = null;
  let rafId = 0;
  let countdownStart = 0;
  let shownSeconds = -1;
  /** Whether the current pause has drawn its first frame. */
  let pauseDrawn = false;

  const stop = (): void => {
    live = false;
    const s = session;
    session = null;
    s?.abort();
    if (rafId !== 0) deps.cancelRaf(rafId);
    rafId = 0;
    input.setSink(null);
    unsubscribeLost();
  };

  const abortAll = (): void => {
    if (!live) return;
    stop();
    onEnd({ kind: 'aborted' });
  };

  const unsubscribeLost = input.onLockLost(abortAll);

  const startStep = (): void => {
    const cfg = cfgs[index];
    hooks.onStepStart(index, total, cfg.drill);
    if (!live) return;
    // Under countdown, a later step's countdown is the pause between steps: it names the step.
    const note = start === 'countdown' && index > 0 ? notes[index] : '';
    session = startSession(cfg, raw, deps, onStepEnd, { keepLock: true, freshLock: freshLock && index === 0, start, countdownMs: startCountdownMs, note, pitch });
  };

  const countdown = (): void => {
    rafId = 0;
    if (!live) return;
    const left = countdownMs - (deps.now() - countdownStart);
    if (left <= 0) {
      startStep();
      return;
    }
    const seconds = Math.ceil(left / 1000);
    if (seconds !== shownSeconds) {
      shownSeconds = seconds;
      hooks.onCountdown(index, total, cfgs[index].drill, seconds);
      if (!live) return;
    }
    // The pause draws its first frame, then only when the arena says the next would differ (spec B7).
    if (!pauseDrawn || arena.needsRender()) {
      arena.render(centre);
      pauseDrawn = true;
    }
    rafId = deps.raf(countdown);
  };

  function onStepEnd(e: SessionEnd): void {
    session = null;
    if (!live) return;
    if (e.kind === 'aborted') {
      abortAll();
      return;
    }
    done.push({ result: e.result, log: e.log, cfg: cfgs[index] });
    index++;
    if (index >= total) {
      stop();
      input.unlock();
      onEnd({ kind: 'finished', steps: done, raw });
      return;
    }
    if (start === 'countdown') {
      startStep();
      return;
    }
    countdownStart = deps.now();
    shownSeconds = -1;
    pauseDrawn = false;
    arena.setTargets(NO_TARGETS);
    countdown();
  }

  startStep();

  return {
    abort(keepLock = false) {
      if (!live) return;
      stop();
      if (!keepLock) input.unlock();
    },
  };
}
