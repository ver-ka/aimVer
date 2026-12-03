import type { Sfx } from '../audio/sfx';
import type { InputSink, InputSource } from '../input';
import type { Arena } from '../render/arena';
import { aimDir, LogWriter, rayHitsSphere, resolveParams, Run, type ClustersParams, type RunConfig, type RunLog, type RunResult, type Vec3 } from '../sim';
import { scoresPoints } from './setup';

export type SessionEnd = { kind: 'finished'; result: RunResult; log: RunLog; raw: boolean } | { kind: 'aborted' };

export interface SessionDeps {
  input: InputSource;
  arena: Arena;
  /** Read at each hit, so sound that finishes loading mid-run is used. */
  sfx: Sfx | null;
  hud: { time: HTMLElement; primary: HTMLElement; secondary: HTMLElement };
  /** performance.now, the clock event.timeStamp uses. */
  now(): number;
  raf(cb: (t: number) => void): number;
  cancelRaf(id: number): void;
}

export interface SessionStats {
  /** Loop work in the last frame (JS side). */
  frameMs: number;
  fps: number;
  inputHz: number;
}

export interface Session {
  /** Stops without calling onEnd and releases the lock (unless the session was started with keepLock). */
  abort(): void;
  stats(): SessionStats;
}

/** Tracking's live percentage is refreshed this often (run time), not every frame. */
const TRACKING_HUD_MS = 100;

/**
 * Runs one drill. Input goes to the log and the simulation inside the event handler; the frame
 * loop only advances time, draws and writes changed HUD text. Starts timing at the call, so call
 * it once the pointer lock has resolved.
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
  keepLock = false,
  freshLock = true,
): Session {
  const { input, arena, hud } = deps;
  const run = new Run(cfg);
  const log = new LogWriter(cfg, Math.ceil((cfg.durationMs / 1000) * 10000) + 1024);
  const tracking = cfg.drill === 'tracking';
  // Clusters shows its points (falling with time), accuracy, and kills of its count where the others
  // show the time: the run ends on the count.
  const clusters = cfg.drill === 'clusters';
  // Gridshot, precision and clusters show their running points; flicks shows hits (its score needs the whole run).
  const points = scoresPoints(cfg.drill);
  const startTs = deps.now();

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

  let frameMs = 0;
  let fps = 0;
  let lastFrame = -1;

  const runTime = (ts: number): number => {
    const t = ts - startTs;
    if (t < 0) return -1;
    if (t > clock) clock = t;
    return clock;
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
      const t = runTime(ts);
      if (t < 0) return;
      if (!primed) {
        primed = true;
        return;
      }
      if (overAt(t)) return;
      log.move(t, dx, dy);
      run.move(t, dx, dy);
    },
    down(ts) {
      const t = runTime(ts);
      if (t < 0 || overAt(t)) return;
      log.down(t);
      // Bring the run up to t (down would do the same), then note the target under the aim.
      run.advance(t);
      if (run.finished) return; // time ran out at t: not a shot
      captureAimed();
      if (run.down(t)) {
        deps.sfx?.play('hit');
        if (aimed) arena.pop(aimedX, aimedY, aimedZ, aimedR);
      }
    },
  };

  const writeHud = (t: number): void => {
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
  };

  let unsubscribeLost: () => void = () => {};

  const stop = (): void => {
    live = false;
    if (rafId !== 0) deps.cancelRaf(rafId);
    rafId = 0;
    input.setSink(null);
    unsubscribeLost();
  };

  const frame = (): void => {
    rafId = 0;
    if (!live) return;
    const begin = deps.now();
    if (lastFrame >= 0) {
      const dt = begin - lastFrame;
      if (dt > 0) fps = fps === 0 ? 1000 / dt : fps * 0.9 + (1000 / dt) * 0.1;
    }
    lastFrame = begin;

    const t = runTime(begin);
    run.advance(t);
    arena.setTargets(run.targets());
    arena.render(run.aim);

    if (run.finished) {
      // The last HUD shows the run as it ended: its own end time, not this frame's (clusters: the
      // points as of its last kill).
      const result = run.result();
      writeHud(result.endedAtMs);
      frameMs = deps.now() - begin;
      stop();
      if (!keepLock) input.unlock();
      onEnd({ kind: 'finished', result, log: log.finish(), raw });
      return;
    }
    writeHud(t);
    frameMs = deps.now() - begin;
    rafId = deps.raf(frame);
  };

  // Start from this run's zeroes, whatever the elements showed before (a previous step, a late
  // render). The caches stay unset, so the first frame writes every element again regardless.
  hud.time.textContent = clusters ? killText[0] : timeText[tenths];
  hud.primary.textContent = tracking ? '0%' : '0';
  hud.secondary.textContent = tracking ? '' : '0%';
  unsubscribeLost = input.onLockLost(() => {
    if (!live) return;
    stop();
    onEnd({ kind: 'aborted' });
  });
  input.setSink(sink);
  rafId = deps.raf(frame);

  return {
    abort() {
      if (!live) return;
      stop();
      if (!keepLock) input.unlock();
    },
    stats() {
      return { frameMs, fps, inputHz: input.measuredHz() };
    },
  };
}
