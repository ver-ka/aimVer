import { afterEach, describe, expect, it, vi } from 'vitest';
import { FakeInput, type InputSink } from '../input';
import type { Arena } from '../render/arena';
import { ARCADE_TARGETS_MAX, LOG_POOL } from '../sim/log';
import {
  DRILL_IDS,
  anglesTo,
  EV_DOWN,
  EV_INCOMING,
  EV_MOVE,
  EV_STOP,
  EV_TARGET,
  EV_UP,
  isSwitchDrill,
  LogWriter,
  mulberry32,
  replay,
  resolveParams,
  Run,
  TICK_MS,
  trackingAim,
  unpackIncoming,
  type Aim,
  type ArcadeWin,
  type AttackKind,
  type DrillId,
  type Incoming,
  type Level,
  type RunConfig,
  type RunLog,
  type Target,
} from '../sim';
import { STANDING_ALIVE, TELEGRAPH_MS } from '../sim/arcade/tuning';
import { badShape } from '../account/verify';
import { countsTo } from '../../e2e/scripts';
import { encodeLog } from '../account/wire';
import { analyzeRun } from '../stats';
import { FrameStats, frameReadout } from './frames';
import { FIRST_SHOT_GUARD_MS, START_COUNTDOWN_MS, startSession, startTask, type SessionDeps, type SessionEnd, type StartOn, type Task, type TaskHud } from './session';

const START = 1000;

// Every harness session is ended after its test: a live one holds the shared log pool's lease.
const opened: { abort(): void }[] = [];
afterEach(() => {
  for (const s of opened.splice(0)) s.abort();
});

function harness(
  cfg: RunConfig,
  raw = true,
  keepLock = false,
  sharedHud?: SessionDeps['hud'],
  start?: StartOn,
  countdownMs?: number,
  note?: string,
  freshLock?: boolean,
  more: {
    microClock?: boolean;
    openAt?: number;
    frames?: FrameStats;
    renderMs?: number[];
    onStreak?: (n: number) => void;
    startAt?: number;
    keepOnLockLoss?: boolean;
    onLive?: (score: number) => void;
    pitch?: 'streak' | null;
    onBlackout?: (on: boolean) => void;
    onFrame?: () => void;
  } = {},
) {
  const input = new FakeInput();
  // Every sink the session sets, so a test can call one after the session let it go.
  const sinks: InputSink[] = [];
  const setSink = input.setSink.bind(input);
  input.setSink = (sink) => {
    if (sink) sinks.push(sink);
    setSink(sink);
  };
  const calls = { render: 0, setTargets: 0, hits: 0, misses: 0, tracks: 0 };
  // Each sound fired with its step, and each cue and end in the order they came.
  const fired: [event: string, step: number | undefined][] = [];
  const timeline: string[] = [];
  let targets: readonly Target[] = [];
  const aims: Aim[] = [];
  const pops: [number, number, number, number][] = [];
  /** Every miss mark's direction, copied. */
  const marks: { x: number; y: number; z: number }[] = [];
  /** Whether a miss mark is live in the fake arena: a miss starts one, clearMarks ends them. */
  let marksLive = false;
  /** What the arena was told of gold and fog, in order. */
  const visual: string[] = [];
  let goldFn: ((id: number) => boolean) | null = null;
  /** The health reader the arena was last given, and every call that set or cleared one. */
  let healthFn: ((i: number) => number) | null = null;
  const healthCalls: ('fn' | 'null')[] = [];
  const arena: Arena = {
    setHealth(f) {
      healthCalls.push(f === null ? 'null' : 'fn');
      healthFn = f;
    },
    setGold(f) {
      visual.push(f === null ? 'gold null' : 'gold fn');
      goldFn = f;
    },
    setFog(n, f) {
      visual.push(`fog ${n} ${f}`);
    },
    resetFog() {
      visual.push('fog reset');
    },
    pop(x, y, z, r) {
      pops.push([x, y, z, r]);
    },
    miss(dir) {
      marks.push({ x: dir.x, y: dir.y, z: dir.z });
      marksLive = true;
    },
    clearMarks() {
      const was = marksLive;
      marksLive = false;
      return was;
    },
    setTargets(t) {
      calls.setTargets++;
      targets = t;
    },
    render(aim) {
      calls.render++;
      aims.push({ ...aim });
      clock.now += more.renderMs?.[calls.render - 1] ?? 0;
    },
    resize() {},
    setRenderScale() {},
    setVerticalFov() {},
    setMarker() {},
    setDisplay() {},
    drawInfo: (out) => out,
    needsRender: () => true,
    gpuMs: () => null,
    desynchronized: () => false,
    dispose() {},
  };
  const clock = { now: more.openAt ?? START };
  let pending: ((t: number) => void) | null = null;
  let nextId = 1;
  let cancelled = 0;
  const hud = sharedHud ?? {
    time: { textContent: '' } as HTMLElement,
    primary: { textContent: '' } as HTMLElement,
    secondary: { textContent: '' } as HTMLElement,
    cue: { textContent: 'x', dataset: {} } as unknown as HTMLElement,
    note: { textContent: 'x' } as HTMLElement,
  };
  const deps: SessionDeps = {
    input,
    arena,
    sfx: {
      fire: (e, step) => {
        if (e === 'hit') calls.hits++;
        else if (e === 'miss') calls.misses++;
        else calls.tracks++;
        fired.push([e, step]);
      },
      cue: (name) => timeline.push(`cue ${name}`),
    },
    hud,
    frames: more.frames,
    now: () => clock.now,
    raf: (cb) => {
      pending = cb;
      return nextId++;
    },
    cancelRaf: () => {
      pending = null;
      cancelled++;
    },
  };
  const ends: SessionEnd[] = [];
  const onEnd = (e: SessionEnd) => {
    timeline.push(`end ${e.kind}`);
    ends.push(e);
  };
  const session = startSession(cfg, raw, deps, onEnd, {
    keepLock,
    start,
    countdownMs,
    note,
    freshLock,
    microClock: more.microClock,
    onStreak: more.onStreak,
    startAt: more.startAt,
    keepOnLockLoss: more.keepOnLockLoss,
    onLive: more.onLive,
    pitch: more.pitch,
    onBlackout: more.onBlackout,
    onFrame: more.onFrame,
  });
  opened.push(session);
  /** Runs one frame at absolute time `at`. */
  const frame = (at: number) => {
    clock.now = at;
    const cb = pending;
    pending = null;
    cb?.(at);
  };
  return {
    input,
    calls,
    aims,
    pops,
    marks,
    visual,
    gold: () => goldFn,
    health: () => healthFn,
    healthCalls,
    hud,
    ends,
    session,
    frame,
    /** Sets deps.now() with no frame. */
    setNow: (at: number) => {
      clock.now = at;
    },
    sinks,
    fired,
    timeline,
    targets: () => targets,
    hasPending: () => pending !== null,
    cancelled: () => cancelled,
  };
}

const gridshot: RunConfig = { drill: 'gridshot', seed: 7, durationMs: 3000, degPerCount: 0.01 };

