import {
  BETWEEN_BLOCKS_MS,
  FinderBlock,
  abandonStep,
  blockLabel,
  currentStep,
  finishStep,
  stepConfig,
  type BlockConfig,
  type BlockResult,
  type FinderProgress,
  type FinderStep,
} from '../finder';
import { LogWriter } from '../sim';
import { startTask, type Session, type SessionStats, type StartOn, type TaskDeps, type TaskEnd, type TaskHud } from './session';

/** How a sens finder run ends: every block done, or paused (the lock was lost) with `step` to play again. */
export type FinderEnd = { kind: 'done' } | { kind: 'paused'; step: FinderStep };

export interface FinderHooks {
  /** Just before a step's session opens: the page shows its labels (warm-up, or block k). */
  onStep(step: FinderStep): void;
}

export interface FinderRunOptions {
  /** False when the lock was already held before (no stale first sample to drop). */
  freshLock?: boolean;
  /** How the warm-up starts: the player's start setting. Blocks always start on a countdown. */
  warmupStart?: StartOn;
  /** The countdown before each block (and before the warm-up under `countdown`). */
  countdownMs?: number;
}

export interface FinderRunner {
  /** Stops without calling onEnd; the lock is released unless `keepLock`. */
  abort(keepLock?: boolean): void;
  stats(): SessionStats | null;
}

/**
 * The HUD's two numbers: `step` shows the warm-up's time left, or the block's place (`3 / 10`);
 * `count` shows a block's flicks done and returned from (`7 / 20`), so it reaches the total only as
 * the block ends. Never the sens.
 */
export interface FinderHudEls {
  step: HTMLElement;
  count: HTMLElement;
}

/**
 * A block's log is sized for this long at 10 kHz (allocated when the step opens, never per frame). A
 * longer block grows by doubling inside an input handler, mid-block: practically unreachable at 40 s.
 */
export const BLOCK_LOG_SECONDS = 40;

function logCapacity(cfg: BlockConfig): number {
  const seconds = cfg.kind === 'finder-warmup' ? cfg.durationMs / 1000 : BLOCK_LOG_SECONDS;
  return Math.ceil(seconds * 10000) + 1024;
}

/** The warm-up's time left in tenths, every text formatted up front. */
function timeHud(durationMs: number, el: HTMLElement): TaskHud {
  const tenths = Math.ceil(durationMs / 100);
  const text: string[] = [];
  for (let n = 0; n <= tenths; n++) text.push((n / 10).toFixed(1));
  let shown = -1;
  return {
    reset() {
      el.textContent = text[tenths];
    },
    write(t) {
      const left = durationMs - t;
      const n = left > 0 ? Math.min(tenths, Math.ceil(left / 100)) : 0;
      if (n === shown) return;
      shown = n;
      el.textContent = text[n];
    },
  };
}

/** A block's flicks done and returned from, of its total, every text formatted up front. */
function countHud(block: FinderBlock, flicks: number, el: HTMLElement): TaskHud {
  const text: string[] = [];
  for (let n = 0; n <= flicks; n++) text.push(`${n} / ${flicks}`);
  let shown = -1;
  return {
    reset() {
      el.textContent = text[0];
    },
    write() {
      const n = Math.min(block.liveScore(), flicks);
      if (n === shown) return;
      shown = n;
      el.textContent = text[n];
    },
  };
}

/**
 * Plays a sens finder session from wherever `progress` stands, under one pointer lock (already held):
 * the warm-up (if not yet done), then each unfinished block in play order, each as its own session
 * (startTask) with its own log and degrees per count. Every block opens on a countdown of
 * `countdownMs` over free aim at its own sens, its note `block 3 / 10`; the sens is never shown. A
 * block stopped at its time cap is played again with a fresh seed (finishStep).
 *
 * Losing the lock (Esc, or the page hiding) ends it with `paused`: the step that was playing is
 * marked to start over with a fresh seed, and finished steps stay in `progress`. Calling startFinder
 * again with the same progress (after a new lock) resumes there. When every block is done the lock
 * is released and it ends with `done`; progress then holds every log.
 */
export function startFinder(
  progress: FinderProgress,
  dpc: (cm360: number) => number,
  raw: boolean,
  deps: TaskDeps,
  hud: FinderHudEls,
  hooks: FinderHooks,
  onEnd: (e: FinderEnd) => void,
  opts: FinderRunOptions = {},
): FinderRunner {
  const { freshLock = true, warmupStart = 'now', countdownMs = BETWEEN_BLOCKS_MS } = opts;
  const total = progress.logs.length;
  const notes = progress.logs.map((_, i) => `block ${blockLabel(i, total)}`);
  const places = progress.logs.map((_, i) => blockLabel(i, total));
  let live = true;
  let first = true;
  let step: FinderStep | null = null;
  let session: Session | null = null;

  const next = (): void => {
    step = currentStep(progress);
    if (step === null) {
      live = false;
      deps.input.unlock();
      onEnd({ kind: 'done' });
      return;
    }
    const cfg = stepConfig(progress, step, dpc);
    const task = new FinderBlock(cfg);
    const log = new LogWriter<BlockConfig>(cfg, logCapacity(cfg));
    const block = step.kind === 'block';
    const taskHud = block ? countHud(task, cfg.flicks, hud.count) : timeHud(cfg.durationMs, hud.step);
    if (step.kind === 'block') hud.step.textContent = places[step.index];
    hooks.onStep(step);
    if (!live) return;
    const fresh = freshLock && first;
    first = false;
    session = startTask(cfg, task, log, taskHud, raw, deps, onStepEnd, {
      keepLock: true,
      freshLock: fresh,
      start: step.kind === 'block' ? 'countdown' : warmupStart,
      countdownMs,
      note: step.kind === 'block' ? notes[step.index] : '',
    });
  };

  function onStepEnd(e: TaskEnd<BlockResult, BlockConfig>): void {
    session = null;
    const s = step;
    if (!live || s === null) return;
    if (e.kind === 'aborted') {
      live = false;
      abandonStep(progress, s);
      onEnd({ kind: 'paused', step: s });
      return;
    }
    finishStep(progress, s, e.log, e.result.complete, e.raw);
    next();
  }

  next();

  return {
    abort(keepLock = false) {
      if (!live) return;
      live = false;
      const s = session;
      session = null;
      s?.abort(true);
      if (!keepLock) deps.input.unlock();
    },
    stats() {
      return session?.stats() ?? null;
    },
  };
}
