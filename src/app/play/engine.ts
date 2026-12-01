'use client';

import { useRouter } from 'next/navigation';
import { useEffect, useRef, useState, type RefObject } from 'react';
import { createSfx, type Sfx } from '../../audio/sfx';
import type { SessionDeps, SessionStats } from '../../game/session';
import { escapeLeaves, runVerticalFov } from '../../game/setup';
import { createPointerLockInput, FakeInput, type InputSource, type LockResult } from '../../input';
import { createArena, type Arena } from '../../render/arena';
import { mountCrosshair } from '../../render/crosshair';
import { loadSettings, type Settings } from '../../store';

// Shared by the single-drill and the playlist play pages: test mode, the engine's lifecycle, the
// start sequence (sound inside the gesture, then the lock) and the keys.

declare global {
  interface Window {
    __aimverInput?: FakeInput;
  }
}

export interface Mode {
  e2e: boolean;
  seed: number;
  /** Run (or every step's) length override, e2e only. */
  ms: number | null;
  /** Countdown length override between playlist steps, e2e only. */
  cd: number | null;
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

export function readMode(): Mode {
  const q = new URLSearchParams(window.location.search);
  // Simulated input is a dev and test tool: never honoured in a production build, where it would
  // save simulated runs into a real player's history.
  const e2e = process.env.NODE_ENV !== 'production' && q.get('e2e') === '1';
  const seed = Number(q.get('seed'));
  const positive = (key: string): number | null => {
    const v = Number(q.get(key));
    return e2e && q.get(key) !== null && Number.isFinite(v) && v > 0 ? v : null;
  };
  return {
    e2e,
    seed: Number.isInteger(seed) ? seed >>> 0 : 1,
    ms: positive('ms'),
    cd: positive('cd'),
    noRaw: e2e && q.get('raw') === '0',
  };
}

export function randomSeed(): number {
  return crypto.getRandomValues(new Uint32Array(1))[0];
}

/** A live single run or playlist. */
export interface Running {
  abort(): void;
  stats(): SessionStats | null;
}

export interface Engine {
  arena: Arena;
  input: InputSource;
  running: Running | null;
  audio: AudioContext | null;
  sfx: Sfx | null;
  starting: boolean;
  /** Bumped per run so late async work from an old run is ignored. */
  runId: number;
}

export type View = 'overlay' | 'playing' | 'result';

function applySound(sfx: Sfx, s: Settings): void {
  const v = s.sound.volume;
  sfx.setVolume(Number.isFinite(v) ? v : 0);
  sfx.setMuted(s.sound.muted === true);
}

/**
 * Arena, input and listeners, outside React state for the page's lifetime. `showIdle` sets the
 * arena's idle view (fov and targets); it is rendered straight ahead whenever nothing runs.
 * `ready` turns true once the engine exists: the start prompt waits for it, so a click is never swallowed.
 * Set `lastAbortAtRef` to performance.now() when a run aborts (see usePlayKeys).
 */
export function usePlayEngine(canvasRef: RefObject<HTMLCanvasElement | null>, mode: Mode, showIdle: (arena: Arena) => void) {
  const engineRef = useRef<Engine | null>(null);
  /** performance.now() of the last run abort; Escape is ignored shortly after (see escapeLeaves). */
  const lastAbortAtRef = useRef(-Infinity);
  const [rawMissing, setRawMissing] = useState(false);
  const [ready, setReady] = useState(false);

  useEffect(() => {
    const el = canvasRef.current;
    if (!el) return;
    const arena = createArena(el);
    const input: InputSource = mode.e2e
      ? mode.noRaw
        ? new NoRawFakeInput()
        : new FakeInput()
      : createPointerLockInput();
    if (mode.e2e) window.__aimverInput = input as FakeInput;
    const e: Engine = { arena, input, running: null, audio: null, sfx: null, starting: false, runId: 0 };
    engineRef.current = e;
    setRawMissing(!input.supportsRaw());
    setReady(true);

    const idleAim = { yaw: 0, pitch: 0 };
    showIdle(arena);
    const resize = () => {
      arena.resize();
      if (!e.running) arena.render(idleAim);
    };
    resize();
    const ro = new ResizeObserver(resize);
    ro.observe(el);
    document.addEventListener('fullscreenchange', resize);

    return () => {
      ro.disconnect();
      document.removeEventListener('fullscreenchange', resize);
      e.running?.abort();
      e.running = null;
      input.dispose();
      arena.dispose();
      void e.audio?.close();
      if (mode.e2e) delete window.__aimverInput;
      engineRef.current = null;
      setReady(false);
    };
  }, [canvasRef, mode, showIdle]);

  return { engineRef, lastAbortAtRef, ready, rawMissing, setRawMissing };
}

/**
 * The start sequence, called from the click or key handler: starts sound inside the gesture, locks
 * the pointer, then mounts the crosshair and sets the view for the current settings. Null when a run
 * is already live or starting, the start lost a race with a newer one or the page, or the lock was refused.
 */
export async function lockForRun(
  engineRef: RefObject<Engine | null>,
  lockEl: HTMLElement | null,
  crosshairEl: HTMLElement | null,
  settings: Settings,
): Promise<{ e: Engine; runId: number; raw: boolean } | null> {
  const e = engineRef.current;
  if (!e || !lockEl || e.running || e.starting) return null;
  e.starting = true;
  const runId = ++e.runId;

  // Audio may only start inside a user gesture: create and resume it here, before any await.
  if (!e.audio && typeof AudioContext !== 'undefined') {
    const ctx = new AudioContext({ latencyHint: 'interactive' });
    e.audio = ctx;
    createSfx(ctx)
      .then((sfx) => {
        if (engineRef.current !== e) return;
        e.sfx = sfx;
        applySound(sfx, loadSettings());
      })
      .catch(() => undefined); // sound stays off
  }
  void e.audio?.resume();
  if (e.sfx) applySound(e.sfx, settings);

  const lock = await e.input.lock(lockEl);
  e.starting = false;
  if (engineRef.current !== e || e.runId !== runId) return null;
  if (!lock.locked) return null;

  if (crosshairEl) mountCrosshair(crosshairEl, settings.crosshair);
  e.arena.setVerticalFov(runVerticalFov(settings));
  e.arena.resize();
  return { e, runId, raw: lock.raw };
}

/** The HUD elements a session writes to, or null (and the lock released) if one is missing. */
export function hudOrUnlock(
  e: Engine,
  refs: { time: RefObject<HTMLElement | null>; primary: RefObject<HTMLElement | null>; secondary: RefObject<HTMLElement | null> },
): SessionDeps['hud'] | null {
  const time = refs.time.current;
  const primary = refs.primary.current;
  const secondary = refs.secondary.current;
  if (!time || !primary || !secondary) {
    e.input.unlock();
    return null;
  }
  return { time, primary, secondary };
}

export function sessionDeps(e: Engine, hud: SessionDeps['hud']): SessionDeps {
  return {
    input: e.input,
    arena: e.arena,
    get sfx() {
      return e.sfx;
    },
    hud,
    now: () => performance.now(),
    raf: (cb) => requestAnimationFrame(cb),
    cancelRaf: (id) => cancelAnimationFrame(id),
  };
}

/**
 * The play pages' keys: backquote toggles the debug overlay (returned as `debug`), F fullscreen,
 * Esc home (see escapeLeaves, with `lastAbortAtRef` from usePlayEngine), R or Tab restart from the
 * overlay or result.
 */
export function usePlayKeys(view: View, engineRef: RefObject<Engine | null>, lastAbortAtRef: RefObject<number>, start: () => void): boolean {
  const router = useRouter();
  const [debug, setDebug] = useState(false);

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
        const running = view === 'playing' || !!engineRef.current?.running;
        if (escapeLeaves(ev.repeat, running, performance.now(), lastAbortAtRef.current)) router.push('/');
        return;
      }
      if (ev.code === 'Tab') ev.preventDefault();
      if ((ev.code === 'KeyR' || ev.code === 'Tab') && view !== 'playing') start();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [start, view, router, engineRef, lastAbortAtRef]);

  return debug;
}
