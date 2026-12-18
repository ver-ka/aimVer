import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  BETWEEN_BLOCKS_MS,
  BLOCKS_PER_SESSION,
  WARMUP_MS,
  blockCm360,
  currentStep,
  firstPlan,
  newProgress,
  stepConfig,
  stepSeed,
  type FinderLengths,
  type FinderProgress,
  type FinderStep,
} from '../finder';
import { blockScript, peakedPlayer } from '../finder/scripted';
import { FakeInput } from '../input';
import type { Arena } from '../render/arena';
import { LOG_POOL } from '../sim/log';
import { startFinder, type FinderEnd } from './finder';
import { FrameStats } from './frames';
import type { StartOn, TaskDeps } from './session';

const START = 1000;

// Every harness finder is ended after its test: a live block holds the shared log pool's lease.
const begun: { abort(): void }[] = [];
afterEach(() => {
  for (const f of begun.splice(0)) f.abort();
});
const FRAME = 1000 / 60;
const dpc = (cm: number) => 360 / ((cm / 2.54) * 800);
const PLAYER = peakedPlayer(31, 2.5);
const SHORT: FinderLengths = { warmupMs: 1000, flicks: 6, unscored: 2 };
const CD = 300;

class CountingInput extends FakeInput {
  unlocks = 0;
  unlock(): void {
    this.unlocks++;
  }
}

function harness(p: FinderProgress, opts: { warmupStart?: StartOn; countdownMs?: number; raw?: boolean } = {}) {
  const input = new CountingInput();
  const clock = { now: START };
  let pending: ((t: number) => void) | null = null;
  const arena: Arena = {
    miss() {},
    clearMarks: () => false,
    pop() {},
    setTargets() {},
    render() {},
    resize() {},
    setRenderScale() {},
    setVerticalFov() {},
    setMarker() {},
    setDisplay() {},
    setGold() {},
    setHealth() {},
    setFog() {},
    resetFog() {},
    drawInfo: (out) => out,
    needsRender: () => true,
    gpuMs: () => null,
    desynchronized: () => false,
    dispose() {},
  };
  const el = () => ({ textContent: '', dataset: {} }) as unknown as HTMLElement;
  const hud = { step: el(), count: el() };
  const cueHud = { cue: el(), note: el() };
  const frames = new FrameStats();
  const deps: TaskDeps = {
    input,
    arena,
    frames,
    sfx: null,
    hud: cueHud,
    now: () => clock.now,
    raf: (cb) => {
      pending = cb;
      return 1;
    },
    cancelRaf: () => {
      pending = null;
    },
  };
  const steps: { step: FinderStep; at: number }[] = [];
  const ends: FinderEnd[] = [];
  const begin = (freshLock = true) => {
    const f = startFinder(p, dpc, opts.raw ?? true, deps, hud, { onStep: (step) => steps.push({ step, at: clock.now }) }, (e) => ends.push(e), {
      freshLock,
      warmupStart: opts.warmupStart ?? 'countdown',
      countdownMs: opts.countdownMs ?? CD,
    });
    begun.push(f);
    return f;
  };
  const frame = (at: number) => {
    clock.now = at;
    const cb = pending;
    pending = null;
    cb?.(at);
  };
  /** Frames until `done()` or `limitMs` of clock passes. */
  const until = (done: () => boolean, limitMs = 200000) => {
    const stop = clock.now + limitMs;
    while (!done() && clock.now < stop) frame(clock.now + FRAME);
  };
  return { input, clock, hud, cueHud, frames, steps, ends, begin, frame, until };
}

type H = ReturnType<typeof harness>;

type Abs = [ts: number, kind: 0 | 1, dx: number, dy: number];

/** The step that just opened, scripted, stamped from the end of its countdown. `cut` stops after that many clicks. */
function scriptOpened(h: H, p: FinderProgress, countdownMs: number, cut = Infinity): Abs[] {
  const { step, at } = h.steps[h.steps.length - 1];
  const cfg = stepConfig(p, step, dpc);
  const cm = step.kind === 'warmup' ? p.warmupCm360 : blockCm360(p.plan, step.index);
  const t0 = at + countdownMs;
  const out: Abs[] = [[at, 0, 0, 0]];
  let clicks = 0;
  const until = step.kind === 'warmup' ? cfg.durationMs - 200 : undefined;
  for (const [t, kind, dx, dy] of blockScript(cfg, cm, PLAYER, 0, until)) {
    if (kind === 1 && clicks++ >= cut) break;
    out.push([t0 + t, kind, dx, dy]);
  }
  return out;
}