describe('startSession', () => {
  it('finishes after durationMs and the log replays to the same result', () => {
    const h = harness(gridshot);
    h.input.emitMove(START + 1, 0, 0); // first sample after lock is dropped
    h.frame(START + 16);
    let aim = { yaw: 0, pitch: 0 };
    let ts = START + 20;
    for (let i = 0; i < 6; i++) {
      const t = h.targets()[i % h.targets().length];
      const want = anglesTo(t.x, t.y, t.z);
      const dx = Math.round(-(want.yaw - aim.yaw) / gridshot.degPerCount);
      const dy = Math.round(-(want.pitch - aim.pitch) / gridshot.degPerCount);
      h.input.emitMove(ts, dx, dy);
      aim = { yaw: aim.yaw - dx * gridshot.degPerCount, pitch: aim.pitch - dy * gridshot.degPerCount };
      h.input.emitDown(ts + 1);
      h.input.emitMove(ts + 2, 300, 0); // and a miss
      aim = { yaw: aim.yaw - 3, pitch: aim.pitch };
      h.input.emitDown(ts + 3);
      ts += 100;
      h.frame(ts);
    }
    h.frame(START + 3100);

    expect(h.ends).toHaveLength(1);
    const end = h.ends[0];
    if (end.kind !== 'finished') throw new Error('expected finished');
    expect(end.result.shots).toBe(12);
    expect(end.result.hits).toBe(6);
    expect(h.calls.hits).toBe(6);
    expect(replay(end.log)).toEqual(end.result);
    expect(end.raw).toBe(true);
    expect(h.hasPending()).toBe(false);
  });

  it('passes raw: false through to the finished event', () => {
    const h = harness({ ...gridshot, durationMs: 100 }, false);
    h.frame(START + 200);
    expect(h.ends[0]).toMatchObject({ kind: 'finished', raw: false });
  });

  it('aborts on lock loss and renders nothing after', () => {
    const h = harness(gridshot);
    h.frame(START + 16);
    const renders = h.calls.render;
    h.input.loseLock();
    h.frame(START + 32);
    h.frame(START + 4000);
    expect(h.ends).toEqual([{ kind: 'aborted' }]);
    expect(h.calls.render).toBe(renders);
  });

  it('writes the remaining time as frames advance, and abort cancels the pending frame', () => {
    const h = harness(gridshot);
    h.frame(START + 16);
    expect(h.hud.time.textContent).toBe('3.0');
    h.frame(START + 1250);
    expect(h.hud.time.textContent).toBe('1.8');
    expect(h.hasPending()).toBe(true);
    h.session.abort();
    expect(h.hasPending()).toBe(false);
    expect(h.cancelled()).toBe(1);
    h.frame(START + 2000);
    expect(h.hud.time.textContent).toBe('1.8');
    expect(h.ends).toEqual([]);
  });

  it('shows the running score and accuracy for gridshot: up on a hit, down on a miss', () => {
    const h = harness(gridshot);
    h.input.emitMove(START + 1, 0, 0);
    h.frame(START + 16);
    expect(h.hud.primary.textContent).toBe('0');
    const target = h.targets()[0];
    const want = anglesTo(target.x, target.y, target.z);
    h.input.emitMove(START + 20, Math.round(-want.yaw / 0.01), Math.round(-want.pitch / 0.01));
    h.input.emitDown(START + 21);
    h.frame(START + 24);
    expect(h.hud.primary.textContent).toBe('100');
    expect(h.hud.secondary.textContent).toBe('100%');
    h.input.emitDown(START + 25); // the respawned target is elsewhere: a miss
    h.frame(START + 32);
    expect(h.hud.primary.textContent).toBe('50');
    expect(h.hud.secondary.textContent).toBe('50%');
  });

  it('onStreak: the hit streak as it changes, 0 again on a miss; a session without it is the same run', () => {
    const streaks: number[] = [];
    const h = harness(gridshot, true, false, undefined, undefined, undefined, undefined, undefined, { onStreak: (n) => streaks.push(n) });
    const plain = harness(gridshot);
    expect(streaks).toEqual([0]); // the opening value
    for (const s of [h, plain]) {
      s.input.emitMove(START + 1, 0, 0);
      s.frame(START + 16);
    }
    for (let i = 0; i < 2; i++) {
      for (const s of [h, plain]) {
        const target = s.targets()[0];
        const want = anglesTo(target.x, target.y, target.z);
        const aim = s.aims[s.aims.length - 1];
        s.input.emitMove(START + 20 + 10 * i, Math.round(-(want.yaw - aim.yaw) / 0.01), Math.round(-(want.pitch - aim.pitch) / 0.01));
        s.input.emitDown(START + 21 + 10 * i);
        s.frame(START + 24 + 10 * i);
      }
    }
    expect(streaks).toEqual([0, 1, 2]);
    for (const s of [h, plain]) {
      s.input.emitDown(START + 45); // a miss
      s.frame(START + 48);
      s.frame(START + 64); // nothing new: not called again
    }
    expect(streaks).toEqual([0, 1, 2, 0]);
    expect(h.hud.primary.textContent).toBe(plain.hud.primary.textContent);
    expect(h.hud.secondary.textContent).toBe(plain.hud.secondary.textContent);
    for (const s of [h, plain]) {
      s.frame(START + 4000);
    }
    const [a, b] = [h.ends[0], plain.ends[0]];
    expect(a.kind === 'finished' && b.kind === 'finished' && a.result).toEqual(b.kind === 'finished' && b.result);
  });

  it('shows the running score for precision', () => {
    const h = harness({ ...gridshot, drill: 'precision' });
    h.input.emitMove(START + 1, 0, 0);
    h.frame(START + 16);
    const target = h.targets()[2];
    const want = anglesTo(target.x, target.y, target.z);
    h.input.emitMove(START + 20, Math.round(-want.yaw / 0.01), Math.round(-want.pitch / 0.01));
    h.input.emitDown(START + 21);
    h.frame(START + 32);
    expect(h.hud.primary.textContent).toBe('100');
    expect(h.hud.secondary.textContent).toBe('100%');
  });

  it('shows hits and accuracy for flicks', () => {
    const h = harness({ ...gridshot, drill: 'flicks' });
    h.input.emitMove(START + 1, 0, 0);
    h.frame(START + 16);
    h.input.emitDown(START + 20); // the opening target is straight ahead
    h.input.emitDown(START + 21); // the next one is off to the side: a miss
    h.frame(START + 32);
    expect(h.hud.primary.textContent).toBe('1');
    expect(h.hud.secondary.textContent).toBe('50%');
  });

  it('shows the clusters points falling between hits, kills of the count and accuracy', () => {
    const h = harness({ drill: 'clusters', seed: 7, durationMs: 120000, degPerCount: 0.01 });
    expect(h.hud.primary.textContent).toBe('0');
    expect(h.hud.time.textContent).toBe('0 / 150');
    expect(h.hud.secondary.textContent).toBe('0%');
    h.input.emitMove(START + 1, 0, 0);
    h.frame(START + 16);
    expect(h.hud.primary.textContent).toBe('0');
    let aim = { yaw: 0, pitch: 0 };
    const hitFirst = (ts: number) => {
      const t = h.targets()[0];
      const want = anglesTo(t.x, t.y, t.z);
      const dx = Math.round(-(want.yaw - aim.yaw) / 0.01);
      const dy = Math.round(-(want.pitch - aim.pitch) / 0.01);
      h.input.emitMove(ts, dx, dy);
      aim = { yaw: aim.yaw - dx * 0.01, pitch: aim.pitch - dy * 0.01 };
      h.input.emitDown(ts + 1);
    };
    hitFirst(START + 100);
    hitFirst(START + 200);
    h.input.emitMove(START + 300, 0, -100000);
    aim = { yaw: aim.yaw, pitch: Math.min(89, aim.pitch + 1000) };
    h.input.emitDown(START + 301); // straight up: a miss
    // 20 - 5 - 4
    h.frame(START + 400);
    expect(h.hud.primary.textContent).toBe('11');
    expect(h.hud.time.textContent).toBe('2 / 150');
    expect(h.hud.secondary.textContent).toBe('67%');
    // No input: the points fall with time, to 0 and no lower.
    h.frame(START + 1000);
    expect(h.hud.primary.textContent).toBe('5');
    h.frame(START + 1300);
    expect(h.hud.primary.textContent).toBe('2');
    h.frame(START + 5000);
    expect(h.hud.primary.textContent).toBe('0');
    expect(h.hud.time.textContent).toBe('2 / 150');
  });

  it('ends clusters on the last kill, inside the click, and shows the points and count it ended at', () => {
    const cfg: RunConfig = { drill: 'clusters', seed: 3, durationMs: 120000, degPerCount: 0.01, params: { total: 12 } };
    const h = harness(cfg);
    expect(h.hud.time.textContent).toBe('0 / 12');
    h.input.emitMove(START + 1, 0, 0);
    h.frame(START + 16);
    const mirror = new Run(cfg);
    let ts = START + 20;
    for (let i = 0; i < 12; i++) {
      const t = mirror.targets()[0];
      const want = anglesTo(t.x, t.y, t.z);
      const dx = Math.round(-(want.yaw - mirror.aim.yaw) / 0.01);
      const dy = Math.round(-(want.pitch - mirror.aim.pitch) / 0.01);
      mirror.move(ts - START, dx, dy);
      expect(mirror.down(ts - START + 1)).toBe(true);
      h.input.emitMove(ts, dx, dy);
      h.input.emitDown(ts + 1);
      ts += 333;
    }
    h.input.emitDown(ts); // after the end: neither logged nor applied
    h.frame(ts + 10);
    expect(h.ends).toHaveLength(1);
    const end = h.ends[0];
    if (end.kind !== 'finished') throw new Error('expected finished');
    expect(end.result).toMatchObject({ hits: 12, shots: 12 });
    expect(end.result.endedAtMs).toBe(mirror.result().endedAtMs);
    expect(end.result.endedAtMs).toBeLessThan(4000);
    expect(end.result.score).toBe(Math.round(120 - end.result.endedAtMs / 100));
    expect(replay(end.log)).toEqual(end.result);
    // The points as the run ended, not as of this later frame.
    expect(h.hud.primary.textContent).toBe(String(end.result.score));
    expect(h.hud.time.textContent).toBe('12 / 12');
  });

  it('pops at the hit target as it was before the hit, and never on a miss', () => {
    for (const drill of ['gridshot', 'flicks', 'precision'] as const) {
      const h = harness({ ...gridshot, drill });
      h.input.emitMove(START + 1, 0, 0);
      h.frame(START + 16);
      const t = h.targets()[0];
      const before: [number, number, number, number] = [t.x, t.y, t.z, t.r];
      const want = anglesTo(t.x, t.y, t.z);
      h.input.emitMove(START + 20, Math.round(-want.yaw / 0.01), Math.round(-want.pitch / 0.01));
      h.input.emitDown(START + 21);
      expect(h.pops).toEqual([before]);
      expect([t.x, t.y, t.z]).not.toEqual(before.slice(0, 3)); // the drill moved it
      h.input.emitMove(START + 22, 0, -100000); // straight up, off every target
      h.input.emitDown(START + 23);
      expect(h.pops).toHaveLength(1);
      expect(h.calls.hits).toBe(1);
    }
  });

  it('marks a miss along the aim, one per miss sound, never on a hit', () => {
    for (const drill of ['gridshot', 'flicks', 'precision'] as const) {
      const h = harness({ ...gridshot, drill });
      h.input.emitMove(START + 1, 0, 0);
      h.frame(START + 16);
      const t = h.targets()[0];
      const want = anglesTo(t.x, t.y, t.z);
      h.input.emitMove(START + 20, Math.round(-want.yaw / 0.01), Math.round(-want.pitch / 0.01));
      h.input.emitDown(START + 21);
      expect(h.calls.hits).toBe(1);
      expect(h.marks).toHaveLength(0);
      h.input.emitMove(START + 22, 0, -100000); // straight up, off every target
      h.input.emitDown(START + 23);
      expect(h.calls.misses).toBe(1);
      expect(h.marks).toHaveLength(1);
      expect(h.marks[0].y).toBeGreaterThan(0.999); // straight up, as far as the pitch clamp goes
      expect(Math.hypot(h.marks[0].x, h.marks[0].y, h.marks[0].z)).toBeCloseTo(1, 9);
    }
  });

  it('a run that ends or aborts with a live miss mark wipes it with one more render; without one, none', () => {
    for (const how of ['end', 'abort'] as const) {
      for (const missed of [true, false]) {
        const h = harness({ ...gridshot, durationMs: 1000 });
        h.input.emitMove(START + 1, 0, 0);
        h.frame(START + 16);
        if (missed) {
          h.input.emitMove(START + 20, 0, -100000); // straight up: a miss
          h.input.emitDown(START + 21);
        }
        h.frame(START + 32);
        const renders = h.calls.render;
        if (how === 'end') h.frame(START + 1100);
        else h.input.loseLock();
        // the end frame renders once itself; the wipe is one more
        const own = how === 'end' ? 1 : 0;
        expect(h.calls.render - renders, `${how} ${missed}`).toBe(own + (missed ? 1 : 0));
        expect(h.ends).toHaveLength(1);
      }
    }
  });

  it('tracking never marks a miss', () => {
    const h = harness({ ...gridshot, drill: 'tracking', durationMs: 1000 });
    h.input.emitMove(START + 1, 0, 0);
    h.frame(START + 16);
    h.input.emitMove(START + 20, 0, -100000);
    h.input.emitDown(START + 21);
    h.frame(START + 40);
    expect(h.marks).toHaveLength(0);
  });

  it('discards events stamped before the session started', () => {
    const h = harness(gridshot);
    h.input.emitMove(START - 5, 0, 0);
    h.input.emitDown(START - 4);
    h.input.emitMove(START + 1, 0, 0);
    h.input.emitMove(START + 2, 100, 0);
    h.frame(START + 3100);
    const end = h.ends[0];
    if (end.kind !== 'finished') throw new Error('expected finished');
    expect(end.result.shots).toBe(0);
    expect(Array.from(end.log.t)).toEqual([2]);
  });

  it('drops the first movement sample so a stale pre-lock delta never moves the aim', () => {
    const h = harness(gridshot);
    h.input.emitMove(START + 3, 132, 242);
    h.frame(START + 16);
    expect(h.aims[h.aims.length - 1]).toEqual({ yaw: 0, pitch: 0 });
    h.input.emitMove(START + 20, 100, 0);
    h.frame(START + 32);
    expect(h.aims[h.aims.length - 1]).toEqual({ yaw: -1, pitch: 0 });
  });

  it('replays exactly when events are stamped earlier than the last frame, by varying amounts', () => {
    const k = 0.01;
    const cfg: RunConfig = { drill: 'tracking', seed: 3, durationMs: 1000, degPerCount: k };
    const h = harness(cfg);
    h.input.emitMove(START + 1, 0, 0); // dropped first sample
    // Aim (in whole counts) alternates between the target's centre and just past its edge, so the
    // on-target tick count depends on exactly which ticks see which aim.
    let yawCounts = 0;
    let pitchCounts = 0;
    let at = START;
    for (let f = 1; f <= 64; f++) {
      at += f % 3 === 0 ? 15.3 : 16.7; // uneven frame times land on both sides of tick boundaries
      h.frame(at);
      const want = trackingAim(cfg.seed, at - START);
      const yaw = want.yaw + (f % 2 === 0 ? 0 : 2.3);
      const dx = Math.round(-yaw / k) - -yawCounts;
      yawCounts -= dx;
      const dy = Math.round(-want.pitch / k) - -pitchCounts;
      pitchCounts -= dy;
      // stamped before the frame that just ran, by a lag that changes every event
      h.input.emitMove(at - (f % 2 ? 14 : 1), dx, dy);
    }
    const end = h.ends[0];
    if (end.kind !== 'finished') throw new Error('expected finished');
    expect(end.result.onTargetPct).toBeGreaterThan(10);
    expect(end.result.onTargetPct).toBeLessThan(90);
    expect(replay(end.log)).toEqual(end.result);
  });

  it('never calls run.result() from the frame loop before the run finishes', () => {
    for (const cfg of [{ ...gridshot, durationMs: 1000 }, { ...gridshot, drill: 'tracking' as const, durationMs: 1000 }]) {
      const spy = vi.spyOn(Run.prototype, 'result');
      try {
        const h = harness(cfg);
        h.input.emitMove(START + 1, 0, 0);
        h.input.emitDown(START + 20);
        for (let at = START + 16; at < START + 1000; at += 16) h.frame(at);
        expect(h.ends).toHaveLength(0);
        expect(spy).not.toHaveBeenCalled();
        h.frame(START + 1100);
        expect(h.ends).toHaveLength(1);
        expect(spy).toHaveBeenCalledTimes(1);
      } finally {
        spy.mockRestore();
      }
    }
  });

  it('unlocks the input when the run finishes', () => {
    const h = harness({ ...gridshot, durationMs: 100 });
    let unlocks = 0;
    h.input.unlock = () => {
      unlocks++;
    };
    h.frame(START + 50);
    expect(unlocks).toBe(0);
    h.frame(START + 200);
    expect(h.ends[0]?.kind).toBe('finished');
    expect(unlocks).toBe(1);
  });

  it('with keepLock, leaves the lock held when the run finishes or is aborted', () => {
    for (const finish of [true, false]) {
      const h = harness({ ...gridshot, durationMs: 100 }, true, true);
      let unlocks = 0;
      h.input.unlock = () => {
        unlocks++;
      };
      if (finish) h.frame(START + 200);
      else h.session.abort();
      expect(h.ends).toHaveLength(finish ? 1 : 0);
      expect(unlocks).toBe(0);
      expect(h.hasPending()).toBe(false);
    }
  });

  it('ends a run that finishes inside an input handler: nothing after the ending click is logged or applied', () => {
    const cfg: RunConfig = { ...gridshot, durationMs: 5000, modifiers: { suddenDeath: true } };
    const spy = vi.spyOn(Run.prototype, 'result');
    try {
      const h = harness(cfg);
      h.input.emitMove(START + 1, 0, 0);
      h.frame(START + 16);
      const t = h.targets()[0];
      const want = anglesTo(t.x, t.y, t.z);
      h.input.emitMove(START + 20, Math.round(-want.yaw / 0.01), Math.round(-want.pitch / 0.01));
      h.input.emitDown(START + 21); // a hit
      h.input.emitMove(START + 30, 0, -100000); // straight up, off every target
      h.input.emitDown(START + 31); // a miss: sudden death ends the run here
      const aimAtEnd = h.aims.length;
      h.input.emitMove(START + 40, 500, 0);
      h.input.emitDown(START + 41);
      h.input.emitMove(START + 42, 0, 500);
      expect(h.pops).toHaveLength(1);
      expect(h.calls.hits).toBe(1);
      expect(h.hasPending()).toBe(true);
      h.frame(START + 48);
      expect(h.aims.length).toBe(aimAtEnd + 2); // the end frame, then the wipe of the ending miss's mark
      expect(h.aims[h.aims.length - 1].pitch).toBe(89); // the last applied move; nothing after the miss
      expect(h.ends).toHaveLength(1);
      expect(h.hasPending()).toBe(false);
      const end = h.ends[0];
      if (end.kind !== 'finished') throw new Error('expected finished');
      expect(end.result.endedAtMs).toBeLessThan(cfg.durationMs);
      expect(end.result.shots).toBe(2);
      expect(end.result.hits).toBe(1);
      expect(Array.from(end.log.kind)).toEqual([0, 1, 0, 1]);
      expect(Array.from(end.log.t)).toEqual([20, 21, 30, 31]);
      expect(spy).toHaveBeenCalledTimes(1);
      expect(replay(end.log)).toEqual(end.result);
      h.frame(START + 64);
      expect(h.ends).toHaveLength(1);
    } finally {
      spy.mockRestore();
    }
  });

  it('logs nothing stamped after a run ended on a tick (an expired target under sudden death)', () => {
    const cfg: RunConfig = { ...gridshot, durationMs: 5000, modifiers: { suddenDeath: true, lifetimeMs: 300 } };
    const h = harness(cfg);
    h.input.emitMove(START + 1, 0, 0); // dropped first sample
    h.frame(START + 16);
    // no frame between: the first target expires at a tick before these events, ending the run
    h.input.emitMove(START + 2000, 300, 0);
    h.input.emitDown(START + 2001);
    h.frame(START + 2016);
    const end = h.ends[0];
    if (end.kind !== 'finished') throw new Error('expected finished');
    expect(end.result.endedAtMs).toBeLessThan(2000);
    expect(end.log.n).toBe(0);
    expect(h.aims[h.aims.length - 1]).toEqual({ yaw: 0, pitch: 0 });
    expect(replay(end.log)).toEqual(end.result);
  });

  it('shows a target that expires with no click as a miss: score and accuracy change with no shot fired', () => {
    for (const drill of ['gridshot', 'precision', 'flicks'] as const) {
      const cfg: RunConfig = { drill, seed: 7, durationMs: 5000, degPerCount: 0.01, modifiers: { lifetimeMs: 300 } };
      const h = harness(cfg);
      h.input.emitMove(START + 1, 0, 0); // dropped first sample
      h.frame(START + 16);
      // one hit on the first listed target
      const t = h.targets()[0];
      const want = anglesTo(t.x, t.y, t.z);
      h.input.emitMove(START + 20, Math.round(-want.yaw / cfg.degPerCount), Math.round(-want.pitch / cfg.degPerCount));
      h.input.emitDown(START + 21);
      h.frame(START + 32);
      expect(h.hud.secondary.textContent, drill).toBe('100%');
      const scoreAfterHit = h.hud.primary.textContent;
      // then nothing: targets expire, and each one is a shot that missed
      h.frame(START + 2000);
      const mirror = new Run(cfg);
      mirror.move(20, Math.round(-want.yaw / cfg.degPerCount), Math.round(-want.pitch / cfg.degPerCount));
      mirror.down(21);
      mirror.advance(2000);
      expect(mirror.liveHits(), drill).toBe(1);
      expect(mirror.liveShots(), drill).toBeGreaterThan(1);
      expect(h.hud.secondary.textContent, drill).toBe(`${Math.round(100 / mirror.liveShots())}%`);
      if (drill === 'flicks') expect(h.hud.primary.textContent).toBe('1');
      else {
        expect(h.hud.primary.textContent, drill).toBe(String(mirror.liveScore()));
        expect(Number(h.hud.primary.textContent), drill).toBeLessThan(Number(scoreAfterHit));
      }
      // and the end result agrees with what the HUD last showed
      h.frame(START + 5016);
      const end = h.ends[0];
      if (end.kind !== 'finished') throw new Error('expected finished');
      expect(end.result.hits).toBe(1);
      expect(h.hud.secondary.textContent, drill).toBe(`${Math.round(100 * end.result.accuracy)}%`);
      expect(replay(end.log)).toEqual(end.result);
    }
  });

  it('without modifiers, still logs the first event stamped at or after the end but delivered before the last frame', () => {
    // Pins single-drill logs as they were: that event is a no-op for the run (it brings the run to its
    // end), replay agrees, and nothing after it is logged.
    const h = harness({ ...gridshot, durationMs: 100 });
    h.input.emitMove(START + 1, 0, 0);
    h.frame(START + 16);
    h.input.emitMove(START + 150, 10, 0);
    h.input.emitDown(START + 151);
    h.frame(START + 160);
    const end = h.ends[0];
    if (end.kind !== 'finished') throw new Error('expected finished');
    expect(Array.from(end.log.t)).toEqual([150]);
    expect(Array.from(end.log.kind)).toEqual([0]);
    expect(end.result.shots).toBe(0);
    expect(replay(end.log)).toEqual(end.result);
  });

  it('counts the fatal miss and shows when the run ended on its last HUD frame', () => {
    const cfg: RunConfig = { ...gridshot, durationMs: 5000, modifiers: { suddenDeath: true } };
    const h = harness(cfg);
    h.input.emitMove(START + 1, 0, 0);
    h.frame(START + 16);
    const t = h.targets()[0];
    const want = anglesTo(t.x, t.y, t.z);
    h.input.emitMove(START + 20, Math.round(-want.yaw / 0.01), Math.round(-want.pitch / 0.01));
    h.input.emitDown(START + 21); // a hit
    h.input.emitMove(START + 30, 0, -100000);
    h.input.emitDown(START + 31); // the fatal miss
    h.frame(START + 1500); // a late frame: the timer must show the end, not this frame's time
    const end = h.ends[0];
    if (end.kind !== 'finished') throw new Error('expected finished');
    expect(h.hud.primary.textContent).toBe(String(end.result.score));
    expect(h.hud.secondary.textContent).toBe('50%');
    expect(h.hud.time.textContent).toBe((Math.ceil((cfg.durationMs - end.result.endedAtMs) / 100) / 10).toFixed(1));
    expect(h.hud.time.textContent).toBe('5.0');
  });

  it("writes every HUD element on a session's first frame, even when a value equals the previous session's last", () => {
    const hud = {
      time: { textContent: '' } as HTMLElement,
      primary: { textContent: '' } as HTMLElement,
      secondary: { textContent: '' } as HTMLElement,
    };
    const first = harness({ ...gridshot, durationMs: 100 }, true, false, hud);
    first.frame(START + 200);
    expect([hud.primary.textContent, hud.secondary.textContent, hud.time.textContent]).toEqual(['0', '0%', '0.0']);
    const second = harness({ ...gridshot, durationMs: 100 }, true, false, hud);
    expect([hud.primary.textContent, hud.secondary.textContent, hud.time.textContent]).toEqual(['0', '0%', '0.1']);
    // something else (a late React commit) overwrites the elements before the first frame
    hud.primary.textContent = 'X';
    hud.secondary.textContent = 'X';
    hud.time.textContent = 'X';
    second.frame(START + 16);
    expect([hud.primary.textContent, hud.secondary.textContent, hud.time.textContent]).toEqual(['0', '0%', '0.1']);
  });

  it('resets the HUD numbers when a session starts', () => {
    const hud = {
      time: { textContent: '450' } as HTMLElement,
      primary: { textContent: '450' } as HTMLElement,
      secondary: { textContent: '71%' } as HTMLElement,
    };
    harness({ ...gridshot, drill: 'tracking', durationMs: 5000 }, true, false, hud);
    expect([hud.primary.textContent, hud.secondary.textContent, hud.time.textContent]).toEqual(['0%', '', '5.0']);
  });

  it('the session resets deps.frames when it opens and records each rAF timestamp and its work', () => {
    const frames = new FrameStats();
    frames.frame(0);
    frames.frame(500); // a previous session's interval
    const h = harness(gridshot, true, false, undefined, undefined, undefined, undefined, undefined, { frames });
    h.frame(START + 0);
    h.frame(START + 7);
    h.frame(START + 14);
    const out = frameReadout();
    expect(frames.read(out)).toBe(true);
    expect(out.frames).toBe(2);
    expect(out.worstMs).toBe(7);
    expect(out.scriptMs).toBe(0); // the clock stands still within a frame
  });

  it('records the work of the finishing frame too', () => {
    const frames = new FrameStats();
    const h = harness({ ...gridshot, durationMs: 100 }, true, false, undefined, undefined, undefined, undefined, undefined, { frames, renderMs: [1, 5] });
    h.frame(START + 8);
    h.frame(START + 200);
    expect(h.ends).toHaveLength(1);
    const out = frameReadout();
    expect(frames.read(out)).toBe(true);
    expect(out.scriptMs).toBe(3); // the mean of 1 and 5: the finishing frame's work counts
  });

  it('the session clears the counter when it stops, finished or aborted', () => {
    const el = { textContent: '' } as HTMLElement;
    for (const how of ['finished', 'aborted', 'lock lost'] as const) {
      const frames = new FrameStats();
      frames.counter(el);
      const h = harness({ ...gridshot, durationMs: 1000 }, true, false, undefined, undefined, undefined, undefined, undefined, { frames });
      for (let i = 0; i <= 80; i++) h.frame(START + i * 7);
      expect(el.textContent).toMatch(/^fps \d+$/);
      if (how === 'finished') h.frame(START + 2000);
      else if (how === 'aborted') h.session.abort();
      else h.input.loseLock();
      expect(el.textContent).toBe('');
      expect(frames.counter(el)).toBe(el); // the element stays for the next session
    }
  });

  it('a session without deps.frames runs as before', () => {
    const h = harness({ ...gridshot, durationMs: 100 });
    h.frame(START + 8);
    h.frame(START + 200);
    expect(h.ends).toHaveLength(1);
  });
});

