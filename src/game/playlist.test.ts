import { describe, expect, it } from 'vitest';
import { FakeInput } from '../input';
import type { Arena } from '../render/arena';
import { repairStep, stepConfig, type Preset } from '../preset';
import { anglesTo, replay, type Aim, type DrillId, type Target } from '../sim';
import { stepSeed } from '../preset/playlist';
import { COUNTDOWN_MS, startPlaylist, type PlaylistEnd, type PlaylistHooks, type PlaylistOptions } from './playlist';
import type { SessionDeps, StartOn } from './session';

const START = 1000;
const SEED = 42;
const K = 0.01;
const STEP_MS = 5000;

function preset(steps: unknown[]): Preset {
  return { id: 'p', name: 'p', steps: steps.map(repairStep), createdAt: '', updatedAt: '' };
}

const three = preset([
  { drill: 'gridshot', durationMs: STEP_MS },
  { drill: 'flicks', durationMs: STEP_MS },
  { drill: 'tracking', durationMs: STEP_MS },
]);

type Event = ['step', number, number, DrillId] | ['countdown', number, number, DrillId, number];

function harness(p: Preset, countdownMs?: number, start?: StartOn, startCountdownMs?: number, pitch?: 'streak' | null, extra: Pick<PlaylistOptions, 'resume'> & Pick<PlaylistHooks, 'onStepEnd' | 'stepNote'> = {}) {
  const input = new FakeInput();
  /** Each sound fired, with its step. */
  const fired: [event: string, step: number | undefined][] = [];
  let unlocks = 0;
  input.unlock = () => {
    unlocks++;
  };
  let targets: readonly Target[] = [];
  const aims: Aim[] = [];
  const targetCounts: number[] = [];
  /** What the arena answers to needsRender; a test sets it. True by default: every frame draws. */
  let needsRender = () => true;
  /** Runs inside each render, as the arena's own render clears its flag. */
  let onRender = () => {};
  const arena: Arena = {
    miss() {},
    clearMarks: () => false,
    pop() {},
    setTargets(t) {
      targets = t;
    },
    render(aim) {
      onRender();
      aims.push({ ...aim });
      targetCounts.push(targets.length);
    },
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
    needsRender: () => needsRender(),
    gpuMs: () => null,
    desynchronized: () => false,
    dispose() {},
  };
  const clock = { now: START };
  let pending: ((t: number) => void) | null = null;
  let nextId = 1;
  const deps: SessionDeps = {
    input,
    arena,
    sfx: { fire: (e, step) => fired.push([e, step]) },
    hud: {
      time: { textContent: '' } as HTMLElement,
      primary: { textContent: '' } as HTMLElement,
      secondary: { textContent: '' } as HTMLElement,
      cue: { textContent: '', dataset: {} } as unknown as HTMLElement,
      note: { textContent: '' } as HTMLElement,
    },
    now: () => clock.now,
    raf: (cb) => {
      pending = cb;
      return nextId++;
    },
    cancelRaf: () => {
      pending = null;
    },
  };
  const events: Event[] = [];
  /** aims.length when each step started: the next render is that step's first frame. */
  const stepRenderAt: number[] = [];
  const ends: PlaylistEnd[] = [];
  const playlist = startPlaylist(
    p,
    SEED,
    K,
    true,
    deps,
    {
      onStepStart(index, total, drill) {
        events.push(['step', index, total, drill]);
        stepRenderAt.push(aims.length);
      },
      onCountdown(index, total, drill, secondsLeft) {
        events.push(['countdown', index, total, drill, secondsLeft]);
      },
      onStepEnd: extra.onStepEnd,
      stepNote: extra.stepNote,
    },
    (e) => ends.push(e),
    { countdownMs, start, startCountdownMs, pitch, resume: extra.resume },
  );
  const frame = (at: number) => {
    clock.now = at;
    const cb = pending;
    pending = null;
    cb?.(at);
  };
  /** Frames every 16 ms from the current time until `until` (absolute) or the playlist ends. */
  const runUntil = (until: number) => {
    while (clock.now < until && ends.length === 0) frame(clock.now + 16);
  };
  return {
    input,
    fired,
    events,
    ends,
    aims,
    targetCounts,
    stepRenderAt,
    playlist,
    frame,
    runUntil,
    clock,
    cue: deps.hud.cue!,
    note: deps.hud.note!,
    targets: () => targets,
    unlocks: () => unlocks,
    arenaRender: (f: () => void) => {
      onRender = f;
    },
    setNeedsRender: (f: () => boolean) => {
      needsRender = f;
    },
    hasPending: () => pending !== null,
  };
}

