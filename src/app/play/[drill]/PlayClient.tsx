'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useCallback, useEffect, useRef, useState } from 'react';
import { createSfx, type Sfx } from '../../../audio/sfx';
import { startSession, type Session, type SessionEnd } from '../../../game/session';
import { bestAfterSave, escapeLeaves, formatScore, runVerticalFov, summaryOf } from '../../../game/setup';
import { createPointerLockInput, FakeInput, type InputSource, type LockResult } from '../../../input';
import { createArena, type Arena } from '../../../render/arena';
import { mountCrosshair } from '../../../render/crosshair';
import { degPerCount } from '../../../sens';
import { Run, type DrillId, type RunConfig } from '../../../sim';
import { activeMouse, bestScore, loadSettings, saveRun, type Settings } from '../../../store';
import { DebugOverlay } from '../../components/DebugOverlay';
import { Hud } from '../../components/Hud';

declare global {
  interface Window {
    __aimverInput?: FakeInput;
  }
}

interface Mode {
  e2e: boolean;
  seed: number;
  /** Run length override, e2e only. */
  ms: number | null;
  /** e2e only: the fake input reports no raw support (`&raw=0`). */
  noRaw: boolean;
}

/** FakeInput that reports raw movement as unavailable, for the browser tests. */
class NoRawFakeInput extends FakeInput {
  supportsRaw(): boolean {
    return false;
  }
  lock(el: HTMLElement): Promise<LockResult> {
    void el;
    return Promise.resolve({ locked: true, raw: false });
  }
}

function readMode(): Mode {
  const q = new URLSearchParams(window.location.search);
  // Simulated input is a dev and test tool: never honoured in a production build, where it would
  // save simulated runs into a real player's history.
  const e2e = process.env.NODE_ENV !== 'production' && q.get('e2e') === '1';
  const seed = Number(q.get('seed'));
  const ms = Number(q.get('ms'));
  return {
    e2e,
    seed: Number.isInteger(seed) ? seed >>> 0 : 1,
    ms: e2e && q.get('ms') !== null && Number.isFinite(ms) && ms > 0 ? ms : null,
    noRaw: e2e && q.get('raw') === '0',
  };
}

function randomSeed(): number {
  return crypto.getRandomValues(new Uint32Array(1))[0];
}

interface ResultView {
  drill: DrillId;
  score: number;
  accuracy: number;
  best: number | null;
  newBest: boolean;
}

interface Engine {
  arena: Arena;
  input: InputSource;
  session: Session | null;
  audio: AudioContext | null;
  sfx: Sfx | null;
  starting: boolean;
  /** Bumped per run so late async work from an old run is ignored. */
  runId: number;
}

type View = 'overlay' | 'playing' | 'result';

const fill: React.CSSProperties = { position: 'fixed', inset: 0 };

function applySound(sfx: Sfx, s: Settings): void {
  const v = s.sound.volume;
  sfx.setVolume(Number.isFinite(v) ? v : 0);
  sfx.setMuted(s.sound.muted === true);
}