/** Counts that turn the aim from `aim` onto target `t`. */
describe('startSession waiting to start', () => {
  it('first shot: moves turn the view while the clock stands still', () => {
    const h = harness(gridshot, true, false, undefined, 'first shot');
    expect(h.hud.cue?.textContent).toBe('');
    expect(h.hud.cue?.dataset.waiting).toBe('first shot');
    h.input.emitMove(START + 1, 0, 0); // dropped first sample, as in a run
    h.input.emitMove(START + 10, 100, 0);
    h.frame(START + 16);
    expect(h.aims[h.aims.length - 1]).toEqual({ yaw: -1, pitch: 0 });
    expect(h.targets().length).toBeGreaterThan(0);
    // far past the run's length, nothing has run: no time, no end
    h.input.emitMove(START + 5000, 0, -50);
    for (let at = START + 32; at < START + 10000; at += 500) h.frame(at);
    expect(h.aims[h.aims.length - 1]).toEqual({ yaw: -1, pitch: 0.5 });
    expect(h.hud.time.textContent).toBe('3.0');
    expect([h.hud.primary.textContent, h.hud.secondary.textContent]).toEqual(['0', '0%']);
    expect(h.hud.cue?.textContent).toBe('');
    expect(h.hud.cue?.dataset.waiting).toBe('first shot');
    expect(h.ends).toHaveLength(0);
    expect(h.hasPending()).toBe(true);
    h.session.abort();
    expect(h.ends).toHaveLength(0);
    // an aborted wait leaves no stale mark for the next session's wait to be mistaken for
    expect(h.hud.cue?.dataset.waiting).toBeUndefined();
  });

  it('mirrored: the waiting view turns the other way and the run starts from the drawn aim', () => {
    const cfg: RunConfig = { ...gridshot, variant: { mirror: true } };
    const h = harness(cfg, true, false, undefined, 'first shot');
    h.input.emitMove(START + 1, 0, 0); // dropped first sample
    h.input.emitMove(START + 10, 50, 0);
    h.frame(START + 16);
    const drawn = h.aims[h.aims.length - 1];
    expect(drawn).toEqual({ yaw: 50 * cfg.degPerCount, pitch: 0 });
    h.input.emitDown(START + 500);
    h.frame(START + 516);
    expect(h.aims[h.aims.length - 1].yaw).toBe(drawn.yaw);
    h.frame(START + 500 + 3000);
    const end = h.ends[0];
    if (end.kind !== 'finished') throw new Error('expected finished');
    expect(Array.from(end.log.dx)).toEqual([50, 0]); // the raw counts are logged
    expect(replay(end.log)).toEqual(end.result);
  });

  it('first shot: the first click starts the clock at its own time and is a shot', () => {
    const h = harness(gridshot, true, false, undefined, 'first shot');
    h.input.emitMove(START + 1, 0, 0);
    h.frame(START + 16);
    const [dx, dy] = countsTo({ yaw: 0, pitch: 0 }, h.targets()[0], gridshot.degPerCount);
    h.input.emitMove(START + 400, dx, dy);
    h.frame(START + 900);
    const click = START + 1000;
    h.input.emitDown(click); // on the target: a hit, at run time 0
    expect(h.calls.hits).toBe(1);
    expect(h.pops).toHaveLength(1);
    expect(h.hud.cue?.textContent).toBe('');
    expect(h.hud.cue?.dataset.waiting).toBe('first shot');
    h.frame(click + 16);
    expect(h.hud.cue?.textContent).toBe('');
    expect(h.hud.cue?.dataset.waiting).toBeUndefined();
    expect(h.hud.primary.textContent).toBe('100');
    expect(h.hud.secondary.textContent).toBe('100%');
    expect(h.hud.time.textContent).toBe('3.0');
    h.frame(click + 1250);
    expect(h.hud.time.textContent).toBe('1.8');
    h.input.emitDown(click + 1300); // the target has moved: a miss
    h.frame(click + 2999);
    expect(h.ends).toHaveLength(0);
    h.frame(click + 3000);
    const end = h.ends[0];
    if (end.kind !== 'finished') throw new Error('expected finished');
    expect(end.result.shots).toBe(2);
    expect(end.result.hits).toBe(1);
    expect(Array.from(end.log.t)).toEqual([0, 0, 1300]);
    expect(Array.from(end.log.kind)).toEqual([0, 1, 1]);
    expect(replay(end.log)).toEqual(end.result);
    expect(analyzeRun(end.log).result).toEqual(end.result);
  });

  it('first shot: a first click that misses still starts the clock and counts as a miss', () => {
    const h = harness(gridshot, true, false, undefined, 'first shot');
    h.input.emitMove(START + 1, 0, 0);
    h.input.emitMove(START + 2, 0, -100000); // straight up, off every target
    h.input.emitDown(START + 500);
    h.frame(START + 3500);
    const end = h.ends[0];
    if (end.kind !== 'finished') throw new Error('expected finished');
    expect(end.result).toMatchObject({ shots: 1, hits: 0 });
    expect(replay(end.log)).toEqual(end.result);
  });

  it('first shot, tracking: the first click only starts it', () => {
    const cfg: RunConfig = { drill: 'tracking', seed: 3, durationMs: 1000, degPerCount: 0.01 };
    const h = harness(cfg, true, false, undefined, 'first shot');
    h.frame(START + 16);
    const before = h.targets().map((t) => ({ ...t }));
    expect(before).toHaveLength(1);
    h.input.emitMove(START + 1, 0, 0);
    h.input.emitMove(START + 50, 30, -20);
    h.frame(START + 800);
    // the target has not moved: no tick has run
    expect(h.targets().map((t) => ({ ...t }))).toEqual(before);
    expect(h.hud.primary.textContent).toBe('0%');
    h.input.emitDown(START + 900);
    h.frame(START + 1500);
    expect(h.ends).toHaveLength(0);
    h.frame(START + 1900);
    const end = h.ends[0];
    if (end.kind !== 'finished') throw new Error('expected finished');
    expect(end.result.shots).toBe(0);
    expect(replay(end.log)).toEqual(end.result);
    expect(analyzeRun(end.log).result).toEqual(end.result);
  });

  it('countdown: shows 3, 2, 1, ignores clicks, applies moves at 0, and starts the clock when it reaches 0', () => {
    const h = harness(gridshot, true, false, undefined, 'countdown');
    expect(START_COUNTDOWN_MS).toBe(3000);
    expect(h.hud.cue?.textContent).toBe('3');
    expect(h.hud.cue?.dataset.waiting).toBe('countdown');
    h.input.emitMove(START + 1, 0, 0);
    h.frame(START + 16);
    const [dx, dy] = countsTo({ yaw: 0, pitch: 0 }, h.targets()[0], gridshot.degPerCount);
    h.input.emitDown(START + 100); // ignored
    h.frame(START + 1100);
    expect(h.hud.cue?.textContent).toBe('2');
    h.input.emitMove(START + 1200, dx, dy);
    h.input.emitDown(START + 1300); // on target, still ignored
    h.frame(START + 2500);
    expect(h.hud.cue?.textContent).toBe('1');
    expect(h.calls.hits).toBe(0);
    expect([h.hud.primary.textContent, h.hud.secondary.textContent, h.hud.time.textContent]).toEqual(['0', '0%', '3.0']);
    // the clock starts at open + 3000 exactly, whenever the frame that sees it runs
    h.frame(START + 3016);
    expect(h.hud.cue?.textContent).toBe('');
    expect(h.hud.cue?.dataset.waiting).toBeUndefined();
    expect(h.hud.time.textContent).toBe('3.0');
    h.input.emitDown(START + 3020); // a hit at run time 20
    h.frame(START + 4250);
    expect(h.hud.time.textContent).toBe('1.8');
    h.frame(START + 5999);
    expect(h.ends).toHaveLength(0);
    h.frame(START + 6000);
    const end = h.ends[0];
    if (end.kind !== 'finished') throw new Error('expected finished');
    expect(end.result).toMatchObject({ shots: 1, hits: 1 });
    expect(Array.from(end.log.t)).toEqual([0, 20]);
    expect(Array.from(end.log.kind)).toEqual([0, 1]);
    expect(replay(end.log)).toEqual(end.result);
    expect(analyzeRun(end.log).result).toEqual(end.result);
  });

  it('countdown: an event stamped after it reached 0 counts at its own run time, even before a frame sees it', () => {
    const h = harness(gridshot, true, false, undefined, 'countdown', 500);
    expect(h.hud.cue?.textContent).toBe('1');
    h.input.emitMove(START + 1, 0, 0);
    h.frame(START + 16);
    h.input.emitMove(START + 520, 10, 0);
    expect(h.hud.cue?.textContent).toBe('1'); // the next frame empties it
    h.input.emitDown(START + 530);
    h.frame(START + 3600);
    const end = h.ends[0];
    if (end.kind !== 'finished') throw new Error('expected finished');
    expect(Array.from(end.log.t)).toEqual([20, 30]);
    expect(end.result.shots).toBe(1);
  });

  it('discards events stamped before it opened, and drops the first sample after the lock, while waiting', () => {
    for (const start of ['first shot', 'countdown'] as const) {
      const h = harness(gridshot, true, false, undefined, start);
      h.input.emitMove(START - 5, 0, 0);
      h.input.emitDown(START - 4);
      expect(h.hud.cue?.dataset.waiting, start).toBe(start);
      h.input.emitMove(START + 3, 132, 242); // stale: dropped
      h.frame(START + 16);
      expect(h.aims[h.aims.length - 1], start).toEqual({ yaw: 0, pitch: 0 });
      h.input.emitMove(START + 20, 100, 0);
      h.frame(START + 32);
      expect(h.aims[h.aims.length - 1], start).toEqual({ yaw: -1, pitch: 0 });
    }
  });

  it('losing the lock while waiting aborts, and abort while waiting ends nothing', () => {
    for (const start of ['first shot', 'countdown'] as const) {
      const h = harness(gridshot, true, false, undefined, start);
      h.frame(START + 16);
      h.input.loseLock();
      expect(h.ends, start).toEqual([{ kind: 'aborted' }]);
      expect(h.hasPending(), start).toBe(false);
    }
  });

  it('abort(true) leaves the lock held, for a restart in place', () => {
    const h = harness(gridshot, true, false, undefined, 'first shot');
    let unlocks = 0;
    h.input.unlock = () => {
      unlocks++;
    };
    h.frame(START + 16);
    h.session.abort(true);
    expect(unlocks).toBe(0);
    expect(h.hasPending()).toBe(false);
    expect(h.ends).toHaveLength(0);
    const g = harness(gridshot, true, false, undefined, 'first shot');
    g.input.unlock = () => {
      unlocks++;
    };
    g.session.abort();
    expect(unlocks).toBe(1);
  });

  it('a session started now has no cue', () => {
    const h = harness(gridshot);
    expect(h.hud.cue?.textContent).toBe('');
    expect(h.hud.cue?.dataset.waiting).toBeUndefined();
    expect(h.hud.note?.textContent).toBe('');
  });

  it('shows its note while waiting, beside the countdown, and empties it with the cue when the clock starts', () => {
    const h = harness(gridshot, true, false, undefined, 'countdown', 1000, 'next gridshot');
    expect(h.hud.note?.textContent).toBe('next gridshot');
    h.frame(START + 16);
    h.frame(START + 900);
    expect(h.hud.cue?.textContent).toBe('1');
    expect(h.hud.note?.textContent).toBe('next gridshot');
    h.frame(START + 1016);
    expect(h.hud.cue?.textContent).toBe('');
    expect(h.hud.cue?.dataset.waiting).toBeUndefined();
    expect(h.hud.note?.textContent).toBe('');
    // started by an input event before any frame sees it, too
    const g = harness(gridshot, true, false, undefined, 'countdown', 500, 'next flicks');
    g.input.emitMove(START + 600, 1, 0);
    expect(g.hud.note?.textContent).toBe('next flicks'); // emptied by the next frame, not the handler
    g.frame(START + 616);
    expect(g.hud.note?.textContent).toBe('');
    // without a note, the element is emptied whatever it showed
    const f = harness(gridshot, true, false, undefined, 'countdown');
    expect(f.hud.note?.textContent).toBe('');
  });

  it('a long busy wait logs one move at run time 0, draws the aim the run starts from, and replays exactly', () => {
    for (const start of ['first shot', 'countdown'] as const) {
      const cfg: RunConfig = { drill: 'gridshot', seed: 4, durationMs: 2000, degPerCount: 0.022 };
      const wait = 60000;
      const h = harness(cfg, true, false, undefined, start, wait);
      h.input.emitMove(START + 1, 0, 0); // dropped
      const rand = mulberry32(17);
      // 8 kHz for a minute: sweeps, flings past the pitch clamp both ways and back.
      let ts = START + 2;
      for (let i = 0; i < 480000 && ts < START + wait - 100; i++, ts += 0.125) {
        const fling = i % 50000 === 0 ? (i % 100000 === 0 ? 1e6 : -1e6) : 0;
        h.input.emitMove(ts, Math.round((rand() - 0.5) * 40), Math.round((rand() - 0.5) * 30) + fling);
        if (i % 8000 === 0) h.frame(ts);
      }
      // Back off the clamp by a few counts: the view responds at once.
      h.input.emitMove(ts, 0, 1e7);
      h.frame(ts + 1);
      expect(h.aims[h.aims.length - 1].pitch, start).toBe(-89);
      h.input.emitMove(ts + 2, 0, -5);
      h.frame(ts + 3);
      const drawn = h.aims[h.aims.length - 1];
      expect(drawn.pitch, start).toBeGreaterThan(-89);
      expect(drawn.pitch, start).toBeCloseTo(-89 + 5 * cfg.degPerCount, 1);
      // Start, then play a little.
      const go = start === 'countdown' ? START + wait : ts + 10;
      if (start === 'first shot') h.input.emitDown(go);
      h.frame(go + 16);
      expect(h.aims[h.aims.length - 1], start).toEqual(drawn);
      h.input.emitMove(go + 100, 300, 200);
      h.input.emitDown(go + 200);
      h.frame(go + cfg.durationMs);
      const end = h.ends[0];
      if (end.kind !== 'finished') throw new Error('expected finished');
      const pre = Array.from(end.log.t).filter((t, i) => t === 0 && end.log.kind[i] === 0);
      expect(pre, start).toHaveLength(1);
      expect(end.log.n, start).toBe(start === 'first shot' ? 4 : 3);
      const mirror = new Run(cfg);
      mirror.move(0, end.log.dx[0], end.log.dy[0]);
      expect(mirror.aim, start).toEqual(drawn);
      expect(replay(end.log), start).toEqual(end.result);
      expect(analyzeRun(end.log).result, start).toEqual(end.result);
    }
  });

  it('a wait without movement logs nothing before the start', () => {
    const h = harness(gridshot, true, false, undefined, 'first shot');
    h.frame(START + 16);
    h.input.emitDown(START + 400);
    h.frame(START + 3400);
    const end = h.ends[0];
    if (end.kind !== 'finished') throw new Error('expected finished');
    expect(Array.from(end.log.kind)).toEqual([1]);
  });

  it('countdown: a click stamped before it ends is no shot, even when it arrives after a frame started the clock', () => {
    const h = harness(gridshot, true, false, undefined, 'countdown', 500);
    h.input.emitMove(START + 1, 0, 0);
    h.frame(START + 16);
    const [dx, dy] = countsTo({ yaw: 0, pitch: 0 }, h.targets()[0], gridshot.degPerCount);
    h.input.emitMove(START + 100, dx, dy);
    h.frame(START + 505); // the clock starts at START + 500
    h.input.emitDown(START + 499); // on a target, but stamped in the countdown
    expect(h.calls.hits).toBe(0);
    h.frame(START + 3600);
    const end = h.ends[0];
    if (end.kind !== 'finished') throw new Error('expected finished');
    expect(end.result.shots).toBe(0);
    expect(Array.from(end.log.kind)).toEqual([0]);
  });

  it(`first shot: clicks within ${FIRST_SHOT_GUARD_MS} ms of a fresh lock are ignored (a double click on the overlay)`, () => {
    const h = harness(gridshot, true, false, undefined, 'first shot');
    h.frame(START + 16);
    h.input.emitDown(START + 40);
    h.input.emitDown(START + FIRST_SHOT_GUARD_MS - 1);
    h.frame(START + FIRST_SHOT_GUARD_MS + 16);
    expect(h.hud.cue?.textContent).toBe('');
    expect(h.hud.cue?.dataset.waiting).toBe('first shot');
    expect(h.hud.time.textContent).toBe('3.0');
    h.input.emitDown(START + FIRST_SHOT_GUARD_MS);
    h.frame(START + FIRST_SHOT_GUARD_MS + 32);
    expect(h.hud.cue?.textContent).toBe('');
    expect(h.hud.cue?.dataset.waiting).toBeUndefined();
    h.frame(START + FIRST_SHOT_GUARD_MS + 3000);
    const end = h.ends[0];
    if (end.kind !== 'finished') throw new Error('expected finished');
    expect(end.result.shots).toBe(1);
    expect(Array.from(end.log.kind)).toEqual([1]);
    // Under a lock held from before (a later step, a restart in place), the first click counts at once.
    const g = harness(gridshot, true, false, undefined, 'first shot', undefined, undefined, false);
    g.input.emitDown(START + 5);
    g.frame(START + 16);
    expect(g.hud.cue?.textContent).toBe('');
    expect(g.hud.cue?.dataset.waiting).toBeUndefined();
  });
});