/** Whether the playlist is in a countdown: the last event is a countdown one. */
const inCountdown = (h: ReturnType<typeof harness>) => h.events[h.events.length - 1][0] === 'countdown';

describe('startPlaylist', () => {
  it('runs the steps in order with their own configs, each replaying to its result', () => {
    const h = harness(three);
    h.runUntil(START + 60000);
    expect(h.ends).toHaveLength(1);
    const end = h.ends[0];
    if (end.kind !== 'finished') throw new Error('expected finished');
    expect(end.raw).toBe(true);
    expect(end.steps).toHaveLength(3);
    end.steps.forEach((s, i) => {
      expect(s.cfg).toEqual(stepConfig(three, i, SEED, K));
      expect(s.result.drill).toBe(three.steps[i].drill);
      expect(s.log.cfg.seed).toBe(stepConfig(three, i, SEED, K).seed);
      expect(replay(s.log)).toEqual(s.result);
    });
    expect(h.hasPending()).toBe(false);
  });

  it('reports step positions and counts each countdown down 3, 2, 1', () => {
    const h = harness(three);
    h.runUntil(START + 60000);
    expect(h.events).toEqual([
      ['step', 0, 3, 'gridshot'],
      ['countdown', 1, 3, 'flicks', 3],
      ['countdown', 1, 3, 'flicks', 2],
      ['countdown', 1, 3, 'flicks', 1],
      ['step', 1, 3, 'flicks'],
      ['countdown', 2, 3, 'tracking', 3],
      ['countdown', 2, 3, 'tracking', 2],
      ['countdown', 2, 3, 'tracking', 1],
      ['step', 2, 3, 'tracking'],
    ]);
  });

  it('waits COUNTDOWN_MS between steps, and none before the first or after the last', () => {
    expect(COUNTDOWN_MS).toBe(3000);
    const h = harness(three);
    while (!inCountdown(h)) h.frame(h.clock.now + 16);
    const countdownAt = h.clock.now; // the frame step 0 ended on
    expect(countdownAt - START).toBeGreaterThanOrEqual(STEP_MS);
    expect(countdownAt - START).toBeLessThan(STEP_MS + 16);
    while (inCountdown(h)) h.frame(h.clock.now + 16);
    expect(h.clock.now - countdownAt).toBeGreaterThanOrEqual(COUNTDOWN_MS);
    expect(h.clock.now - countdownAt).toBeLessThan(COUNTDOWN_MS + 32);
    h.runUntil(START + 60000);
    const end = h.ends[0];
    if (end.kind !== 'finished') throw new Error('expected finished');
    expect(h.events[h.events.length - 1]).toEqual(['step', 2, 3, 'tracking']);
  });

  it('honours a shorter countdown length', () => {
    const h = harness(three, 500);
    h.runUntil(START + 60000);
    expect(h.events.filter((e) => e[0] === 'countdown')).toEqual([
      ['countdown', 1, 3, 'flicks', 1],
      ['countdown', 2, 3, 'tracking', 1],
    ]);
    expect(h.ends[0].kind).toBe('finished');
  });

  it('delivers input during a countdown to no run and no log, and shows the centre view with no targets', () => {
    const h = harness(three);
    h.frame(START + 16);
    while (h.ends.length === 0) {
      h.frame(h.clock.now + 16);
      if (inCountdown(h)) {
        h.input.emitMove(h.clock.now + 1, 300, 200);
        h.input.emitDown(h.clock.now + 2);
        expect(h.aims[h.aims.length - 1]).toEqual({ yaw: 0, pitch: 0 });
        expect(h.targetCounts[h.targetCounts.length - 1]).toBe(0);
      }
    }
    const end = h.ends[0];
    if (end.kind !== 'finished') throw new Error('expected finished');
    for (const s of end.steps) {
      expect(s.log.n).toBe(0);
      expect(s.result.shots).toBe(0);
    }
  });

  it('starts each step with the aim at centre', () => {
    const h = harness(three);
    h.frame(START + 16);
    while (h.ends.length === 0) {
      h.frame(h.clock.now + 16);
      // move the aim away throughout the first step and every countdown
      if (h.stepRenderAt.length === 1 || inCountdown(h)) {
        h.input.emitMove(h.clock.now + 1, 0, 0);
        h.input.emitMove(h.clock.now + 2, 400, -300);
      }
    }
    expect(h.stepRenderAt).toHaveLength(3);
    for (const at of h.stepRenderAt) expect(h.aims[at]).toEqual({ yaw: 0, pitch: 0 });
    expect(h.aims.some((a) => a.yaw !== 0)).toBe(true);
  });

  it('drops the first movement sample after the lock only: later steps keep every sample', () => {
    // The stale first delta comes from taking the lock, which happens once for the whole playlist.
    const h = harness(three);
    for (let step = 0; step < 3; step++) {
      while (h.events[h.events.length - 1][0] !== 'step' || h.events[h.events.length - 1][1] !== step) h.frame(h.clock.now + 16);
      h.input.emitMove(h.clock.now + 1, 50, 0);
      h.input.emitMove(h.clock.now + 2, 100, 0);
      h.frame(h.clock.now + 16);
      expect(h.aims[h.aims.length - 1]).toEqual({ yaw: step === 0 ? -1 : -1.5, pitch: 0 });
    }
  });

  it('pauses on lock loss mid-step, with no further callbacks', () => {
    const h = harness(three);
    h.runUntil(START + 2000);
    h.input.loseLock();
    expect(h.ends).toEqual([{ kind: 'paused', index: 0, done: [] }]);
    const events = h.events.length;
    const renders = h.aims.length;
    h.frame(h.clock.now + 16);
    h.frame(START + 60000);
    expect(h.events).toHaveLength(events);
    expect(h.aims).toHaveLength(renders);
    expect(h.ends).toHaveLength(1);
    expect(h.hasPending()).toBe(false);
    h.input.loseLock();
    expect(h.ends).toHaveLength(1);
  });

  it('pauses on lock loss mid-countdown, with no further callbacks', () => {
    const h = harness(three);
    h.runUntil(START + STEP_MS + 1000);
    expect(inCountdown(h)).toBe(true);
    h.input.loseLock();
    expect(h.ends).toHaveLength(1);
    expect(h.ends[0]).toMatchObject({ kind: 'paused', index: 1 });
    const events = h.events.length;
    const renders = h.aims.length;
    for (let i = 0; i < 400; i++) h.frame(h.clock.now + 16);
    expect(h.events).toHaveLength(events);
    expect(h.aims).toHaveLength(renders);
    expect(h.ends).toHaveLength(1);
  });

  it('abort() stops a countdown without calling onEnd and releases the lock once', () => {
    const h = harness(three);
    h.runUntil(START + STEP_MS + 1000);
    expect(inCountdown(h)).toBe(true);
    h.playlist.abort();
    expect(h.hasPending()).toBe(false);
    expect(h.unlocks()).toBe(1);
    const events = h.events.length;
    for (let i = 0; i < 400; i++) h.frame(h.clock.now + 16);
    h.playlist.abort();
    h.input.loseLock();
    expect(h.events).toHaveLength(events);
    expect(h.ends).toEqual([]);
    expect(h.unlocks()).toBe(1);
  });

  it('holds the lock across steps and releases it once, at the end', () => {
    const h = harness(three);
    while (h.ends.length === 0) {
      expect(h.unlocks()).toBe(0);
      h.frame(h.clock.now + 16);
    }
    expect(h.unlocks()).toBe(1);
  });

  it('a sudden-death step that ends early is followed by the countdown and the next step', () => {
    const p = preset([
      { drill: 'gridshot', durationMs: STEP_MS, modifiers: { suddenDeath: true } },
      { drill: 'precision', durationMs: STEP_MS },
    ]);
    const h = harness(p);
    h.frame(START + 16);
    h.input.emitMove(START + 20, 0, 0);
    h.input.emitMove(START + 21, 0, -100000); // straight up, off every target
    h.input.emitDown(START + 22); // a miss ends the step
    h.input.emitDown(START + 23);
    h.frame(START + 32);
    expect(h.events[h.events.length - 1]).toEqual(['countdown', 1, 2, 'precision', 3]);
    h.runUntil(START + 60000);
    expect(h.events.map((e) => e[0])).toEqual(['step', 'countdown', 'countdown', 'countdown', 'step']);
    const end = h.ends[0];
    if (end.kind !== 'finished') throw new Error('expected finished');
    const first = end.steps[0];
    expect(first.result.endedAtMs).toBeLessThan(STEP_MS);
    expect(first.result.shots).toBe(1);
    expect(first.log.n).toBe(2);
    expect(replay(first.log)).toEqual(first.result);
    expect(end.steps[1].result.endedAtMs).toBe(STEP_MS);
  });

  it("pitch reaches every step: under 'streak' a later step's hits climb with its streak; without it they play at 0", () => {
    const p = preset([
      { drill: 'flicks', durationMs: STEP_MS },
      { drill: 'gridshot', durationMs: STEP_MS },
    ]);
    for (const [pitch, want] of [
      ['streak', [1, 2]],
      [undefined, [0, 0]],
    ] as const) {
      const h = harness(p, undefined, undefined, undefined, pitch);
      while (h.events[h.events.length - 1][0] !== 'step' || h.events[h.events.length - 1][1] !== 1) h.frame(h.clock.now + 16);
      h.frame(h.clock.now + 16);
      h.input.emitMove(h.clock.now + 1, 0, 0);
      let aim = { yaw: 0, pitch: 0 };
      for (let i = 0; i < 2; i++) {
        const t = h.targets()[0];
        const to = anglesTo(t.x, t.y, t.z);
        const dx = Math.round(-(to.yaw - aim.yaw) / K);
        const dy = Math.round(-(to.pitch - aim.pitch) / K);
        aim = { yaw: aim.yaw - dx * K, pitch: aim.pitch - dy * K };
        h.input.emitMove(h.clock.now + 2, dx, dy);
        h.input.emitDown(h.clock.now + 3);
        h.frame(h.clock.now + 16);
      }
      expect(h.fired, String(pitch)).toEqual(want.map((step) => ['hit', step]));
    }
  });

  it('plays a hit in a later step at the targets of that step', () => {
    const p = preset([
      { drill: 'flicks', durationMs: STEP_MS },
      { drill: 'gridshot', durationMs: STEP_MS },
    ]);
    const h = harness(p);
    while (h.events[h.events.length - 1][0] !== 'step' || h.events[h.events.length - 1][1] !== 1) h.frame(h.clock.now + 16);
    h.frame(h.clock.now + 16);
    const t = h.targets()[0];
    const want = anglesTo(t.x, t.y, t.z);
    h.input.emitMove(h.clock.now + 1, 0, 0);
    h.input.emitMove(h.clock.now + 2, Math.round(-want.yaw / K), Math.round(-want.pitch / K));
    h.input.emitDown(h.clock.now + 3);
    h.runUntil(START + 60000);
    const end = h.ends[0];
    if (end.kind !== 'finished') throw new Error('expected finished');
    expect(end.steps[1].result.hits).toBe(1);
    expect(replay(end.steps[1].log)).toEqual(end.steps[1].result);
  });

  it('first shot: every step waits with its targets shown, after the countdown between steps, until its first click', () => {
    const h = harness(three, undefined, 'first shot');
    for (let step = 0; step < 3; step++) {
      while (h.events[h.events.length - 1][0] !== 'step' || h.events[h.events.length - 1][1] !== step) h.frame(h.clock.now + 16);
      const opened = h.clock.now;
      h.runUntil(opened + 3 * STEP_MS);
      expect(h.ends, `step ${step}`).toHaveLength(0);
      expect(h.events[h.events.length - 1], `step ${step}`).toEqual(['step', step, 3, three.steps[step].drill]);
      expect(h.targetCounts[h.targetCounts.length - 1], `step ${step}`).toBeGreaterThan(0);
      expect(h.cue.textContent, `step ${step}`).toBe('');
      expect(h.cue.dataset.waiting, `step ${step}`).toBe('first shot');
      h.input.emitMove(h.clock.now + 1, 200, 0);
      h.input.emitDown(h.clock.now + 2);
      h.frame(h.clock.now + 16);
      expect(h.cue.textContent, `step ${step}`).toBe('');
      expect(h.cue.dataset.waiting, `step ${step}`).toBeUndefined();
    }
    h.runUntil(h.clock.now + STEP_MS + 100);
    const end = h.ends[0];
    if (end.kind !== 'finished') throw new Error('expected finished');
    end.steps.forEach((s, i) => {
      expect(Array.from(s.log.t.slice(0, 2)), `step ${i}`).toEqual(i === 0 ? [0] : [0, 0]);
      expect(replay(s.log)).toEqual(s.result);
    });
    expect(end.steps[0].result.shots).toBe(1);
    expect(end.steps[2].result.shots).toBe(0); // tracking: the click only started it
  });

  it('countdown: the first step counts down as a single drill does, naming nothing', () => {
    const h = harness(three, 500, 'countdown', 1000);
    expect(h.events).toEqual([['step', 0, 3, 'gridshot']]);
    expect(h.cue.textContent).toBe('1');
    expect(h.note.textContent).toBe('');
    h.frame(START + 16);
    expect(h.targetCounts[h.targetCounts.length - 1]).toBeGreaterThan(0);
    h.frame(START + 1016);
    expect(h.cue.textContent).toBe('');
    expect(h.cue.dataset.waiting).toBeUndefined();
  });

  it('countdown: a later step starts at once in its own countdown over its targets, which names it; no pause before it', () => {
    // The pause between steps (500 here) is not used: the step's countdown (1000) is the only wait.
    const h = harness(three, 500, 'countdown', 1000);
    const opened: number[] = [START];
    for (let step = 1; step < 3; step++) {
      while (h.events.length <= step) h.frame(h.clock.now + 16);
      opened.push(h.clock.now);
      // Opened on the frame the previous step ended: its countdown, then its length.
      expect(opened[step] - opened[step - 1], `step ${step}`).toBeGreaterThanOrEqual(1000 + STEP_MS);
      expect(opened[step] - opened[step - 1], `step ${step}`).toBeLessThan(1000 + STEP_MS + 16);
      expect(h.events[step]).toEqual(['step', step, 3, three.steps[step].drill]);
      expect(h.cue.textContent, `step ${step}`).toBe('1');
      expect(h.note.textContent, `step ${step}`).toBe(`next ${three.steps[step].drill}`);
      h.frame(h.clock.now + 16);
      expect(h.targetCounts[h.targetCounts.length - 1], `step ${step}`).toBeGreaterThan(0);
      h.frame(opened[step] + 1000);
      expect(h.cue.textContent, `step ${step}`).toBe('');
      expect(h.cue.dataset.waiting, `step ${step}`).toBeUndefined();
      expect(h.note.textContent, `step ${step}`).toBe('');
    }
    h.runUntil(START + 60000);
    expect(h.events.every((e) => e[0] === 'step')).toBe(true);
    const end = h.ends[0];
    if (end.kind !== 'finished') throw new Error('expected finished');
    for (const s of end.steps) expect(replay(s.log)).toEqual(s.result);
  });

  it('countdown: clicks that end a step neither start nor shoot the next one; moves aim it from run time 0', () => {
    const p = preset([
      { drill: 'gridshot', durationMs: STEP_MS },
      { drill: 'gridshot', durationMs: STEP_MS },
    ]);
    const h = harness(p, 500, 'countdown', 1000);
    while (h.events.length < 2) h.frame(h.clock.now + 16);
    const opened = h.clock.now;
    // Spam right through the end of step 0 (late ones stamped before step 1 opened, too), then aim at
    // a target of step 1 and keep clicking.
    h.input.emitDown(opened - 3);
    for (let t = 1; t < 400; t += 25) h.input.emitDown(opened + t);
    h.frame(opened + 16);
    const tg = h.targets()[0];
    const want = anglesTo(tg.x, tg.y, tg.z);
    h.input.emitMove(opened + 420, Math.round(-want.yaw / K), Math.round(-want.pitch / K));
    for (let t = 430; t < 1000; t += 25) h.input.emitDown(opened + t);
    h.frame(opened + 990);
    expect(h.cue.textContent).toBe('1');
    h.runUntil(opened + 1000 + STEP_MS + 100);
    const end = h.ends[0];
    if (end.kind !== 'finished') throw new Error('expected finished');
    const next = end.steps[1];
    expect(next.result.shots).toBe(0);
    expect(next.result.endedAtMs).toBe(STEP_MS);
    expect(Array.from(next.log.kind)).toEqual([0]);
    expect(Array.from(next.log.t)).toEqual([0]);
    expect(replay(next.log)).toEqual(next.result);
  });

  it('first shot: the pause between steps names the next drill; the step itself names nothing', () => {
    const h = harness(three, 500, 'first shot');
    h.frame(START + 16);
    h.input.emitDown(START + 300);
    while (h.events.length < 2) h.frame(h.clock.now + 16);
    expect(h.events[1]).toEqual(['countdown', 1, 3, 'flicks', 1]);
    while (h.events.length < 3) h.frame(h.clock.now + 16);
    expect(h.events[2]).toEqual(['step', 1, 3, 'flicks']);
    expect(h.cue.textContent).toBe('');
    expect(h.cue.dataset.waiting).toBe('first shot');
    expect(h.note.textContent).toBe('');
  });

  it('abort(true) stops it and leaves the lock held, for a restart in place', () => {
    const h = harness(three, undefined, 'first shot');
    h.frame(START + 16);
    h.playlist.abort(true);
    expect(h.unlocks()).toBe(0);
    expect(h.hasPending()).toBe(false);
    expect(h.ends).toHaveLength(0);
    h.input.loseLock();
    expect(h.ends).toHaveLength(0);
  });

  it('the pause draws its first frame, then only when the arena needs it', () => {
    const h = harness(three);
    h.setNeedsRender(() => false);
    while (!inCountdown(h)) h.frame(h.clock.now + 16);
    // The frame that ended the step opened the pause and drew its first frame, empty, although nothing was due.
    const pauseAt = h.aims.length;
    expect(h.targetCounts[pauseAt - 1]).toBe(0);
    for (let i = 0; i < 20; i++) h.frame(h.clock.now + 16);
    expect(h.aims.length).toBe(pauseAt);
    h.setNeedsRender(() => true);
    h.frame(h.clock.now + 16);
    expect(h.aims.length).toBe(pauseAt + 1);
    h.runUntil(START + 60000);
    expect(h.ends[0].kind).toBe('finished');
  });

  it('every pause between steps draws its own first frame', () => {
    const h = harness(three, 500);
    h.setNeedsRender(() => false);
    let pauses = 0;
    let wasIn = false;
    let opened = 0;
    while (h.ends.length === 0) {
      h.frame(h.clock.now + 16);
      const now = inCountdown(h);
      if (now && !wasIn) {
        pauses++;
        expect(h.targetCounts[h.targetCounts.length - 1]).toBe(0); // the pause's first frame, drawn as it opened
      }
      if (now && !wasIn) opened = h.aims.length;
      // the next step started with no render since the pause's first: one frame in all
      if (!now && wasIn) expect(h.stepRenderAt[pauses]).toBe(opened);
      wasIn = now;
    }
    expect(pauses).toBe(2);
  });

  it('the pause draws again after a resize, and not otherwise', () => {
    const h = harness(three);
    // The arena's own flag: set by a resize that changed the size, cleared by a render.
    let dirty = true;
    h.setNeedsRender(() => dirty);
    h.arenaRender(() => {
      dirty = false;
    });
    while (!inCountdown(h)) h.frame(h.clock.now + 16);
    const drawn = h.aims.length;
    for (let i = 0; i < 10; i++) h.frame(h.clock.now + 16);
    expect(h.aims.length).toBe(drawn); // an unchanged size: nothing drawn
    dirty = true; // a resize
    h.frame(h.clock.now + 16);
    expect(h.aims.length).toBe(drawn + 1);
    for (let i = 0; i < 10; i++) h.frame(h.clock.now + 16);
    expect(h.aims.length).toBe(drawn + 1);
  });

  it('lock lost mid step 2 of 3 pauses at index 1 with one done step', () => {
    const h = harness(three);
    h.runUntil(START + STEP_MS + COUNTDOWN_MS + 1000);
    expect(h.events[h.events.length - 1]).toEqual(['step', 1, 3, 'flicks']);
    h.input.loseLock();
    const end = h.ends[0];
    if (end.kind !== 'paused') throw new Error('expected paused');
    expect(end.index).toBe(1);
    expect(end.done).toHaveLength(1);
    expect(end.done[0].cfg).toEqual(stepConfig(three, 0, SEED, K));
    expect(h.unlocks()).toBe(0);
  });

  it('lock lost in the pause before step 3 pauses at index 2 with two done steps', () => {
    const h = harness(three);
    while (!(inCountdown(h) && h.events[h.events.length - 1][1] === 2)) h.frame(h.clock.now + 16);
    h.input.loseLock();
    const end = h.ends[0];
    if (end.kind !== 'paused') throw new Error('expected paused');
    expect(end.index).toBe(2);
    expect(end.done).toHaveLength(2);
  });

  it('resume plays only the remaining steps, keeps the passed done objects, and seeds step 2 as before', () => {
    const h1 = harness(three);
    h1.runUntil(START + STEP_MS + COUNTDOWN_MS + 1000);
    h1.input.loseLock();
    const paused = h1.ends[0];
    if (paused.kind !== 'paused') throw new Error('expected paused');
    const h = harness(three, undefined, undefined, undefined, undefined, { resume: { index: paused.index, done: paused.done } });
    expect(h.events).toEqual([['step', 1, 3, 'flicks']]);
    h.runUntil(START + 60000);
    expect(h.events.filter((e) => e[0] === 'step').map((e) => e[1])).toEqual([1, 2]);
    const end = h.ends[0];
    if (end.kind !== 'finished') throw new Error('expected finished');
    expect(end.steps).toHaveLength(3);
    expect(end.steps[0]).toBe(paused.done[0]);
    expect(end.steps[1].cfg.seed).toBe(stepSeed(SEED, 1));
    expect(end.steps[1].log.cfg.seed).toBe(stepSeed(SEED, 1));
  });

  it('onStepEnd fires once per finished step, including the last, with its result', () => {
    const calls: [number, string][] = [];
    const h = harness(three, undefined, undefined, undefined, undefined, { onStepEnd: (i, r) => calls.push([i, r.drill]) });
    h.runUntil(START + 60000);
    const end = h.ends[0];
    if (end.kind !== 'finished') throw new Error('expected finished');
    expect(calls).toEqual([[0, 'gridshot'], [1, 'flicks'], [2, 'tracking']]);
  });

  it('countdown: stepNote(1) names step 2', () => {
    const h = harness(three, 500, 'countdown', 1000, undefined, { stepNote: (i) => (i === 1 ? 'x' : `n${i}`) });
    while (h.events.length < 2) h.frame(h.clock.now + 16);
    expect(h.note.textContent).toBe('x');
  });
});
