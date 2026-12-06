// The probe's in-page input driver. Each function here runs inside the page (page.evaluate), so it
// must be self-contained: no imports, no module constants. Nothing it does per tick allocates.

/** A scripted event, as e2e/scripts.ts writes them: run time in ms from the session's clock start, a move (0) or a click (1), and counts. */
export type Ev = [t: number, kind: 0 | 1, dx: number, dy: number];

/** What the windows are timed from. */
export type Anchor =
  /** The first session's clock start (a countdown start: its opening plus the countdown). */
  | 'clock'
  /** The first session's opening. */
  | 'open'
  /** The end of the first session: a playlist's pause begins there. */
  | 'pause'
  /** The last step's clock start (its first shot). */
  | 'last clock';

export interface DriverPlan {
  /** Per session in order (a playlist's steps, or a drill's one run), its script; a session past the list gets none. */
  scripts: Ev[][];
  /** A countdown start: the clock starts this long after each session opens. Null: the first shot, fired by the driver once the cue reads `shoot`. */
  countdownMs: number | null;
  /** Restart with R this often, counted from the first session's opening; 0 never. */
  restartEveryMs: number;
  anchor: Anchor;
  /** Window A starts this long after the anchor and lasts windowMs; window B, if any, follows for windowMs. */
  windowAt: number;
  windowMs: number;
}

/** The driver's record, kept in the page as `window.__probe`. Page times (performance.now) throughout; 0 is not yet. */
export interface ProbeState {
  /** Sessions opened so far (input.setSink with a sink): the first run, each restart, each playlist step. */
  sessions: number;
  opens: Float64Array;
  /** When each session let go of the input (input.setSink(null)). */
  closes: Float64Array;
  /** Each session's clock start. */
  clocks: Float64Array;
  aStart: number;
  aEnd: number;
  /** When the driver placed the start and end marks. */
  marks: Float64Array;
  /** Draw samples every 50 ms: time, draw calls, triangles, live hit rings, visible targets and hulls. */
  samples: number;
  sampleT: Float64Array;
  calls: Float64Array;
  tris: Float64Array;
  pops: Int32Array;
  targets: Int32Array;
  hulls: Int32Array;
  /** Window B's frame counter, run only while counting. */
  counting: boolean;
  frames: number;
  countFrom: number;
  countTo: number;
  count: (ts: number) => void;
  stop: () => void;
}

/** The marks bounding window A in the trace. */
export const MARK_A_START = 'probe-a-start';
export const MARK_A_END = 'probe-a-end';

declare global {
  interface Window {
    __probe?: ProbeState;
  }
}

/**
 * Starts the driver and the run. It wraps the fake input's setSink to see each session open and
 * close, clicks the start overlay, then on a 4 ms interval timer (not rAF) sends each due event
 * stamped with its due time: the session's script, and between its events drift moves at 1 kHz in
 * pairs that cancel (+1 then -1 counts; a pair with a script event inside it is skipped, so the aim
 * at each click is the script's). It primes each new session with the movement sample dropped after
 * a lock, fires each step's first shot under the first-shot start, restarts with R on its schedule,
 * places window A's marks, and samples the draw hooks every 50 ms.
 */