describe('startSession microClock', () => {
  const OPEN = 1000.1;
  const onGrid = (t: number): boolean => Math.round(t * 1000) / 1000 === t;

  /** A gridshot run opened at OPEN with the clock started at once, fed moves and clicks at event-like times. */
  function play(microClock?: boolean) {
    const h = harness(gridshot, true, false, undefined, 'now', undefined, undefined, false, { microClock, openAt: OPEN });
    h.input.emitMove(1004.1, 5, -3);
    h.input.emitMove(1010.123456789, 7, 2);
    h.input.emitDown(1010.9876543);
    h.frame(1016.6666667);
    const [dx, dy] = countsTo(h.aims[h.aims.length - 1], h.targets()[0], gridshot.degPerCount);
    h.input.emitMove(1020.0004999, dx, dy);
    h.input.emitDown(1020.0005001);
    h.frame(1033.3333333);
    for (let i = 0; i < 400; i++) h.input.emitMove(1040 + i * 7.3333333, i % 5, -(i % 3));
    h.input.emitDown(3999.99999);
    h.frame(OPEN + 3000.0004);
    const end = h.ends[0];
    if (end?.kind !== 'finished') throw new Error('expected finished');
    return { h, end };
  }

  it('logs and applies run time in whole microseconds', () => {
    const { h, end } = play(true);
    expect(end.log.t[0]).toBe(4);
    expect(end.log.t[1]).toBe(10.023);
    for (let i = 0; i < end.log.n; i++) if (!onGrid(end.log.t[i])) throw new Error(`t[${i}] = ${end.log.t[i]}`);
    expect(end.result.hits).toBe(1);
    expect(h.calls.hits).toBe(1);
    expect(encodeLog(end.log)).not.toBeNull();
    expect(replay(end.log)).toEqual(end.result);
  });

  it('off by default: run time is the raw difference', () => {
    const { end } = play();
    expect(end.log.t[0]).toBe(1004.1 - OPEN);
    expect(end.log.t[1]).toBe(1010.123456789 - OPEN);
    expect(replay(end.log)).toEqual(end.result);
  });
});