function emit(h: H, evs: readonly Abs[]): void {
  for (const [ts, kind, dx, dy] of evs) {
    if (kind === 0) h.input.emitMove(ts, dx, dy);
    else h.input.emitDown(ts);
  }
}

/** Sends the step that just opened all at once (stamped ahead, as the browser tests do). */
function playOpened(h: H, p: FinderProgress, countdownMs: number, cut = Infinity): void {
  emit(h, scriptOpened(h, p, countdownMs, cut));
}

/**
 * Plays every step to the end, a frame at a time. `realtime`: each event is sent in the first frame at
 * or after its stamp, as a mouse would, so the clock measures the session's real length.
 */
function playAll(h: H, p: FinderProgress, countdownMs = CD, realtime = false): void {
  let played = 0;
  let queue: Abs[] = [];
  while (h.ends.length === 0) {
    if (h.steps.length > played) {
      played = h.steps.length;
      queue = scriptOpened(h, p, countdownMs);
      if (!realtime) {
        emit(h, queue);
        queue = [];
      }
    }
    const now = h.clock.now + FRAME;
    let n = 0;
    while (n < queue.length && queue[n][0] <= now) n++;
    if (n > 0) {
      h.clock.now = now;
      emit(h, queue.slice(0, n));
      queue = queue.slice(n);
    }
    h.frame(now);
  }
}