export default function PlayClient({ drill }: { drill: DrillId }) {
  const router = useRouter();
  const [mode] = useState(readMode);
  const [initialSettings] = useState(loadSettings);
  const durationMs = mode.ms ?? initialSettings.durationMs;

  const stage = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const crosshair = useRef<HTMLDivElement>(null);
  const time = useRef<HTMLElement>(null);
  const primary = useRef<HTMLElement>(null);
  const secondary = useRef<HTMLElement>(null);
  const engine = useRef<Engine | null>(null);
  /** performance.now() of the last run abort; Escape is ignored shortly after (see escapeLeaves). */
  const lastAbortAt = useRef(-Infinity);

  const [view, setView] = useState<View>('overlay');
  const [rawMissing, setRawMissing] = useState(false);
  const [best, setBest] = useState<number | null>(null);
  const [result, setResult] = useState<ResultView | null>(null);
  const [debug, setDebug] = useState(false);
  // The start prompt is shown only once the engine exists, so a click can never be swallowed.
  const [ready, setReady] = useState(false);

  // Arena, input and listeners live outside React state for the page's lifetime.
  useEffect(() => {
    const el = canvas.current;
    if (!el) return;
    const arena = createArena(el);
    const input: InputSource = mode.e2e
      ? mode.noRaw
        ? new NoRawFakeInput()
        : new FakeInput()
      : createPointerLockInput();
    if (mode.e2e) window.__aimverInput = input as FakeInput;
    const e: Engine = { arena, input, session: null, audio: null, sfx: null, starting: false, runId: 0 };
    engine.current = e;
    setRawMissing(!input.supportsRaw());
    setReady(true);

    // Idle view: the drill's opening layout, straight ahead.
    const preview = new Run({ drill, seed: mode.seed, durationMs: 1, degPerCount: 1 });
    const idleAim = { yaw: 0, pitch: 0 };
    arena.setVerticalFov(runVerticalFov(initialSettings));
    arena.setTargets(preview.targets());
    const resize = () => {
      arena.resize();
      if (!e.session) arena.render(idleAim);
    };
    resize();
    const ro = new ResizeObserver(resize);
    ro.observe(el);
    document.addEventListener('fullscreenchange', resize);

    let alive = true;
    void bestScore(drill, durationMs).then((b) => {
      if (alive) setBest(b);
    });

    return () => {
      alive = false;
      ro.disconnect();
      document.removeEventListener('fullscreenchange', resize);
      e.session?.abort();
      e.session = null;
      input.dispose();
      arena.dispose();
      void e.audio?.close();
      if (mode.e2e) delete window.__aimverInput;
      engine.current = null;
      setReady(false);
    };
  }, [drill, durationMs, initialSettings, mode]);

  const onEnd = useCallback(
    async (end: SessionEnd, settings: Settings, seed: number, runId: number) => {
      const e = engine.current;
      if (!e || e.runId !== runId) return;
      e.session = null;
      if (end.kind === 'aborted') {
        lastAbortAt.current = performance.now();
        setView('overlay');
        return;
      }
      const r = end.result;
      setResult({ drill: r.drill, score: r.score, accuracy: r.accuracy, best: null, newBest: false });
      setView('result');
      const previous = await bestScore(r.drill, r.durationMs);
      const summary = summaryOf(r, seed, settings, end.raw, crypto.randomUUID(), new Date().toISOString());
      const saved = await saveRun(summary, end.log);
      if (engine.current?.runId !== runId) return;
      const { best: shown, newBest } = bestAfterSave(previous, r.score, saved);
      setBest(shown);
      setResult({ drill: r.drill, score: r.score, accuracy: r.accuracy, best: shown, newBest });
    },
    [],
  );

  const start = useCallback(async () => {
    const e = engine.current;
    const lockEl = stage.current;
    if (!e || !lockEl || e.session || e.starting) return;
    e.starting = true;
    const runId = ++e.runId;
    const settings = loadSettings();

    // Audio may only start inside a user gesture: create and resume it here, before any await.
    if (!e.audio && typeof AudioContext !== 'undefined') {
      const ctx = new AudioContext({ latencyHint: 'interactive' });
      e.audio = ctx;
      createSfx(ctx)
        .then((sfx) => {
          if (engine.current !== e) return;
          e.sfx = sfx;
          applySound(sfx, loadSettings());
        })
        .catch(() => undefined); // sound stays off
    }
    void e.audio?.resume();
    if (e.sfx) applySound(e.sfx, settings);

    const lock = await e.input.lock(lockEl);
    e.starting = false;
    if (engine.current !== e || e.runId !== runId) return;
    if (!lock.locked) return;
    setRawMissing(!lock.raw);

    if (crosshair.current) mountCrosshair(crosshair.current, settings.crosshair);
    const cfg: RunConfig = {
      drill,
      seed: mode.e2e ? mode.seed : randomSeed(),
      durationMs: mode.ms ?? settings.durationMs,
      degPerCount: degPerCount(settings.cm360, activeMouse(settings).dpi),
    };
    e.arena.setVerticalFov(runVerticalFov(settings));
    e.arena.resize();
    const hud = { time: time.current, primary: primary.current, secondary: secondary.current };
    if (!hud.time || !hud.primary || !hud.secondary) {
      e.input.unlock();
      return;
    }
    setView('playing');
    e.session = startSession(
      cfg,
      lock.raw,
      {
        input: e.input,
        arena: e.arena,
        get sfx() {
          return e.sfx;
        },
        hud: { time: hud.time, primary: hud.primary, secondary: hud.secondary },
        now: () => performance.now(),
        raf: (cb) => requestAnimationFrame(cb),
        cancelRaf: (id) => cancelAnimationFrame(id),
      },
      (end) => void onEnd(end, settings, cfg.seed, runId),
    );
  }, [drill, mode, onEnd]);

  const stats = useCallback(() => engine.current?.session?.stats() ?? null, []);

  useEffect(() => {
    const onKey = (ev: KeyboardEvent) => {
      if (ev.code === 'Backquote') {
        setDebug((d) => !d);
        return;
      }
      if (ev.code === 'KeyF') {
        if (document.fullscreenElement) void document.exitFullscreen();
        else void document.documentElement.requestFullscreen().catch(() => undefined);
        return;
      }
      if (ev.code === 'Escape') {
        // During a run the browser consumes Esc to release the lock, which aborts the run; that same
        // press must not also leave, whichever of the lock-lost event and the keydown comes first.
        const running = view === 'playing' || !!engine.current?.session;
        if (escapeLeaves(ev.repeat, running, performance.now(), lastAbortAt.current)) router.push('/');
        return;
      }
      if (ev.code === 'Tab') ev.preventDefault();
      if ((ev.code === 'KeyR' || ev.code === 'Tab') && view !== 'playing') void start();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [start, view, router]);

  return (
    <div ref={stage} style={{ ...fill, overflow: 'hidden', userSelect: 'none', background: 'var(--bg2)' }}>
      <canvas ref={canvas} style={{ ...fill, width: '100vw', height: '100vh', display: 'block' }} />
      <div ref={crosshair} style={{ ...fill, position: 'fixed', pointerEvents: 'none' }} />
      <Hud drill={drill} durationMs={durationMs} time={time} primary={primary} secondary={secondary} />
      {rawMissing && (
        <div
          data-testid="raw-notice"
          style={{ position: 'fixed', bottom: 14, right: 20, fontSize: 12, color: 'var(--yellow)', pointerEvents: 'none' }}
        >
          raw input unavailable
        </div>
      )}
      {debug && <DebugOverlay stats={stats} />}
      {view === 'overlay' && (
        <div data-testid="overlay" onClick={ready ? () => void start() : undefined} style={{ ...fill, ...panel, cursor: ready ? 'pointer' : 'default' }}>
          <div style={{ textAlign: 'center' }}>
            <h1 style={title}>{drill}</h1>
            <p style={{ margin: 0, color: 'var(--dim)' }}>
              {ready ? (
                <>
                  <b style={{ color: 'var(--blue)', fontWeight: 500 }}>click</b> to start
                </>
              ) : (
                '-'
              )}
            </p>
            <Link href="/" onClick={(ev) => ev.stopPropagation()} style={homeLink}>
              home
            </Link>
            {best !== null && (
              <p style={{ margin: '18px 0 0', color: 'var(--dim)', fontSize: 12 }}>
                best <span data-testid="overlay-best" style={{ color: 'var(--hi)' }}>{formatScore(drill, best)}</span>
              </p>
            )}
          </div>
        </div>
      )}
      {view === 'result' && result && (
        <div data-testid="result" style={{ ...fill, ...panel }}>
          <div style={{ display: 'grid', gap: 18, justifyItems: 'center' }}>
            <h1 style={title}>{result.drill}</h1>
            <div style={{ display: 'flex', gap: 34 }}>
              <Stat label="score" value={formatScore(result.drill, result.score)} testId="result-score" />
              {result.drill !== 'tracking' && (
                <Stat label="acc" value={`${(result.accuracy * 100).toFixed(1)}%`} testId="result-accuracy" />
              )}
              <Stat
                label={result.newBest ? 'new best' : 'best'}
                value={result.best === null ? '-' : formatScore(result.drill, result.best)}
                testId="result-best"
                accent={result.newBest}
              />
            </div>
            <button type="button" onClick={() => void start()} style={button}>
              restart
            </button>
            <Link href="/" style={homeLink}>
              home
            </Link>
          </div>
        </div>
      )}
      <div style={{ position: 'fixed', bottom: 14, left: 20, color: 'var(--dim)', fontSize: 12, pointerEvents: 'none' }}>
        <b style={keyStyle}>R</b> restart &nbsp; <b style={keyStyle}>F</b> fullscreen &nbsp; <b style={keyStyle}>esc</b> {view === 'playing' ? 'exit' : 'home'}
      </div>
    </div>
  );
}

function Stat(props: { label: string; value: string; testId: string; accent?: boolean }) {
  return (
    <div style={{ textAlign: 'center', fontSize: 11, textTransform: 'uppercase', letterSpacing: 1.2, color: props.accent ? 'var(--green)' : 'var(--dim)' }}>
      {props.label}
      <b data-testid={props.testId} style={{ display: 'block', fontSize: 26, letterSpacing: 0, fontWeight: 500, textTransform: 'none', color: 'var(--hi)' }}>
        {props.value}
      </b>
    </div>
  );
}

const panel: React.CSSProperties = {
  display: 'grid',
  placeItems: 'center',
  background: 'rgba(33, 37, 43, 0.72)',
};
const title: React.CSSProperties = { margin: '0 0 6px', fontSize: 30, color: 'var(--hi)', fontWeight: 500 };
const homeLink: React.CSSProperties = { display: 'inline-block', marginTop: 14, color: 'var(--dim)', textDecoration: 'none', fontSize: 12 };
const keyStyle: React.CSSProperties = { color: 'var(--fg)', fontWeight: 500 };
const button: React.CSSProperties = {
  font: 'inherit',
  color: 'var(--hi)',
  background: 'var(--bg3)',
  border: '1px solid var(--line)',
  padding: '6px 18px',
  cursor: 'pointer',
};