describe('log buffers', () => {
  it('eight restarts in a row reuse one set of log arrays, and every finished log replays to its result', () => {
    const take = vi.spyOn(LOG_POOL, 'take');
    try {
      const cfg: RunConfig = { ...gridshot, durationMs: 1000 };
      // A first run sizes the pool; the eight below are the restarts.
      const first = harness(cfg);
      first.session.abort();
      expect(LOG_POOL.lent).toBe(false);
      take.mockClear();
      const sets: unknown[] = [];
      for (let i = 0; i < 7; i++) {
        const h = harness(cfg);
        sets.push(take.mock.results[take.mock.results.length - 1].value);
        h.input.emitMove(START + 1, 0, 0);
        h.input.emitMove(START + 5, 40, 10);
        h.frame(START + 16);
        h.session.abort();
        expect(h.ends).toEqual([]);
        expect(LOG_POOL.lent).toBe(false);
      }
      const h = harness(cfg);
      sets.push(take.mock.results[take.mock.results.length - 1].value);
      h.input.emitMove(START + 1, 0, 0);
      h.frame(START + 16);
      const tg = h.targets()[0];
      const want = anglesTo(tg.x, tg.y, tg.z);
      h.input.emitMove(START + 20, Math.round(-want.yaw / cfg.degPerCount), Math.round(-want.pitch / cfg.degPerCount));
      h.input.emitDown(START + 21);
      h.frame(START + 1100);
      expect(take).toHaveBeenCalledTimes(8);
      sets.forEach((set) => expect(set).not.toBeNull());
      expect(new Set(sets).size).toBe(1);
      expect(LOG_POOL.lent).toBe(false);
      const end = h.ends[0];
      if (end?.kind !== 'finished') throw new Error('expected finished');
      expect(end.log.n).toBeGreaterThan(0);
      expect(end.result.hits).toBeGreaterThan(0);
      expect(replay(end.log)).toEqual(end.result);
      // A finished log never aliases the pooled arrays.
      const kept = LOG_POOL.take(1)!;
      expect(end.log.t.buffer).not.toBe(kept.t.buffer);
      LOG_POOL.give(kept);
    } finally {
      take.mockRestore();
    }
  });

  it('a finished log keeps its values when the next session reuses the arrays', () => {
    const cfg: RunConfig = { ...gridshot, durationMs: 500 };
    const a = harness(cfg);
    a.input.emitMove(START + 1, 0, 0);
    a.input.emitMove(START + 5, 33, -7);
    a.frame(START + 600);
    const endA = a.ends[0];
    if (endA.kind !== 'finished') throw new Error('expected finished');
    const dx = Array.from(endA.log.dx);
    const b = harness(cfg);
    b.input.emitMove(START + 1, 0, 0);
    b.input.emitMove(START + 5, 900, 900);
    b.frame(START + 600);
    expect(Array.from(endA.log.dx)).toEqual(dx);
    expect(replay(endA.log)).toEqual(endA.result);
  });

  it('a lost lock gives the log arrays back', () => {
    const h = harness(gridshot);
    expect(LOG_POOL.lent).toBe(true);
    h.input.loseLock();
    expect(h.ends).toEqual([{ kind: 'aborted' }]);
    expect(LOG_POOL.lent).toBe(false);
  });
});

describe('startSession room options', () => {
  const at = (more: Parameters<typeof harness>[8], cfg: RunConfig = gridshot) => harness(cfg, true, false, undefined, undefined, undefined, undefined, undefined, more);

  it('startAt: the clock starts at startAt', () => {
    const h = at({ startAt: START + 4200 });
    expect(h.hud.cue?.dataset.waiting).toBe('countdown');
    h.input.emitMove(START + 1, 0, 0);
    h.frame(START + 16);
    h.input.emitDown(START + 1000); // ignored
    h.frame(START + 1016);
    h.input.emitDown(START + 4100); // ignored
    h.frame(START + 4116);
    expect(h.ends).toHaveLength(0);
    h.input.emitDown(START + 4300);
    h.frame(START + 4200 + 3000);
    const end = h.ends[0];
    if (end?.kind !== 'finished') throw new Error('expected finished');
    expect(Array.from(end.log.t)).toEqual([100]);
    expect(Array.from(end.log.kind)).toEqual([1]);
    expect(end.result.shots).toBe(1);
  });

  it('startAt: the cue shows only 3, 2, 1, and is empty before', () => {
    const h = at({ startAt: START + 4200 });
    expect(h.hud.cue?.textContent).toBe('');
    h.frame(START + 500);
    expect(h.hud.cue?.textContent).toBe('');
    h.frame(START + 1300);
    expect(h.hud.cue?.textContent).toBe('3');
    h.frame(START + 2300);
    expect(h.hud.cue?.textContent).toBe('2');
    h.frame(START + 3300);
    expect(h.hud.cue?.textContent).toBe('1');
    h.frame(START + 4216);
    expect(h.hud.cue?.textContent).toBe('');
    expect(h.hud.cue?.dataset.waiting).toBeUndefined();
  });

  it('startAt overrides start and countdownMs', () => {
    const h = harness(gridshot, true, false, undefined, 'first shot', 500, undefined, undefined, { startAt: START + 2000 });
    h.input.emitMove(START + 1, 0, 0);
    h.frame(START + 16);
    h.input.emitDown(START + 600); // neither a first shot nor after a 500 ms countdown
    h.frame(START + 616);
    h.input.emitDown(START + 2050);
    h.frame(START + 5000);
    const end = h.ends[0];
    if (end?.kind !== 'finished') throw new Error('expected finished');
    expect(Array.from(end.log.t)).toEqual([50]);
  });

  it('startAt in the past: run time counts from startAt', () => {
    const h = at({ startAt: START - 2500 });
    h.input.emitMove(START + 1, 0, 0);
    h.input.emitDown(START + 1);
    h.frame(START + 16);
    expect(h.hud.cue?.textContent).toBe('');
    h.frame(START + 600);
    const end = h.ends[0];
    if (end?.kind !== 'finished') throw new Error('expected finished');
    expect(end.log.t[0]).toBeCloseTo(2501, 6);
    expect(end.result.shots).toBe(1);

    const g = at({ startAt: START - 2500 }, { ...gridshot, durationMs: 2000 });
    g.frame(START + 16);
    expect(g.ends).toHaveLength(1);
    expect(g.ends[0].kind).toBe('finished');
  });

  it('keepOnLockLoss: Esc does not end the run', () => {
    const h = at({ keepOnLockLoss: true });
    let unlocks = 0;
    h.input.unlock = () => {
      unlocks++;
    };
    h.input.emitMove(START + 1, 0, 0); // the fresh lock's first sample
    h.frame(START + 16);
    h.input.emitMove(START + 20, 10, 0);
    h.input.loseLock();
    expect(h.ends).toHaveLength(0);
    expect(h.hasPending()).toBe(true);
    const renders = h.calls.render;
    h.frame(START + 1000);
    expect(h.calls.render).toBe(renders + 1);
    expect(h.hud.time.textContent).toBe('2.0');
    h.input.emitMove(START + 1100, 5, 0); // the next lock's first sample: dropped
    h.input.emitMove(START + 1200, 7, 0);
    h.frame(START + 2999);
    expect(h.ends).toHaveLength(0);
    h.frame(START + 3000);
    const end = h.ends[0];
    if (end?.kind !== 'finished') throw new Error('expected finished');
    expect(Array.from(end.log.t)).toEqual([20, 1200]);
    expect(Array.from(end.log.dx.slice(0, end.log.n))).toEqual([10, 7]);
    expect(replay(end.log)).toEqual(end.result);
    expect(unlocks).toBe(1);
    expect(h.hasPending()).toBe(false);
  });

  it('keepOnLockLoss: abort still ends the session', () => {
    const h = at({ keepOnLockLoss: true });
    h.frame(START + 16);
    h.input.loseLock();
    h.session.abort();
    expect(h.hasPending()).toBe(false);
    expect(h.ends).toHaveLength(0);
  });

  it('without keepOnLockLoss, lock loss aborts as before', () => {
    const h = at({});
    h.frame(START + 16);
    h.input.loseLock();
    expect(h.ends).toEqual([{ kind: 'aborted' }]);
    expect(h.hasPending()).toBe(false);
  });

  it('onLive: the live score only when it changes, the final score last', () => {
    const lives: number[] = [];
    const h = at({ onLive: (n) => lives.push(n) });
    h.input.emitMove(START + 1, 0, 0);
    h.frame(START + 16);
    h.frame(START + 32);
    const [dx, dy] = countsTo(h.aims[h.aims.length - 1], h.targets()[0], gridshot.degPerCount);
    h.input.emitMove(START + 40, dx, dy);
    h.input.emitDown(START + 41); // a hit
    h.frame(START + 48);
    h.frame(START + 64);
    h.input.emitDown(START + 70); // a miss
    h.frame(START + 80);
    h.frame(START + 96);
    expect(lives).toEqual([0, 100, 50]);
    h.frame(START + 3000);
    const end = h.ends[0];
    if (end?.kind !== 'finished') throw new Error('expected finished');
    expect(lives).toEqual([0, 100, 50, end.result.score]);
  });

  it('without onLive, liveScore is called exactly as often as before', () => {
    const spy = vi.spyOn(Run.prototype, 'liveScore');
    try {
      // gridshot: the HUD reads it once a frame (the end frame included), and nothing more; the same count on the base commit
      const h = at({});
      h.input.emitMove(START + 1, 0, 0);
      for (let i = 1; i <= 10; i++) {
        h.input.emitDown(START + 16 * i - 3);
        h.frame(START + 16 * i);
      }
      h.frame(START + 3000);
      expect(h.ends).toHaveLength(1);
      expect(spy).toHaveBeenCalledTimes(11);
      // flicks: the HUD never reads it
      spy.mockClear();
      const f = at({}, { ...gridshot, drill: 'flicks' });
      f.input.emitMove(START + 1, 0, 0);
      for (let i = 1; i <= 10; i++) {
        f.input.emitDown(START + 16 * i - 3);
        f.frame(START + 16 * i);
      }
      f.frame(START + 3000);
      expect(f.ends).toHaveLength(1);
      expect(spy).not.toHaveBeenCalled();
    } finally {
      spy.mockRestore();
    }
  });
});

describe('run sounds: miss and track', () => {
  /** A harness-less task session over a fake task, counting what the sfx hears. */
  function taskSession(task: Task<{ endedAtMs: number }>) {
    const input = new FakeInput();
    const heard: string[] = [];
    const clock = { now: START };
    let pending: ((t: number) => void) | null = null;
    const arena = { pop() {}, miss() {}, clearMarks: () => false, setHealth() {}, setTargets() {}, render() {}, resize() {}, setRenderScale() {}, setVerticalFov() {}, setMarker() {}, setDisplay() {}, drawInfo: (o: unknown) => o, needsRender: () => true, gpuMs: () => null, desynchronized: () => false, dispose() {} } as unknown as Arena;
    const deps: SessionDeps = {
      input,
      arena,
      sfx: { fire: (e) => heard.push(e) },
      hud: { time: { textContent: '' }, primary: { textContent: '' }, secondary: { textContent: '' }, cue: null, note: null } as unknown as SessionDeps['hud'],
      now: () => clock.now,
      raf: (cb) => ((pending = cb), 1),
      cancelRaf: () => {},
    };
    const cfg = { durationMs: 1000, degPerCount: 0.01 };
    const hud: TaskHud = { reset() {}, write() {} };
    const log = new LogWriter(cfg, 1024, LOG_POOL);
    const s = startTask(cfg, task, log, hud, true, deps, () => {});
    opened.push(s);
    input.emitMove(START + 1, 0, 0);
    return { input, heard, frame: (at: number) => { clock.now = at; const cb = pending; pending = null; cb?.(at); } };
  }

  const fakeTask = (down: () => boolean, shots?: () => number): Task<{ endedAtMs: number }> => ({
    aim: { yaw: 0, pitch: 0 },
    finished: false,
    targets: () => [],
    move() {},
    down,
    advance() {},
    result: () => ({ endedAtMs: 0 }),
    ...(shots ? { liveShots: shots } : {}),
  });

  it('a hit fires hit once, a missed shot fires miss once', () => {
    const h = harness(gridshot);
    h.input.emitMove(START + 1, 0, 0);
    h.frame(START + 16);
    const t = h.targets()[0];
    const want = anglesTo(t.x, t.y, t.z);
    h.input.emitMove(START + 20, Math.round(-want.yaw / gridshot.degPerCount), Math.round(-want.pitch / gridshot.degPerCount));
    h.input.emitDown(START + 21);
    expect(h.calls.hits).toBe(1);
    expect(h.calls.misses).toBe(0);
    h.input.emitMove(START + 22, 3000, 0);
    h.input.emitDown(START + 23);
    expect(h.calls.hits).toBe(1);
    expect(h.calls.misses).toBe(1);
    expect(h.calls.tracks).toBe(0);
  });

  it('a click the task ignores fires nothing', () => {
    let shots = 0;
    let counts = false; // the task counts a shot only on the second click
    const h = taskSession(fakeTask(() => { if (counts) shots++; return false; }, () => shots));
    h.frame(START + 16);
    h.input.emitDown(START + 30);
    expect(h.heard).toEqual([]);
    counts = true;
    h.input.emitDown(START + 40);
    expect(h.heard).toEqual(['miss']);
  });

  it('a task without liveShots never fires miss', () => {
    const h = taskSession(fakeTask(() => false));
    h.frame(START + 16);
    h.input.emitDown(START + 30);
    expect(h.heard).toEqual([]);
  });

  it('tracking fires track while the aim is on the target, never while waiting for the first shot or during the countdown, and never after the run finished', () => {
    const cfg: RunConfig = { drill: 'tracking', seed: 3, durationMs: 1000, degPerCount: 0.01 };
    // the aim stays at 0,0, where the target starts: it is on target for the first ticks
    const waits = (start: StartOn) => {
      const h = harness(cfg, true, false, undefined, start, 500);
      h.input.emitMove(START + 1, 0, 0);
      for (let at = START + 16; at < START + 400; at += 16) h.frame(at);
      return h;
    };
    expect(waits('first shot').calls.tracks).toBe(0);
    const c = waits('countdown');
    expect(c.calls.tracks).toBe(0);
    for (let at = START + 416; at < START + 700; at += 16) c.frame(at);
    expect(c.calls.tracks).toBeGreaterThan(0);
    for (let at = START + 700; at < START + 1700; at += 16) c.frame(at);
    expect(c.ends).toHaveLength(1);
    const after = c.calls.tracks;
    c.frame(START + 2000);
    expect(c.calls.tracks).toBe(after);
    expect(c.calls.hits + c.calls.misses).toBe(0);

    const now = harness(cfg);
    now.input.emitMove(START + 1, 0, 0);
    now.frame(START + 16);
    expect(now.calls.tracks).toBe(1);
  });

  it('the click drills never fire track', () => {
    for (const drill of ['gridshot', 'flicks', 'precision', 'clusters'] as const) {
      const h = harness({ ...gridshot, drill, durationMs: 500 });
      h.input.emitMove(START + 1, 0, 0);
      for (let at = START + 16; at < START + 700; at += 16) h.frame(at);
      expect(h.calls.tracks, drill).toBe(0);
    }
  });
});