describe('startFinder', () => {
  it('plays the warm-up, then the ten blocks in order, each at its own sens and seed, then releases the lock', () => {
    const plan = firstPlan(34, 5);
    const p = newProgress(plan, 34, SHORT);
    const h = harness(p);
    h.begin();
    playAll(h, p);
    expect(h.ends).toEqual([{ kind: 'done' }]);
    expect(h.steps.map((s) => (s.step.kind === 'warmup' ? 'w' : s.step.index))).toEqual(['w', 0, 1, 2, 3, 4, 5, 6, 7, 8, 9]);
    expect(currentStep(p)).toBeNull();
    expect(p.warmupLog!.cfg).toMatchObject({ kind: 'finder-warmup', durationMs: 1000, seed: plan.warmupSeed });
    expect(p.warmupLog!.cfg.degPerCount).toBe(dpc(34));
    p.logs.forEach((log, i) => {
      expect(log!.cfg).toMatchObject({ kind: 'finder-block', seed: plan.blockSeeds[i], flicks: 6, unscored: 2 });
      expect(log!.cfg.degPerCount).toBe(dpc(plan.values[plan.order[i]]));
    });
    expect(h.input.unlocks).toBe(1);
    expect(p.raw).toBe(true);
  });

  it('each block resets deps.frames', () => {
    const p = newProgress(firstPlan(34, 5), 34, SHORT);
    const h = harness(p);
    const reset = vi.spyOn(h.frames, 'reset');
    h.begin();
    playAll(h, p);
    expect(reset).toHaveBeenCalledTimes(1 + BLOCKS_PER_SESSION); // the warm-up and each block
  });

  it('opens each block on a countdown that names it, block k / 10, never its sens; the HUD shows its place and flicks done and returned from', () => {
    const p = newProgress(firstPlan(34, 5), 34, SHORT);
    const h = harness(p, { countdownMs: BETWEEN_BLOCKS_MS });
    h.begin();
    // The warm-up: its time left counts down.
    h.frame(START + FRAME);
    expect(h.hud.step.textContent).toBe('1.0');
    h.until(() => h.steps.length === 2);
    expect(h.steps[1].step).toEqual({ kind: 'block', index: 0 });
    h.frame(h.clock.now + FRAME);
    expect(h.cueHud.cue.textContent).toBe('3');
    expect(h.cueHud.note.textContent).toBe('block 1 / 10');
    expect(h.hud.step.textContent).toBe('1 / 10');
    expect(h.hud.count.textContent).toBe('0 / 6');
    h.frame(h.steps[1].at + 1100);
    expect(h.cueHud.cue.textContent).toBe('2');
    // No text shown in a block names a sens value.
    const shown = [h.cueHud.cue, h.cueHud.note, h.hud.step, h.hud.count].map((e) => e.textContent).join(' ');
    for (const v of p.plan.values) expect(shown).not.toContain(v.toFixed(1));
    playOpened(h, p, BETWEEN_BLOCKS_MS, 3); // the centre, a flick, the centre
    h.frame(h.steps[1].at + BETWEEN_BLOCKS_MS + 20000);
    expect(h.hud.count.textContent).toBe('1 / 6');
    expect(h.cueHud.cue.textContent).toBe('');
    expect(h.cueHud.note.textContent).toBe('');
  });

  it('the count is of flicks returned from: after the last flick it is one short, and the block is still on', () => {
    const p = newProgress(firstPlan(34, 5), 34, SHORT);
    const h = harness(p, { countdownMs: BETWEEN_BLOCKS_MS });
    h.begin();
    h.until(() => h.steps.length === 2);
    // The centre, then six flicks with the five returns between them: every flick clicked, the last return not.
    playOpened(h, p, BETWEEN_BLOCKS_MS, 12);
    h.frame(h.steps[1].at + BETWEEN_BLOCKS_MS + 30000);
    expect(h.hud.count.textContent).toBe('5 / 6');
    expect(h.steps).toHaveLength(2);
    expect(h.ends).toEqual([]);
  });

  it('losing the lock mid-block pauses; resuming plays that block again with a fresh seed and keeps the finished ones', () => {
    const plan = firstPlan(34, 5);
    const p = newProgress(plan, 34, SHORT);
    const h = harness(p);
    h.begin();
    let played = 0;
    while (h.steps.length < 4) {
      if (h.steps.length > played) {
        played = h.steps.length;
        playOpened(h, p, CD);
      }
      h.frame(h.clock.now + FRAME);
    }
    // Block 3 (index 2) has opened: half of it, then the lock goes.
    expect(h.steps[3].step).toEqual({ kind: 'block', index: 2 });
    playOpened(h, p, CD, 5);
    h.frame(h.clock.now + FRAME);
    const kept = [p.logs[0], p.logs[1]];
    h.input.loseLock();
    expect(h.ends).toEqual([{ kind: 'paused', step: { kind: 'block', index: 2 } }]);
    expect(p.logs[2]).toBeNull();
    // Nothing more happens while paused.
    h.frame(h.clock.now + 5000);
    expect(h.steps).toHaveLength(4);

    // Resume under a new lock.
    h.ends.length = 0;
    h.begin(true);
    expect(h.steps[4].step).toEqual({ kind: 'block', index: 2 });
    expect(stepConfig(p, { kind: 'block', index: 2 }, dpc).seed).toBe(stepSeed(plan, { kind: 'block', index: 2 }, 1));
    playAll(h, p);
    expect(h.ends).toEqual([{ kind: 'done' }]);
    expect(p.logs[0]).toBe(kept[0]);
    expect(p.logs[1]).toBe(kept[1]);
    expect(p.logs[2]!.cfg.seed).toBe(stepSeed(plan, { kind: 'block', index: 2 }, 1));
    expect(p.logs[3]!.cfg.seed).toBe(plan.blockSeeds[3]);
  });

  it('losing the lock in the countdown before a block, or in the warm-up, pauses at that step', () => {
    const p = newProgress(firstPlan(34, 5), 34, SHORT);
    const h = harness(p);
    h.begin();
    h.frame(START + FRAME);
    h.input.loseLock();
    expect(h.ends).toEqual([{ kind: 'paused', step: { kind: 'warmup' } }]);
    expect(p.warmupLog).toBeNull();
    h.ends.length = 0;
    h.begin();
    h.until(() => h.steps.length === 3);
    h.frame(h.clock.now + FRAME);
    h.input.loseLock();
    expect(h.ends).toEqual([{ kind: 'paused', step: { kind: 'block', index: 0 } }]);
    expect(p.warmupLog).not.toBeNull();
    expect(p.restarts).toEqual([1, 1, 0, 0, 0, 0, 0, 0, 0, 0, 0]);
  });

  it('a block stopped at its time cap is played again at once with a fresh seed, without pausing', () => {
    const plan = firstPlan(34, 5);
    const p = newProgress(plan, 34, SHORT);
    const h = harness(p);
    h.begin();
    h.until(() => h.steps.length === 2);
    // Block 1 waits with no click until its 120 s cap.
    h.until(() => h.steps.length === 3, 130000);
    expect(h.ends).toEqual([]);
    expect(h.steps[2].step).toEqual({ kind: 'block', index: 0 });
    expect(stepConfig(p, { kind: 'block', index: 0 }, dpc).seed).toBe(stepSeed(plan, { kind: 'block', index: 0 }, 1));
    expect(p.logs[0]).toBeNull();
  });

  it('records raw input as off if any step was played without it', () => {
    const p = newProgress(firstPlan(34, 5), 34, SHORT);
    const h = harness(p, { raw: false });
    h.begin();
    playAll(h, p);
    expect(p.raw).toBe(false);
  });

  it('abort stops it without an end, releasing the lock unless kept', () => {
    const p = newProgress(firstPlan(34, 5), 34, SHORT);
    const h = harness(p);
    const r = h.begin();
    h.frame(START + FRAME);
    r.abort(true);
    expect(h.input.unlocks).toBe(0);
    h.frame(START + 5000);
    expect(h.ends).toEqual([]);
    const r2 = h.begin();
    r2.abort();
    expect(h.input.unlocks).toBe(1);
  });

  it('a default session: 45 s warm-up and ten 3 s countdowns of fixed time, the rest is flicks', () => {
    const p = newProgress(firstPlan(34, 5), 34);
    const h = harness(p, { countdownMs: BETWEEN_BLOCKS_MS });
    h.begin();
    playAll(h, p, BETWEEN_BLOCKS_MS, true);
    const total = h.clock.now - START;
    // Block play time: from the clock's start to the last click, as logged.
    let blocks = 0;
    for (const log of p.logs) blocks += log!.t[log!.n - 1];
    const fixed = total - blocks;
    const planned = WARMUP_MS + BLOCKS_PER_SESSION * BETWEEN_BLOCKS_MS + BETWEEN_BLOCKS_MS; // the warm-up's own countdown too
    expect(fixed).toBeGreaterThanOrEqual(planned);
    // At most a few frames per step lost to frame boundaries.
    expect(fixed).toBeLessThan(planned + 11 * 3 * FRAME + 1000);
    const flicks = BLOCKS_PER_SESSION * 20;
    // For the report: the scripted player's mean cycle (centre, flick, click) and the whole session.
    console.log(`fixed ${(fixed / 1000).toFixed(1)} s, per flick ${(blocks / flicks / 1000).toFixed(2)} s, session ${(total / 1000).toFixed(1)} s`);
  });

  it("each block's log comes from the pool and is given back", () => {
    const take = vi.spyOn(LOG_POOL, 'take');
    try {
      const p = newProgress(firstPlan(34, 5), 34, SHORT);
      const h = harness(p);
      h.begin();
      expect(LOG_POOL.lent).toBe(true);
      playAll(h, p);
      expect(h.ends).toEqual([{ kind: 'done' }]);
      // The warm-up and ten blocks each ask the pool once; once it has grown to a block's size it lends it every time.
      expect(take).toHaveBeenCalledTimes(11);
      const lent = take.mock.results.map((r) => r.value !== null);
      expect(lent.slice(2).every(Boolean)).toBe(true);
      expect(LOG_POOL.lent).toBe(false);
      // The saved logs are copies, not the pool's arrays, and each keeps its own events.
      const kept = LOG_POOL.take(1)!;
      for (const log of p.logs) {
        expect(log!.t.buffer).not.toBe(kept.t.buffer);
        expect(log!.n).toBeGreaterThan(0);
      }
      LOG_POOL.give(kept);
      expect(new Set(p.logs.map((l) => Array.from(l!.t).join())).size).toBe(p.logs.length);
    } finally {
      take.mockRestore();
    }
  });

  it('a lost lock gives the block log back', () => {
    const p = newProgress(firstPlan(34, 5), 34, SHORT);
    const h = harness(p);
    h.begin();
    expect(LOG_POOL.lent).toBe(true);
    h.input.loseLock();
    expect(h.ends).toEqual([{ kind: 'paused', step: { kind: 'warmup' } }]);
    expect(LOG_POOL.lent).toBe(false);
  });
});
