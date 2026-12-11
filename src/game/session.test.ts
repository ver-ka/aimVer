import { afterEach, describe, expect, it, vi } from 'vitest';
import { FakeInput } from '../input';
import type { Arena } from '../render/arena';
import { LOG_POOL } from '../sim/log';
import { anglesTo, LogWriter, mulberry32, replay, Run, trackingAim, type Aim, type RunConfig, type Target } from '../sim';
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
  } = {},
) {
  const input = new FakeInput();
  const calls = { render: 0, setTargets: 0, hits: 0, misses: 0, tracks: 0 };
  let targets: readonly Target[] = [];
  const aims: Aim[] = [];
  const pops: [number, number, number, number][] = [];
  const arena: Arena = {
    pop(x, y, z, r) {
      pops.push([x, y, z, r]);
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
    sfx: { fire: (e) => { if (e === 'hit') calls.hits++; else if (e === 'miss') calls.misses++; else calls.tracks++; } },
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
  const session = startSession(cfg, raw, deps, (e) => ends.push(e), {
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
    hud,
    ends,
    session,
    frame,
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
      expect(h.aims.length).toBe(aimAtEnd + 1);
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
    const arena = { pop() {}, setTargets() {}, render() {}, resize() {}, setRenderScale() {}, setVerticalFov() {}, setMarker() {}, setDisplay() {}, drawInfo: (o: unknown) => o, needsRender: () => true, gpuMs: () => null, desynchronized: () => false, dispose() {} } as unknown as Arena;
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