describe('arcade visuals', () => {
  const cfg = (arcade = true): RunConfig => ({ drill: 'gridshot', seed: 7, durationMs: 20000, degPerCount: 0.01, params: resolveParams('gridshot'), ...(arcade && { arcade: { v: 1, win: 'knockout' as const, slot: 1, roster: 3 } }) });
  const open = (c: RunConfig, more: Parameters<typeof harness>[8] = {}) => {
    const h = harness(c, true, false, undefined, undefined, undefined, undefined, undefined, more);
    h.input.emitMove(START + 1, 0, 0);
    return h;
  };
  const fogRow = { from: 0, seq: 1, kind: 'fog' as const, level: 1 as const, sentMs: 0 };

  it('a plain run never touches gold or fog', () => {
    const h = open(cfg(false));
    h.frame(START + 16);
    h.session.abort();
    expect(h.visual).toEqual([]);
  });

  it('an arcade run gives the arena its gold test, and clears it at the end', () => {
    const h = open(cfg());
    expect(h.visual).toEqual(['gold fn']);
    expect(typeof h.gold()).toBe('function');
    h.session.abort();
    expect(h.visual).toEqual(['gold fn', 'gold null']);
  });

  it('fog is set once when the attack lands and reset once when it ends', () => {
    const h = open(cfg());
    h.session.arcade!.incoming(fogRow);
    for (let t = 16; t < 2900; t += 500) h.frame(START + t);
    expect(h.visual).toEqual(['gold fn']);
    const until = () => h.session.arcade!.state.activeUntil;
    for (let t = 3000; t < 3300; t += 50) h.frame(START + t);
    expect(h.visual).toEqual(['gold fn', 'fog 6 16']);
    const end = Math.max(...until());
    for (let t = 3300; t < end + 400; t += 100) h.frame(START + t);
    expect(h.visual).toEqual(['gold fn', 'fog 6 16', 'fog reset']);
  });

  it('a fog still on at the end is reset', () => {
    const h = open(cfg());
    h.session.arcade!.incoming(fogRow);
    for (let t = 3000; t < 3300; t += 50) h.frame(START + t);
    h.session.abort();
    expect(h.visual.slice(-3)).toEqual(['fog 6 16', 'fog reset', 'gold null']);
  });

  it('blackout calls onBlackout once on and once off', () => {
    const calls: boolean[] = [];
    const h = open(cfg(), { onBlackout: (on) => calls.push(on) });
    h.session.arcade!.incoming({ ...fogRow, kind: 'blackout' });
    for (let t = 3000; t < 3300; t += 50) h.frame(START + t);
    expect(calls).toEqual([true]);
    h.session.abort();
    expect(calls).toEqual([true, false]);
  });
});

describe('arcade control', () => {
  /** A knockout (or score race) round's run, this player in slot 1 of 3: the first target is slot 2. */
  const arcadeCfg = (win: ArcadeWin = 'knockout', drill: DrillId = 'gridshot'): RunConfig => ({
    drill,
    seed: 7,
    durationMs: 3000,
    degPerCount: 0.01,
    params: resolveParams(drill),
    arcade: { v: 1, win, slot: 1, roster: 3 },
  });
  /** A session with the lock's first sample already dropped. */
  const open = (cfg: RunConfig, more: Parameters<typeof harness>[8] = {}) => {
    const h = harness(cfg, true, false, undefined, undefined, undefined, undefined, undefined, more);
    h.input.emitMove(START + 1, 0, 0);
    return h;
  };
  const control = (h: ReturnType<typeof open>) => {
    const c = h.session.arcade;
    if (c === null) throw new Error('expected an arcade control');
    return c;
  };
  const row = (seq: number, from = 0, kind: AttackKind = 'tiny', level: Level = 1, sentMs = 0): Incoming => ({ from, seq, kind, level, sentMs });
  const finished = (h: ReturnType<typeof open>) => {
    const end = h.ends[0];
    if (end?.kind !== 'finished') throw new Error('expected finished');
    return end;
  };
  /** Each logged event as [kind, t]. */
  const events = (log: RunLog) => Array.from({ length: log.n }, (_, i) => [log.kind[i], log.t[i]]);
  /** Aims at the first target as last drawn and clicks at `ts`, then a frame at ts + 2. */
  const hitAt = (h: ReturnType<typeof open>, ts: number) => {
    const tg = h.targets()[0];
    const want = anglesTo(tg.x, tg.y, tg.z);
    const aim = h.aims[h.aims.length - 1];
    h.input.emitMove(ts, Math.round(-(want.yaw - aim.yaw) / 0.01), Math.round(-(want.pitch - aim.pitch) / 0.01));
    h.input.emitDown(ts);
    h.frame(ts + 2);
  };

  it('is set exactly when the run is arcade, and shows the layer', () => {
    expect(open(gridshot).session.arcade).toBeNull();
    const c = control(open(arcadeCfg()));
    expect(c.state.target).toBe(2);
    expect(c.state.queue).toHaveLength(0);
  });

  it('incoming logs with no frame running', () => {
    const h = open(arcadeCfg());
    const c = control(h);
    h.setNow(START + 100);
    c.incoming(row(1));
    expect(c.state.queue).toHaveLength(1);
    expect(c.state.queue[0]).toMatchObject({ from: 0, seq: 1, kind: 'tiny', level: 1, sentMs: 0, landAt: TELEGRAPH_MS });
    h.setNow(START + 200);
    c.stop();
    const end = finished(h);
    expect(events(end.log)).toEqual([
      [EV_INCOMING, 100],
      [EV_STOP, 200],
    ]);
    expect(replay(end.log)).toEqual(end.result);
    expect(badShape(end.log)).toBeNull();
  });

  it('control calls after finish do nothing', () => {
    const h = open(arcadeCfg());
    const c = control(h);
    h.frame(START + 16);
    c.incoming(row(1));
    for (let at = START + 32; at <= START + 3100; at += 16) h.frame(at);
    const end = finished(h);
    const n = end.log.n;
    const queued = c.state.queue.length;
    c.incoming(row(2));
    c.target(0);
    c.stop();
    expect(h.ends).toHaveLength(1);
    expect(end.log.n).toBe(n);
    expect(c.state.queue).toHaveLength(queued);
    expect(c.state.target).toBe(2);
    expect(c.state.stopped).toBe(false);
    expect(h.timeline).toEqual(['cue incoming', 'cue land', 'end finished']); // the row came, then landed at 3000; no win
  });

  it('a call at or past durationMs is ignored: the next frame ends the run', () => {
    const h = open(arcadeCfg());
    const c = control(h);
    h.frame(START + 2990);
    for (const at of [START + 3000, START + 3500]) {
      h.setNow(at);
      c.incoming(row(1));
      c.target(0);
      c.stop();
    }
    expect(h.ends).toHaveLength(0);
    expect(c.state.queue).toHaveLength(0);
    expect(c.state.target).toBe(2);
    h.frame(START + 3016);
    expect(events(finished(h).log)).toEqual([]);

    // A move at the end finishes the run before any frame: a control call then is ignored too.
    const m = open(arcadeCfg());
    m.frame(START + 2990);
    m.input.emitMove(START + 3000, 5, 0);
    control(m).incoming(row(1));
    m.frame(START + 3016);
    expect(events(finished(m).log)).toEqual([[EV_MOVE, 3000]]);
  });

  it('stop() ends the session with kind finished, at once', () => {
    const h = open(arcadeCfg());
    h.frame(START + 16);
    h.setNow(START + 1001);
    control(h).stop();
    expect(h.ends).toHaveLength(1);
    const end = finished(h);
    expect(events(end.log)).toEqual([[EV_STOP, 1001]]);
    expect(end.result.endedAtMs).toBe(1000);
    expect(end.result.standing).toBeGreaterThanOrEqual(STANDING_ALIVE);
    expect(replay(end.log)).toEqual(end.result);
    expect(badShape(end.log)).toBeNull();
    expect(h.hasPending()).toBe(false);
  });

  it('events log in time order when now() is behind the last event', () => {
    const h = open(arcadeCfg());
    const c = control(h);
    h.frame(START + 16);
    h.input.emitMove(START + 500, 10, 0); // stamped ahead of now(): logged at 500
    c.incoming(row(1));
    c.target(0);
    h.input.emitDown(START + 400);
    h.setNow(START + 450);
    c.stop();
    const end = finished(h);
    expect(events(end.log)).toEqual([
      [EV_MOVE, 500],
      [EV_INCOMING, 500],
      [EV_TARGET, 500],
      [EV_DOWN, 500],
      [EV_STOP, 500],
    ]);
    expect(badShape(end.log)).toBeNull();
    expect(replay(end.log)).toEqual(end.result);
  });

  it("t clamps up to the frame's advance", () => {
    const h = open(arcadeCfg());
    const c = control(h);
    h.frame(START + 800); // the run is at 800, nothing logged
    h.setNow(START + 600);
    c.incoming(row(1));
    c.stop();
    const end = finished(h);
    expect(events(end.log)).toEqual([
      [EV_INCOMING, 800],
      [EV_STOP, 800],
    ]);
    expect(replay(end.log)).toEqual(end.result);
  });

  it('a duplicate seq is dropped: each sender’s seqs log once, rising', () => {
    const h = open(arcadeCfg());
    const c = control(h);
    h.frame(START + 16);
    c.incoming(row(2, 0));
    c.incoming(row(2, 0)); // fetched again
    c.incoming(row(1, 0)); // behind the last logged from slot 0
    c.incoming(row(1, 2)); // another sender's own seqs
    c.incoming(row(3, 0, 'drift', 2, 1000)); // a full second on, past slot 0's sender gate
    expect(c.state.queue.map((q) => [q.from, q.seq])).toEqual([
      [0, 2],
      [2, 1],
      [0, 3],
    ]);
    c.stop();
    const log = finished(h).log;
    const logged: (Incoming | null)[] = [];
    for (let i = 0; i < log.n; i++) if (log.kind[i] === EV_INCOMING) logged.push(unpackIncoming(log.dx[i], log.dy[i]));
    expect(logged).toEqual([row(2, 0), row(1, 2), row(3, 0, 'drift', 2, 1000)]);
    expect(badShape(log)).toBeNull();
  });

  it('an invalid field logs nothing and changes nothing', () => {
    const h = open(arcadeCfg());
    const c = control(h);
    h.frame(START + 16);
    const bad: Incoming[] = [
      row(1, 1), // this player's own slot
      row(1, 3), // off the roster
      row(1, -1),
      row(1, 0.5),
      row(1, 8),
      { ...row(1), from: NaN },
      { ...row(1), kind: 'nope' as AttackKind },
      { ...row(1), level: 0 as Level },
      { ...row(1), level: 5 as Level },
      { ...row(1), level: 1.5 as Level },
      row(0),
      row(1024),
      row(1.5),
      row(NaN),
      row(1, 0, 'tiny', 1, -1),
      row(1, 0, 'tiny', 1, 2_000_001),
      row(1, 0, 'tiny', 1, 0.5),
      row(1, 0, 'tiny', 1, Infinity),
    ];
    for (const a of bad) expect(() => c.incoming(a)).not.toThrow();
    expect(c.state.queue).toHaveLength(0);
    // None of them moved the seq a good row is checked against; level 4 and the largest seq and sentMs are good.
    c.incoming(row(1, 0, 'tiny', 4));
    c.incoming(row(1023, 2, 'fog', 1, 2_000_000));
    expect(c.state.queue).toHaveLength(2);
    c.stop();
    const end = finished(h);
    expect(events(end.log).map(([k]) => k)).toEqual([EV_INCOMING, EV_INCOMING, EV_STOP]);
    expect(badShape(end.log)).toBeNull();
    expect(replay(end.log)).toEqual(end.result);
  });

  it('logs a kind the drill has no use for', () => {
    const h = open(arcadeCfg('score', 'tracking'));
    const c = control(h);
    h.frame(START + 16);
    c.incoming(row(1, 0, 'rush'));
    expect(c.state.queue).toHaveLength(1);
    for (let at = START + 32; at <= START + 3100; at += 16) h.frame(at);
    const end = finished(h);
    expect(events(end.log)).toEqual([[EV_INCOMING, 16]]);
    expect(replay(end.log)).toEqual(end.result);
  });

  it('target: a valid other slot logs once; the current target, its own slot or one off the roster logs nothing', () => {
    const h = open(arcadeCfg());
    const c = control(h);
    h.frame(START + 16);
    c.target(2); // already the target
    for (const bad of [1, 3, -1, 0.5, NaN]) c.target(bad);
    expect(c.state.target).toBe(2);
    h.setNow(START + 20);
    c.target(0);
    c.target(0);
    expect(c.state.target).toBe(0);
    h.setNow(START + 30);
    c.target(2);
    c.stop();
    const log = finished(h).log;
    expect(events(log)).toEqual([
      [EV_TARGET, 20],
      [EV_TARGET, 30],
      [EV_STOP, 30],
    ]);
    expect(Array.from(log.dx)).toEqual([0, 2, 0]);
    expect(badShape(log)).toBeNull();
  });

  it('target: ignored once the log holds ARCADE_TARGETS_MAX target events, so mashing 1 to 4 never voids the run', () => {
    expect(ARCADE_TARGETS_MAX).toBe(2000);
    const h = open(arcadeCfg());
    const c = control(h);
    h.frame(START + 16);
    // slots 0 and 2 in turn: each call a change, each logged
    for (let i = 0; i < ARCADE_TARGETS_MAX; i++) c.target(i % 2 === 0 ? 0 : 2);
    expect(c.state.target).toBe(2);
    c.target(0);
    expect(c.state.target).toBe(2);
    c.stop();
    const log = finished(h).log;
    let targets = 0;
    for (let i = 0; i < log.n; i++) if (log.kind[i] === EV_TARGET) targets++;
    expect(targets).toBe(ARCADE_TARGETS_MAX);
    expect(badShape(log)).toBeNull();
    expect(replay(log)).toEqual(finished(h).result);
  });

  it('stop in a score race is ignored', () => {
    const h = open(arcadeCfg('score'));
    const c = control(h);
    h.frame(START + 16);
    c.stop();
    expect(h.ends).toHaveLength(0);
    expect(c.state.stopped).toBe(false);
    for (let at = START + 32; at <= START + 3100; at += 16) h.frame(at);
    expect(events(finished(h).log)).toEqual([]);
    expect(h.timeline).toEqual(['end finished']);
  });

  it('a second stop is ignored', () => {
    const h = open(arcadeCfg());
    h.frame(START + 16);
    control(h).stop();
    control(h).stop();
    expect(h.ends).toHaveLength(1);
    expect(events(finished(h).log)).toEqual([[EV_STOP, 16]]);
    expect(h.timeline).toEqual(['cue win', 'end finished']);
  });

  it('nothing is logged or applied after stop', () => {
    const h = open(arcadeCfg());
    const c = control(h);
    h.frame(START + 16);
    hitAt(h, START + 20);
    const sink = h.sinks[0];
    const fired = h.fired.length;
    h.setNow(START + 500);
    c.stop();
    const combo = c.state.combo;
    // The session's own sink, called after it let go: neither logged nor applied.
    sink.move(START + 600, 10, 10);
    sink.down(START + 601);
    h.input.emitDown(START + 602);
    c.incoming(row(1));
    c.target(0);
    h.frame(START + 616);
    expect(h.ends).toHaveLength(1);
    const end = finished(h);
    expect(end.log.kind[end.log.n - 1]).toBe(EV_STOP);
    expect(end.log.t[end.log.n - 1]).toBe(500);
    expect(c.state.combo).toBe(combo);
    expect(c.state.queue).toHaveLength(0);
    expect(c.state.target).toBe(2);
    expect(h.fired.length).toBe(fired);
    expect(replay(end.log)).toEqual(end.result);
  });

  it('win fires on stop, before the end', () => {
    const h = open(arcadeCfg());
    h.frame(START + 16);
    control(h).stop();
    expect(h.timeline).toEqual(['cue win', 'end finished']);
  });

  it('ko fires when landed attacks knock the player out; the run ends on the next frame and nothing after the knockout is logged', () => {
    const cfg: RunConfig = { ...arcadeCfg(), durationMs: 10000 };
    const h = open(cfg);
    const c = control(h);
    h.frame(START + 16);
    // In overtime (from 5000) each level 4 landing costs 24. Sent long ago, each lands MIN_WARN_MS after
    // it arrives, at 7000; the sender gate lets two through per sender per sentMs, so both other slots send.
    h.frame(START + 6000);
    for (const r of [row(1, 0, 'tiny', 4), row(2, 0, 'tiny', 4), row(1, 2, 'tiny', 4), row(2, 2, 'tiny', 4), row(3, 0, 'tiny', 4, 1000)]) c.incoming(r);
    expect(c.state.queue).toHaveLength(5);
    expect(c.state.over).toBe(false);
    h.frame(START + 7016);
    expect(h.timeline).toContain('cue ko');
    expect(h.timeline.indexOf('cue ko')).toBeLessThan(h.timeline.indexOf('end finished'));
    const end = finished(h);
    expect(c.state.over).toBe(true);
    expect(end.result.standing).toBeLessThan(STANDING_ALIVE);
    expect(end.log.t[end.log.n - 1]).toBeLessThan(end.result.endedAtMs + TICK_MS);
    expect(badShape(end.log)).toBeNull();
    expect(replay(end.log)).toEqual(end.result);
  });

  it('a call after the run knocked itself out on a tick, before any frame saw it, is ignored', () => {
    const cfg: RunConfig = { ...arcadeCfg(), durationMs: 10000 };
    const h = open(cfg);
    const c = control(h);
    h.frame(START + 6000);
    // Five level 4 attacks, each landing at 7000 (MIN_WARN_MS after they arrive) for 24 in overtime: the
    // run is knocked out on that tick. Two per sender per sentMs pass the sender gate.
    for (const r of [row(1, 0, 'tiny', 4, 3000), row(2, 0, 'tiny', 4, 3000), row(3, 0, 'tiny', 4, 4000), row(1, 2, 'tiny', 4, 3000), row(2, 2, 'tiny', 4, 3000)]) c.incoming(r);
    expect(c.state.queue).toHaveLength(5);
    h.setNow(START + 7100);
    c.target(0);
    c.incoming(row(6, 2));
    c.stop();
    expect(c.state.over).toBe(true);
    expect(h.ends).toHaveLength(0);
    h.frame(START + 7116);
    const end = finished(h);
    expect(end.result.endedAtMs).toBe(7000);
    expect(events(end.log)).toEqual([1, 2, 3, 4, 5].map(() => [EV_INCOMING, 6000]));
    expect(h.timeline.slice(-2)).toEqual(['cue ko', 'end finished']);
    expect(replay(end.log)).toEqual(end.result);
  });

  it('now() reads the run time: -1 in the countdown, the run time once it runs, never behind a frame, -1 once ended; it logs nothing', () => {
    const h = open(arcadeCfg(), { startAt: START + 3000 });
    const c = control(h);
    h.frame(START + 16);
    h.setNow(START + 2999);
    expect(c.now()).toBe(-1);
    h.setNow(START + 3100); // the countdown ran out; no frame has seen it
    expect(c.now()).toBe(100);
    h.frame(START + 3500);
    h.setNow(START + 3400); // behind the frame's advance
    expect(c.now()).toBe(500);
    h.setNow(START + 3600);
    expect(c.now()).toBe(600);
    c.stop();
    expect(c.now()).toBe(-1);
    expect(events(finished(h).log)).toEqual([[EV_STOP, 600]]);
    // a first-shot start waits for its click: -1 until then
    const f = harness(arcadeCfg(), true, false, undefined, 'first shot');
    f.setNow(START + 5000);
    expect(control(f as ReturnType<typeof open>).now()).toBe(-1);
  });

  it('a stop from inside the frame’s HUD write ends the frame there: no frame work after the end, no next frame', () => {
    const frames = new FrameStats();
    const work = vi.spyOn(frames, 'work');
    let c: ReturnType<typeof control> | null = null;
    let stopped = false;
    const h = open(arcadeCfg(), {
      frames,
      // the onLive caller stopping the run, once
      onLive: () => {
        if (stopped || c === null) return;
        stopped = true;
        c.stop();
      },
    });
    c = control(h);
    h.frame(START + 16);
    expect(stopped).toBe(true);
    expect(h.ends).toHaveLength(1);
    expect(events(finished(h).log)).toEqual([[EV_STOP, 16]]);
    expect(h.hasPending()).toBe(false);
    expect(work).not.toHaveBeenCalled();
  });

  it('onFrame runs after each frame’s HUD write, but not after an onLive caller has stopped the run inside it', () => {
    let plain = 0;
    const p = open(arcadeCfg(), { onFrame: () => plain++ });
    p.frame(START + 16);
    p.frame(START + 32);
    expect(plain).toBe(2);
    let c: ReturnType<typeof control> | null = null;
    let frames = 0;
    const h = open(arcadeCfg(), {
      onFrame: () => frames++,
      // the first live score stops the run, inside the HUD write
      onLive: () => c?.stop(),
    });
    c = control(h);
    h.frame(START + 16);
    expect(h.ends).toHaveLength(1);
    expect(frames).toBe(0);
  });

  it('before the clock starts every call is ignored; once the countdown has run out a call starts the clock and counts at its own run time', () => {
    const h = open(arcadeCfg(), { startAt: START + 3000 });
    const c = control(h);
    h.frame(START + 16);
    h.input.emitMove(START + 500, 10, 0); // a waiting move
    h.setNow(START + 1000);
    c.incoming(row(1));
    c.target(0);
    c.stop();
    expect(c.state.queue).toHaveLength(0);
    expect(c.state.target).toBe(2);
    expect(h.ends).toHaveLength(0);
    h.setNow(START + 3100); // the countdown ran out; no frame has seen it
    c.incoming(row(1));
    h.setNow(START + 3200);
    c.stop();
    const end = finished(h);
    expect(events(end.log)).toEqual([
      [EV_MOVE, 0],
      [EV_INCOMING, 100],
      [EV_STOP, 200],
    ]);
    expect(replay(end.log)).toEqual(end.result);
  });
});