export function installDriver(plan: DriverPlan): void {
  const START = 'probe-a-start';
  const END = 'probe-a-end';
  const SESSIONS = 64;
  const SAMPLES = 4096;
  const SAMPLE_MS = 50;
  /** Past the first-shot guard (FIRST_SHOT_GUARD_MS, 200) after a session opens. */
  const FIRST_SHOT_AFTER_MS = 250;

  const input = window.__aimverInput!;
  const hooks = window.__aimverArena!;
  const scripts = plan.scripts.map((evs) => ({
    t: Float64Array.from(evs, (e) => e[0]),
    kind: Int32Array.from(evs, (e) => e[1]),
    dx: Int32Array.from(evs, (e) => e[2]),
    dy: Int32Array.from(evs, (e) => e[3]),
  }));
  const none = { t: new Float64Array(0), kind: new Int32Array(0), dx: new Int32Array(0), dy: new Int32Array(0) };

  const p: ProbeState = {
    sessions: 0,
    opens: new Float64Array(SESSIONS),
    closes: new Float64Array(SESSIONS),
    clocks: new Float64Array(SESSIONS),
    aStart: 0,
    aEnd: 0,
    marks: new Float64Array(2),
    samples: 0,
    sampleT: new Float64Array(SAMPLES),
    calls: new Float64Array(SAMPLES),
    tris: new Float64Array(SAMPLES),
    pops: new Int32Array(SAMPLES),
    targets: new Int32Array(SAMPLES),
    hulls: new Int32Array(SAMPLES),
    counting: false,
    frames: 0,
    countFrom: 0,
    countTo: 0,
    count(ts) {
      void ts;
      if (!p.counting) return;
      p.frames++;
      requestAnimationFrame(p.count);
    },
    stop() {
      clearInterval(timer);
    },
  };
  window.__probe = p;

  const setWindows = (anchorTs: number): void => {
    p.aStart = anchorTs + plan.windowAt;
    p.aEnd = p.aStart + plan.windowMs;
  };

  const setSink = input.setSink.bind(input);
  input.setSink = (sink) => {
    const now = performance.now();
    const n = p.sessions;
    if (sink && n < SESSIONS) {
      p.opens[n] = now;
      if (plan.countdownMs !== null) p.clocks[n] = now + plan.countdownMs;
      p.sessions = n + 1;
      if (n === 0 && plan.anchor === 'open') setWindows(now);
      if (n === 0 && plan.anchor === 'clock') setWindows(p.clocks[0]);
    } else if (!sink && n > 0 && p.closes[n - 1] === 0) {
      p.closes[n - 1] = now;
      if (n === 1 && plan.anchor === 'pause') setWindows(now);
    }
    setSink(sink);
  };

  let primed = 0; // sessions primed so far
  let cur = -1; // the session the script cursor is in
  let script = none;
  let next = 0; // the next script event
  let driftStart = 0;
  let pair = 0; // the next drift pair: +1 at driftStart + 2 * pair ms, -1 a millisecond later
  let nextSample = 0;
  let nextRestart = 0;

  const tick = (): void => {
    const now = performance.now();
    const n = p.sessions;
    if (n === 0) return;
    const live = p.closes[n - 1] === 0;
    if (cur !== n - 1) {
      cur = n - 1;
      script = cur < scripts.length ? scripts[cur] : none;
      next = 0;
      if (cur === 0) {
        driftStart = Math.ceil(now);
        nextSample = now;
        nextRestart = p.opens[0] + plan.restartEveryMs;
      }
    }
    if (primed < n && live) {
      primed = n;
      input.emitMove(now, 0, 0); // the movement sample dropped after the lock
    }

    if (p.aStart > 0 && p.marks[0] === 0 && now >= p.aStart) {
      performance.mark(START);
      p.marks[0] = now;
    }
    if (p.marks[0] > 0 && p.marks[1] === 0 && now >= p.aEnd) {
      performance.mark(END);
      p.marks[1] = now;
    }

    // The first shot starts a waiting step's clock, once past the guard and the cue reads shoot.
    if (plan.countdownMs === null && live && p.clocks[cur] === 0 && now >= p.opens[cur] + FIRST_SHOT_AFTER_MS) {
      const cue = document.querySelector('[data-testid="start-cue"]');
      if (cue && cue.textContent === 'shoot') {
        input.emitDown(now);
        p.clocks[cur] = now;
        if (cur === scripts.length - 1 && plan.anchor === 'last clock') setWindows(now);
      }
    }

    // Every event due by now, in time order: the script's, and whole drift pairs.
    const clock = p.clocks[cur];
    for (;;) {
      const st = live && clock > 0 && next < script.t.length ? clock + script.t[next] : Infinity;
      const pt = driftStart + 2 * pair;
      if (st <= now && st <= pt) {
        if (script.kind[next] === 0) input.emitMove(st, script.dx[next], script.dy[next]);
        else input.emitDown(st);
        next++;
      } else if (pt + 1 <= now) {
        if (st > pt && st < pt + 1) {
          pair++; // a script event falls inside this pair: skip it
          continue;
        }
        input.emitMove(pt, 1, 0);
        input.emitMove(pt + 1, -1, 0);
        pair++;
      } else break;
    }

    if (now >= nextSample && p.samples < SAMPLES) {
      const i = p.samples++;
      p.sampleT[i] = now;
      p.calls[i] = hooks.draws.calls;
      p.tris[i] = hooks.draws.triangles;
      p.pops[i] = hooks.drawn.popsVisible;
      p.targets[i] = hooks.drawn.visibleTargets;
      p.hulls[i] = hooks.drawn.visibleHulls;
      nextSample += SAMPLE_MS;
    }

    // Last, so the next tick primes the new session before it gets an event.
    if (plan.restartEveryMs > 0 && now >= nextRestart) {
      nextRestart += plan.restartEveryMs;
      window.dispatchEvent(new KeyboardEvent('keydown', { code: 'KeyR', key: 'r' }));
    }
  };

  const timer = setInterval(tick, 4);
  (document.querySelector('[data-testid="overlay"]') as HTMLElement).click();
}

/** Starts window B's frame counter: its own rAF callback, run only in window B. Answers the page time it started. */
export function startCounting(): number {
  const p = window.__probe!;
  p.frames = 0;
  p.counting = true;
  p.countFrom = performance.now();
  requestAnimationFrame(p.count);
  return p.countFrom;
}

/** Stops window B's frame counter. */
export function stopCounting(): { frames: number; from: number; to: number } {
  const p = window.__probe!;
  p.counting = false;
  p.countTo = performance.now();
  return { frames: p.frames, from: p.countFrom, to: p.countTo };
}

/** The window times once the anchor has happened, or null before. */
export function windowTimes(): { aStart: number; aEnd: number } | null {
  const p = window.__probe;
  return p && p.aStart > 0 ? { aStart: p.aStart, aEnd: p.aEnd } : null;
}

/** What the driver recorded, as plain arrays; stops it. */
export function readProbe(): {
  opens: number[];
  closes: number[];
  clocks: number[];
  marks: number[];
  sampleT: number[];
  calls: number[];
  tris: number[];
  pops: number[];
  targets: number[];
  hulls: number[];
  samplesFull: boolean;
} {
  const p = window.__probe!;
  p.stop();
  const n = p.sessions;
  const s = p.samples;
  return {
    opens: Array.from(p.opens.subarray(0, n)),
    closes: Array.from(p.closes.subarray(0, n)),
    clocks: Array.from(p.clocks.subarray(0, n)),
    marks: Array.from(p.marks),
    sampleT: Array.from(p.sampleT.subarray(0, s)),
    calls: Array.from(p.calls.subarray(0, s)),
    tris: Array.from(p.tris.subarray(0, s)),
    pops: Array.from(p.pops.subarray(0, s)),
    targets: Array.from(p.targets.subarray(0, s)),
    hulls: Array.from(p.hulls.subarray(0, s)),
    samplesFull: s === p.sampleT.length,
  };
}

export type ProbeRecord = ReturnType<typeof readProbe>;
