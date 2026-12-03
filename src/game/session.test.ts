import { describe, expect, it, vi } from 'vitest';
import { FakeInput } from '../input';
import type { Arena } from '../render/arena';
import { anglesTo, replay, Run, trackingAim, type Aim, type RunConfig, type Target } from '../sim';
import { startSession, type SessionDeps, type SessionEnd } from './session';

const START = 1000;

function harness(cfg: RunConfig, raw = true, keepLock = false, sharedHud?: SessionDeps['hud']) {
  const input = new FakeInput();
  const calls = { render: 0, setTargets: 0, hits: 0 };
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
    },
    resize() {},
    setVerticalFov() {},
    setMarker() {},
    setDisplay() {},
    dispose() {},
  };
  const clock = { now: START };
  let pending: ((t: number) => void) | null = null;
  let nextId = 1;
  let cancelled = 0;
  const hud = sharedHud ?? {
    time: { textContent: '' } as HTMLElement,
    primary: { textContent: '' } as HTMLElement,
    secondary: { textContent: '' } as HTMLElement,
  };
  const deps: SessionDeps = {
    input,
    arena,
    sfx: { play: () => calls.hits++, setVolume() {}, setMuted() {}, setHit() {} },
    hud,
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
  const session = startSession(cfg, raw, deps, (e) => ends.push(e), keepLock);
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

  it('reports stats from the input source', () => {
    const h = harness(gridshot);
    h.input.setHz(1000);
    h.frame(START + 16);
    h.frame(START + 32);
    const s = h.session.stats();
    expect(s.inputHz).toBe(1000);
    expect(s.fps).toBeGreaterThan(0);
    expect(s.frameMs).toBeGreaterThanOrEqual(0);
  });
});