describe('hit pitch', () => {
  const open = (cfg: RunConfig, pitch?: 'streak' | null) => {
    const h = harness(cfg, true, false, undefined, undefined, undefined, undefined, undefined, { pitch });
    h.input.emitMove(START + 1, 0, 0);
    h.frame(START + 16);
    return h;
  };
  const hitAt = (h: ReturnType<typeof open>, ts: number) => {
    const tg = h.targets()[0];
    const want = anglesTo(tg.x, tg.y, tg.z);
    const aim = h.aims[h.aims.length - 1];
    h.input.emitMove(ts, Math.round(-(want.yaw - aim.yaw) / 0.01), Math.round(-(want.pitch - aim.pitch) / 0.01));
    h.input.emitDown(ts);
    h.frame(ts + 2);
  };
  const missAt = (h: ReturnType<typeof open>, ts: number) => {
    h.input.emitMove(ts, 3000, 0);
    h.input.emitDown(ts);
    h.frame(ts + 2);
  };
  const arcadeCfg: RunConfig = { ...gridshot, params: resolveParams('gridshot'), arcade: { v: 1, win: 'knockout', slot: 0, roster: 2 } };

  it('arcade hits fire with the combo step: the first hit of a combo is 1; a miss has no step', () => {
    for (const pitch of [undefined, null, 'streak'] as const) {
      const h = open(arcadeCfg, pitch);
      hitAt(h, START + 20);
      hitAt(h, START + 30);
      missAt(h, START + 40);
      hitAt(h, START + 50);
      expect(h.fired, String(pitch)).toEqual([
        ['hit', 1],
        ['hit', 2],
        ['miss', undefined],
        ['hit', 1],
      ]);
      expect(h.session.arcade?.state.combo).toBe(1);
    }
  });

  it("pitch 'streak' fires the streak step; default fires 0", () => {
    const s = open(gridshot, 'streak');
    const d = open(gridshot);
    for (const h of [s, d]) {
      hitAt(h, START + 20);
      hitAt(h, START + 30);
      missAt(h, START + 40);
      hitAt(h, START + 50);
    }
    expect(s.fired).toEqual([
      ['hit', 1],
      ['hit', 2],
      ['miss', undefined],
      ['hit', 1],
    ]);
    expect(d.fired).toEqual([
      ['hit', 0],
      ['hit', 0],
      ['miss', undefined],
      ['hit', 0],
    ]);
  });

  it("pitch 'streak': an expired target breaks the streak, so the next hit is 1 again", () => {
    const h = open({ ...gridshot, modifiers: { lifetimeMs: 300 } }, 'streak');
    hitAt(h, START + 20);
    hitAt(h, START + 30);
    h.frame(START + 700); // every target alive at 32 has expired: misses, with no click
    hitAt(h, START + 710);
    expect(h.fired.map(([, step]) => step)).toEqual([1, 2, 1]);
  });

  it('arcade tracking ticks fire with the combo step', () => {
    const cfg: RunConfig = { drill: 'tracking', seed: 3, durationMs: 3000, degPerCount: 0.01, params: resolveParams('tracking'), arcade: { v: 1, win: 'score', slot: 0, roster: 2 } };
    const h = open(cfg);
    const state = h.session.arcade?.state;
    let checked = 0;
    for (let at = START + 32; at < START + 2000; at += 16) {
      // Follow the target, so the combo climbs.
      const want = trackingAim(cfg.seed, at - START);
      const aim = h.aims[h.aims.length - 1];
      h.input.emitMove(at - 4, Math.round(-(want.yaw - aim.yaw) / 0.01), Math.round(-(want.pitch - aim.pitch) / 0.01));
      const before = h.fired.length;
      h.frame(at);
      for (const [event, step] of h.fired.slice(before)) {
        expect(event).toBe('track');
        expect(step).toBe(state?.combo);
        checked++;
      }
    }
    expect(checked).toBeGreaterThan(0);
    expect(h.fired.some(([, step]) => (step ?? 0) > 0)).toBe(true);
  });

  it("a classic session logs exactly as before, with or without pitch, and plays no cue", () => {
    for (const pitch of [undefined, null, 'streak'] as const) {
      const h = harness(gridshot, true, false, undefined, undefined, undefined, undefined, undefined, { pitch });
      expect(h.session.arcade).toBeNull();
      h.input.emitMove(START + 1, 0, 0);
      h.frame(START + 16);
      h.input.emitMove(START + 20, 10, -5);
      h.input.emitDown(START + 25);
      h.frame(START + 40);
      h.input.emitMove(START + 30, 3, 3); // stamped before the last frame: logged at the frame's time
      h.input.emitDown(START + 50);
      h.frame(START + 3100);
      h.input.emitMove(START + 3200, 1, 1);
      const end = h.ends[0];
      if (end?.kind !== 'finished') throw new Error('expected finished');
      expect(Array.from(end.log.t), String(pitch)).toEqual([20, 25, 40, 50]);
      expect(Array.from(end.log.kind)).toEqual([EV_MOVE, EV_DOWN, EV_MOVE, EV_DOWN]);
      expect(Array.from(end.log.dx)).toEqual([10, 0, 3, 0]);
      expect(Array.from(end.log.dy)).toEqual([-5, 0, 3, 0]);
      expect(h.timeline).toEqual(['end finished']);
    }
  });
});

describe('switchtrack: holding', () => {
  const switchtrack: RunConfig = { drill: 'switchtrack', seed: 5, durationMs: 3000, degPerCount: 0.01 };
  const switchflick: RunConfig = { drill: 'switchflick', seed: 5, durationMs: 3000, degPerCount: 0.01 };
  const K = switchtrack.degPerCount;

  afterEach(() => {
    // the sessions first: an open one takes its listeners off the stubbed page
    for (const s of opened.splice(0)) s.abort();
    vi.unstubAllGlobals();
  });

  /** A window and a document the session can listen on, for blur and a hidden tab. */
  function stubPage() {
    const win = new EventTarget();
    const doc = Object.assign(new EventTarget(), { visibilityState: 'visible' as DocumentVisibilityState });
    vi.stubGlobal('window', win);
    vi.stubGlobal('document', doc);
    return {
      blur: () => win.dispatchEvent(new Event('blur')),
      hide: () => {
        doc.visibilityState = 'hidden';
        doc.dispatchEvent(new Event('visibilitychange'));
      },
    };
  }

  /**
   * A harness on `cfg`, its first sample dropped and its first frame drawn at START + 16, with a hand:
   * `follow` turns onto targets()[i] where the run has it now, `play` runs a frame every 16 ms
   * following targets()[0] just before each.
   */
  function holding(cfg: RunConfig = switchtrack, more: Parameters<typeof harness>[8] = {}) {
    const h = harness(cfg, true, false, undefined, undefined, undefined, undefined, undefined, more);
    h.input.emitMove(START + 1, 0, 0);
    h.frame(START + 16);
    const aim = { yaw: 0, pitch: 0 };
    const follow = (ts: number, i = 0, pitchOff = 0) => {
      const t = h.targets()[i];
      const want = anglesTo(t.x, t.y, t.z);
      const dx = Math.round(-(want.yaw - aim.yaw) / K);
      const dy = Math.round(-(want.pitch + pitchOff - aim.pitch) / K);
      h.input.emitMove(ts, dx, dy);
      aim.yaw -= dx * K;
      aim.pitch -= dy * K;
    };
    const play = (from: number, to: number, pitchOff = 0) => {
      for (let at = from; at <= to; at += 16) {
        follow(at - 1, 0, pitchOff);
        h.frame(at);
      }
    };
    return { ...h, follow, play };
  }

  const finishedOf = (h: { ends: SessionEnd[] }) => {
    const end = h.ends[0];
    if (end?.kind !== 'finished') throw new Error('expected finished');
    return end;
  };
  /** The run times of the log's releases. */
  const upsOf = (log: RunLog) => Array.from({ length: log.n }, (_, i) => i).filter((i) => log.kind[i] === EV_UP).map((i) => log.t[i]);

  /** Holds on targets()[0] from START + 21, frames to START + 208, then `release` at START + 210; then the run to its end. */
  function releasedBy(release: (h: ReturnType<typeof holding>) => void, more: Parameters<typeof harness>[8] = {}) {
    const h = holding(switchtrack, more);
    h.follow(START + 20);
    h.input.emitDown(START + 21);
    h.play(START + 32, START + 208);
    h.setNow(START + 210);
    release(h);
    // damaged on every tick from 22 to the release's own at 210: 95 ticks of 2 ms
    const damaged = h.health()!(0);
    expect(damaged).toBeCloseTo(1 - 190 / 500, 9);
    const tracks = h.calls.tracks;
    // on the target all along, and no damage since
    expect(h.health()!(0)).toBe(damaged);
    expect(h.calls.tracks).toBe(tracks);
    h.play(START + 416, START + 3008);
    const end = finishedOf(h);
    expect(upsOf(end.log)).toEqual([210]);
    expect(replay(end.log)).toEqual(end.result);
    return { h, end };
  }

  it('pointerup logs EV_UP on switchtrack', () => {
    const { end } = releasedBy((h) => h.input.emitUp(START + 210));
    expect(end.result.drill).toBe('switchtrack');
  });

  it('lock loss while held logs EV_UP at the loss time and damage stops', () => {
    releasedBy(
      (h) => {
        h.input.loseLock();
        h.input.emitMove(START + 211, 0, 0); // the next lock's first sample, dropped
      },
      { keepOnLockLoss: true },
    );
  });

  it('blur while held logs EV_UP at the blur time and damage stops', () => {
    const page = stubPage();
    releasedBy(() => page.blur());
  });

  it('hidden tab while held logs EV_UP at that time and damage stops', () => {
    const page = stubPage();
    releasedBy(() => page.hide());
  });

  it('pause while held logs EV_UP at the pause time and damage stops', () => {
    releasedBy((h) => h.session.release());
  });

  it('a release when not held logs nothing', () => {
    const page = stubPage();
    // never pressed
    const h = holding();
    h.play(START + 32, START + 200);
    h.input.emitUp(START + 201);
    h.session.release(START + 202);
    page.blur();
    page.hide();
    h.input.emitDown(START + 203);
    h.input.emitUp(START + 204);
    h.input.emitUp(START + 205); // a second up: already released
    h.session.release();
    h.play(START + 208, START + 3008);
    expect(upsOf(finishedOf(h).log)).toEqual([204]);

    // a press the countdown ignored sets no hold
    const c = harness(switchtrack, true, false, undefined, 'countdown', 500);
    c.input.emitMove(START + 1, 0, 0);
    c.frame(START + 16);
    c.input.emitDown(START + 100);
    c.frame(START + 516);
    c.input.emitUp(START + 520);
    c.session.release(START + 530);
    c.frame(START + 3600);
    expect(upsOf(finishedOf(c).log)).toEqual([]);
  });

  it('a run that ends while held logs no EV_UP and still replays', () => {
    const h = holding();
    h.follow(START + 20);
    h.input.emitDown(START + 21);
    h.play(START + 32, START + 3008);
    const end = finishedOf(h);
    expect(upsOf(end.log)).toEqual([]);
    expect(replay(end.log)).toEqual(end.result);
  });

  it('gridshot logs no EV_UP from pointerup (logs stay byte-identical)', () => {
    /** One gridshot session: clicks on its targets and off them, each followed by an up when `ups`. */
    const session = (ups: boolean) => {
      const h = holding({ ...gridshot });
      for (let i = 0; i < 4; i++) {
        const ts = START + 40 + i * 100;
        h.follow(ts);
        h.input.emitDown(ts + 1);
        if (ups) h.input.emitUp(ts + 30);
        h.frame(ts + 48);
        if (ups) h.session.release(ts + 50);
      }
      h.frame(START + 3016);
      return finishedOf(h).log;
    };
    const plain = session(false);
    const upped = session(true);
    expect(upsOf(upped)).toEqual([]);
    expect(Array.from(encodeLog(upped)!)).toEqual(Array.from(encodeLog(plain)!));

    // and no other drill but the switching two logs one
    stubPage();
    for (const drill of DRILL_IDS) {
      if (isSwitchDrill(drill)) continue;
      const h = holding({ drill, seed: 5, durationMs: 1000, degPerCount: K });
      h.follow(START + 20);
      h.input.emitDown(START + 21);
      h.play(START + 32, START + 200);
      h.input.emitUp(START + 205);
      h.input.emitDown(START + 206);
      h.session.release(START + 207);
      h.input.loseLock();
      expect(h.healthCalls, drill).toEqual([]);
    }
  });

  it('a switchtrack kill on a tick plays the hit sound and pops the target', () => {
    const h = holding();
    h.follow(START + 20);
    h.input.emitDown(START + 21);
    // the target as the last frame drew it: a kill pops it there
    let drawn = { ...h.targets()[0] };
    const killed: Target[] = [];
    for (let at = START + 32; at <= START + 1700; at += 16) {
      h.follow(at - 1);
      h.frame(at);
      const now = h.targets()[0];
      if (now.id !== drawn.id) killed.push(drawn);
      drawn = { ...now };
    }
    expect(killed.length).toBeGreaterThanOrEqual(2);
    expect(h.calls.hits).toBe(killed.length);
    expect(h.calls.misses).toBe(0);
    expect(h.pops).toEqual(killed.map((t) => [t.x, t.y, t.z, t.r]));
    expect(h.fired.filter(([e]) => e === 'hit').every(([, step]) => step === 0)).toBe(true);
  });

  it('tracking ticks play while damaging', () => {
    const h = holding();
    // on the target but not held: no damage, no ticks
    h.play(START + 32, START + 300);
    expect(h.calls.tracks).toBe(0);
    expect(h.health()!(0)).toBe(1);
    h.input.emitDown(START + 301);
    h.play(START + 304, START + 400);
    const held = h.calls.tracks;
    expect(held).toBeGreaterThan(0);
    // held but off every target: no ticks
    h.play(START + 416, START + 600, 30);
    expect(h.calls.tracks).toBe(held);
    h.input.emitUp(START + 601);
    h.play(START + 616, START + 800);
    expect(h.calls.tracks).toBe(held);
  });

  it('the HUD shows kills and accuracy', () => {
    const h = holding();
    expect([h.hud.primary.textContent, h.hud.secondary.textContent]).toEqual(['0', '0%']);
    h.follow(START + 20);
    h.input.emitDown(START + 21);
    h.play(START + 32, START + 1200);
    const kills = h.pops.length;
    expect(kills).toBeGreaterThanOrEqual(2);
    expect(h.hud.primary.textContent).toBe(String(kills));
    // on a target but for the ticks between a kill and the hand's next turn
    const on = parseInt(h.hud.secondary.textContent!, 10);
    expect(on).toBeGreaterThan(80);
    // held off every target: accuracy falls
    h.play(START + 1216, START + 1600, 30);
    expect(parseInt(h.hud.secondary.textContent!, 10)).toBeLessThan(on);
    h.play(START + 1616, START + 3008);
    const end = finishedOf(h);
    expect(h.hud.primary.textContent).toBe(String(end.result.score));
    expect(h.hud.secondary.textContent).toBe(`${Math.round(100 * end.result.accuracy)}%`);
  });

  it("switchflick's HUD is switchtrack's: kills, and held on a target / held", () => {
    const h = holding(switchflick);
    expect([h.hud.primary.textContent, h.hud.secondary.textContent]).toEqual(['0', '0%']);
    h.follow(START + 20);
    h.input.emitDown(START + 21);
    h.play(START + 32, START + 600);
    const kills = h.pops.length;
    expect(kills).toBeGreaterThanOrEqual(1);
    expect(h.hud.primary.textContent).toBe(String(kills));
    expect(parseInt(h.hud.secondary.textContent!, 10)).toBeGreaterThan(50);
    // the press was no shot
    expect(h.calls.misses).toBe(0);
    expect(h.fired.some(([e]) => e === 'miss')).toBe(false);
  });


  /**
   * Holds switchflick's targets()[0] from START + 21 to START + 168 (part way to its kill), then
   * `release` at START + 170, then follows it with no new press to the run's end: the hold's progress is
   * 0 on every target, nothing dies, the one release is in the log and the log replays.
   */
  function flickReleasedBy(release: (h: ReturnType<typeof holding>) => void, more: Parameters<typeof harness>[8] = {}) {
    const h = holding(switchflick, more);
    h.follow(START + 20);
    h.input.emitDown(START + 21);
    h.play(START + 32, START + 168);
    h.setNow(START + 170);
    expect(h.health()!(0)).toBeLessThan(0.5); // filling
    expect(h.calls.hits).toBe(0);
    release(h);
    for (let i = 0; i < 3; i++) expect(h.health()!(i)).toBe(1);
    h.play(START + 416, START + 2992);
    // still no progress, and nothing died, with no new press
    for (let i = 0; i < 3; i++) expect(h.health()!(i)).toBe(1);
    h.play(START + 3008, START + 3008);
    const end = finishedOf(h);
    expect(end.result.score).toBe(0);
    expect(h.calls.hits).toBe(0);
    expect(upsOf(end.log)).toEqual([170]);
    expect(replay(end.log)).toEqual(end.result);
  }

  it('switchflick: pointerup logs EV_UP and zeroes the progress', () => {
    flickReleasedBy((h) => h.input.emitUp(START + 170));
  });

  it('switchflick: lock loss while held logs EV_UP and zeroes the progress', () => {
    flickReleasedBy(
      (h) => {
        h.input.loseLock();
        h.input.emitMove(START + 171, 0, 0);
      },
      { keepOnLockLoss: true },
    );
  });

  it('switchflick: blur while held logs EV_UP and zeroes the progress', () => {
    const page = stubPage();
    flickReleasedBy(() => page.blur());
  });

  it('switchflick: a hidden tab while held logs EV_UP and zeroes the progress', () => {
    const page = stubPage();
    flickReleasedBy(() => page.hide());
  });

  it('switchflick: pause while held logs EV_UP and zeroes the progress', () => {
    flickReleasedBy((h) => h.session.release());
  });

  it('a switchflick kill on a tick plays the hit sound and pops the target, no miss', () => {
    const h = holding(switchflick);
    h.follow(START + 20);
    h.input.emitDown(START + 21);
    const first = { ...h.targets()[0] };
    h.play(START + 32, START + 400);
    expect(h.calls.hits).toBeGreaterThanOrEqual(1);
    expect(h.calls.misses).toBe(0);
    expect(h.pops[0]).toEqual([first.x, first.y, first.z, first.r]);
    expect(h.healthCalls).toEqual(['fn']);
  });

  it('the targets show their health: the arena reads it on switchtrack, and is cleared at the end', () => {
    const h = holding();
    expect(h.healthCalls).toEqual(['fn']);
    expect(h.health()!(0)).toBe(1);
    h.follow(START + 20);
    h.input.emitDown(START + 21);
    h.play(START + 32, START + 272);
    expect(h.health()!(0)).toBeCloseTo(1 - 250 / 500, 1);
    expect(h.health()!(1)).toBe(1);
    h.play(START + 288, START + 3008);
    expect(h.ends).toHaveLength(1);
    expect(h.healthCalls).toEqual(['fn', 'null']);
  });
});
