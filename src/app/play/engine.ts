'use client';

import { useRouter } from 'next/navigation';
import { useEffect, useRef, useState, type RefObject } from 'react';
import { loadLocalManifest } from '../../audio/local';
import { createSfx, type Sfx } from '../../audio/sfx';
import { FrameStats } from '../../game/frames';
import type { TaskDeps } from '../../game/session';
import { escapeLeavesOn, runVerticalFov } from '../../game/setup';
import { createPointerLockInput, FakeInput, type InputSource, type LockResult } from '../../input';
import { arenaDrawn, createArena, drawInfo, type Arena, type ArenaDrawn, type DrawInfo } from '../../render/arena';
import { mountCrosshair } from '../../render/crosshair';
import { resolveDisplay, skyTone, type ResolvedDisplay } from '../../render/display';
import { effectiveSounds, loadPerformance, saveLastRaw, type Settings } from '../../store';
import { honoursTestMode, parseMode, type Mode } from './mode';
import { getSettings } from '../components/useSettings';
import { useSupporter } from '../components/useSupporter';
import { liveSlot } from './live';

// Shared by the single-drill and the playlist play pages: test mode, the engine's lifecycle, the
// start sequence (the lock, then the sound resumed inside the gesture) and the keys.

declare global {
  interface Window {
    __aimverInput?: FakeInput;
    /**
     * Test mode only: what the arena was last told to draw, what it draws, how many hit pops it has
     * started, the aim it last drew, and the last render's draw calls and triangles.
     */
    __aimverArena?: { display: ResolvedDisplay | null; drawn: ArenaDrawn; popCount: number; aim: { yaw: number; pitch: number }; draws: DrawInfo };
  }
}

export type { Mode };

/** FakeInput that reports raw movement as unavailable, for the browser tests. */
class NoRawFakeInput extends FakeInput {
  supportsRaw(): boolean {
    return false;
  }
  lock(el: HTMLElement): Promise<LockResult> {
    void el;
    this.locks++;
    this.locked = true;
    return Promise.resolve({ locked: true, raw: false });
  }
}

export function readMode(): Mode {
  // Both are inlined at build time: next.config.mjs sets the probe flag in every build, '' outside the probe.
  return parseMode(window.location.search, !honoursTestMode(process.env.NODE_ENV, process.env.NEXT_PUBLIC_AIMVER_PROBE));
}

export function randomSeed(): number {
  return crypto.getRandomValues(new Uint32Array(1))[0];
}

/** A live single run or playlist. */
export interface Running {
  /** Stops it; the lock is released unless `keepLock`. */
  abort(keepLock?: boolean): void;
}

export interface Engine {
  arena: Arena;
  input: InputSource;
  running: Running | null;
  audio: AudioContext | null;
  sfx: Sfx | null;
  /** Whether the player is a supporter (useSupporter): a supporter sound, in any slot, plays only then. */
  supporter: boolean;
  starting: boolean;
  /** Bumped per run so late async work from an old run is ignored. */
  runId: number;
  /** Shows (or clears) the lock's note on the page's Stage. */
  noteLock(note: LockNote | null): void;
  /** The frame stats of the current or last session; each session resets it. */
  frames: FrameStats;
}

/** What a start click is waiting on: `waiting` while the browser holds the mouse lock back, `refused` once it said no. */
export type LockNote = 'waiting' | 'refused';
/** A lock slower than this shows as waiting; the usual one takes a few ms and shows nothing. */
const LOCK_NOTE_MS = 150;

export type View = 'overlay' | 'playing' | 'result';

/**
 * The arena draws the display settings; `stage` (the element holding the canvas and HUD) gets
 * `data-sky`, which turns the HUD dark over a light sky (globals.css).
 */
function applyDisplay(arena: Arena, stage: HTMLElement | null, s: Settings): void {
  const d = resolveDisplay(s.display);
  arena.setDisplay(d);
  if (stage) stage.dataset.sky = skyTone(d.map.sky);
}

/** The stage's `data-sky` as applyDisplay sets it for these settings: a flashlight run, which darkens it, puts it back at its end. */
export function restoreSky(stage: HTMLElement | null, s: Settings): void {
  if (stage) stage.dataset.sky = skyTone(resolveDisplay(s.display).map.sky);
}

function applySound(sfx: Sfx, s: Settings, supporter: boolean): void {
  sfx.apply(effectiveSounds(s.sound, supporter));
}

/**
 * The run's sound, made once per engine: an AudioContext and its sounds (`createSfx`). Making a
 * context can take a long task (about 200 ms measured), so it is made while the start screen sits
 * idle, not on the start click. Made outside a gesture, it starts suspended; the start resumes it.
 */
function makeSound(engineRef: RefObject<Engine | null>, e: Engine): void {
  if (e.audio || typeof AudioContext === 'undefined') return;
  const ctx = new AudioContext({ latencyHint: 'interactive' });
  e.audio = ctx;
  // A run plays no UI sounds; the local manifest answers null outside development.
  loadLocalManifest()
    .then((local) => createSfx(ctx, { ui: [], local }))
    .then((sfx) => {
      if (engineRef.current !== e) return;
      e.sfx = sfx;
      applySound(sfx, getSettings(), e.supporter);
    })
    .catch(() => undefined); // sound stays off
}

/** Calls `fn` once the page is idle (at most `timeoutMs` later), or without idle callbacks after the next frame; answers a cancel. */
function whenIdle(fn: () => void, timeoutMs: number): () => void {
  if (typeof requestIdleCallback === 'function') {
    const id = requestIdleCallback(fn, { timeout: timeoutMs });
    return () => cancelIdleCallback(id);
  }
  let timer: ReturnType<typeof setTimeout> | undefined;
  const frame = requestAnimationFrame(() => {
    timer = setTimeout(fn, 0);
  });
  return () => {
    cancelAnimationFrame(frame);
    clearTimeout(timer);
  };
}

/**
 * Arena, input and listeners, outside React state for the page's lifetime. The arena draws the
 * display settings read on page load; `showIdle` sets its idle view (fov and targets); it is rendered
 * straight ahead whenever nothing runs.
 * `ready` turns true once the engine exists: the start prompt waits for it, so a click is never swallowed.
 * Set `lastAbortAtRef` to performance.now() when a run aborts (see usePlayKeys).
 */
export function usePlayEngine(canvasRef: RefObject<HTMLCanvasElement | null>, mode: Mode, showIdle: (arena: Arena) => void) {
  const engineRef = useRef<Engine | null>(null);
  /** performance.now() of the last run abort; Escape is ignored shortly after (see escapeLeaves). */
  const lastAbortAtRef = useRef(-Infinity);
  const [rawMissing, setRawMissing] = useState(false);
  const [ready, setReady] = useState(false);
  const [lockNote, setLockNote] = useState<LockNote | null>(null);
  const supporter = useSupporter();
  /** The latest, for the engine made in the effect below. */
  const supporterRef = useRef(supporter);
  useEffect(() => {
    supporterRef.current = supporter;
    const e = engineRef.current;
    if (!e) return;
    e.supporter = supporter;
    // Settled mid-page (the account answers after the engine is made): the next hit plays the right sound.
    if (e.sfx && !e.running) applySound(e.sfx, getSettings(), supporter);
  }, [supporter]);

  useEffect(() => {
    const el = canvasRef.current;
    if (!el) return;
    const probe = mode.e2e ? { display: null as ResolvedDisplay | null, drawn: arenaDrawn(), popCount: 0, aim: { yaw: 0, pitch: 0 }, draws: drawInfo() } : null;
    if (probe) window.__aimverArena = probe;
    // This device's performance settings as the page opens. Anti-aliasing is fixed with the context, so a
    // change applies when a play page next opens; the render scale is read again at each run start.
    const perf = loadPerformance();
    const arena = createArena(
      el,
      probe
        ? {
            onDisplay: (d) => {
              probe.display = d;
            },
            onPop: () => {
              probe.popCount++;
            },
            drawn: probe.drawn,
          }
        : {},
      { antialias: perf.antialias, lowLatency: perf.lowLatency },
    );
    if (probe) {
      const draw = arena.render;
      arena.render = (aim) => {
        probe.aim.yaw = aim.yaw;
        probe.aim.pitch = aim.pitch;
        draw(aim);
        arena.drawInfo(probe.draws);
      };
    }
    const input: InputSource = mode.e2e
      ? mode.noRaw
        ? new NoRawFakeInput()
        : new FakeInput()
      : createPointerLockInput();
    if (mode.e2e) window.__aimverInput = input as FakeInput;
    // A live session tells the sync engine to hold its work (setRunActive) for as long as it runs:
    // every page sets and clears `running`, so this one place covers runs, playlists and the finder.
    const live = liveSlot<Running>();
    const e: Engine = {
      arena,
      input,
      get running() {
        return live.get();
      },
      set running(r: Running | null) {
        live.set(r);
      },
      audio: null,
      sfx: null,
      supporter: supporterRef.current,
      starting: false,
      runId: 0,
      noteLock: setLockNote,
      frames: new FrameStats(),
    };
    engineRef.current = e;
    setRawMissing(!input.supportsRaw());
    setReady(true);
    // The sound is made once the start screen has drawn and the page is idle, ready before the first shot.
    const cancelSound = whenIdle(() => makeSound(engineRef, e), 1000);

    const idleAim = { yaw: 0, pitch: 0 };
    applyDisplay(arena, el.parentElement, getSettings()); // the canvas sits directly in the stage
    arena.setRenderScale(perf.renderScale);
    showIdle(arena);
    const resize = () => {
      arena.resize();
      if (!e.running) arena.render(idleAim);
    };
    resize();
    const ro = new ResizeObserver(resize);
    ro.observe(el);
    document.addEventListener('fullscreenchange', resize);
    // After a GPU reset three rebuilds its state; the idle view is drawn only on demand, so draw it again.
    const restored = () => {
      if (!e.running) arena.render(idleAim);
    };
    el.addEventListener('webglcontextrestored', restored);

    return () => {
      cancelSound();
      ro.disconnect();
      document.removeEventListener('fullscreenchange', resize);
      el.removeEventListener('webglcontextrestored', restored);
      e.running?.abort();
      e.running = null;
      input.dispose();
      arena.dispose();
      void e.audio?.close();
      if (mode.e2e) {
        delete window.__aimverInput;
        delete window.__aimverArena;
      }
      engineRef.current = null;
      setReady(false);
    };
  }, [canvasRef, mode, showIdle]);

  return { engineRef, lastAbortAtRef, ready, rawMissing, setRawMissing, lockNote };
}

/**
 * The start sequence, called from the click or key handler: asks for the pointer lock, resumes the
 * sound inside the gesture, then mounts the crosshair and sets the view for the current settings and
 * this device's render scale. The lock's raw
 * result is remembered (saveLastRaw) unless `rememberRaw` is false. Null when a run
 * is already live or starting, the start lost a race with a newer one or the page, or the lock was refused.
 */
export async function lockForRun(
  engineRef: RefObject<Engine | null>,
  lockEl: HTMLElement | null,
  crosshairEl: HTMLElement | null,
  settings: Settings,
  opts: { rememberRaw?: boolean } = {},
): Promise<{ e: Engine; runId: number; raw: boolean } | null> {
  const e = engineRef.current;
  if (!e || !lockEl || e.running || e.starting) return null;
  e.starting = true;
  const runId = ++e.runId;

  // The lock is asked for first, so nothing delays it. Audio may only start inside a user gesture: it
  // is resumed here, before any await (and made here, when a start beats the idle page that makes it).
  const locking = e.input.lock(lockEl);
  makeSound(engineRef, e);
  void e.audio?.resume();
  if (e.sfx) applySound(e.sfx, settings, e.supporter);

  // A click that starts nothing yet, or never, says so.
  e.noteLock(null);
  const slow = setTimeout(() => e.noteLock('waiting'), LOCK_NOTE_MS);
  const lock = await locking;
  clearTimeout(slow);
  e.starting = false;
  if (engineRef.current === e) e.noteLock(lock.locked ? null : 'refused');
  if (engineRef.current !== e || e.runId !== runId) return null;
  if (!lock.locked) return null;
  // The real raw result, for pages that show it before their own first lock (the finder's start screen).
  if (opts.rememberRaw !== false) saveLastRaw(lock.raw);

  if (crosshairEl) mountCrosshair(crosshairEl, settings.crosshair);
  applyDisplay(e.arena, lockEl, settings);
  e.arena.setVerticalFov(runVerticalFov(settings));
  const perf = loadPerformance();
  e.arena.setRenderScale(perf.renderScale);
  // The counter shows during a run only, and only when this device's setting is on (the turn check lends it back).
  e.frames.counter(perf.fpsCounter ? lockEl.querySelector<HTMLElement>('[data-testid="fps"]') : null);
  e.arena.resize();
  return { e, runId, raw: lock.raw };
}

/** The elements a run writes to, by name, or null (and the lock released) if any is missing. */
export function elementsOrUnlock<K extends string>(
  e: Engine,
  refs: Record<K, RefObject<HTMLElement | null>>,
): Record<K, HTMLElement> | null {
  const found = {} as Record<K, HTMLElement>;
  for (const key in refs) {
    const el = refs[key].current;
    if (!el) {
      e.input.unlock();
      return null;
    }
    found[key] = el;
  }
  return found;
}

/** A session's deps on this engine, with the page's HUD elements (a drill's, or any task's). */
export function sessionDeps<H extends TaskDeps['hud']>(e: Engine, hud: H): TaskDeps & { hud: H } {
  return {
    input: e.input,
    arena: e.arena,
    get sfx() {
      return e.sfx;
    },
    hud,
    frames: e.frames,
    now: () => performance.now(),
    raf: (cb) => requestAnimationFrame(cb),
    cancelRaf: (id) => cancelAnimationFrame(id),
  };
}

/** A key pressed in a field (the pause panel's settings): it types there and starts or toggles nothing. */
export function typingIn(target: EventTarget | null): boolean {
  const el = target as HTMLElement | null;
  if (!el || typeof el.closest !== 'function') return false;
  return el.isContentEditable || el.closest('input, textarea, select') !== null;
}

/**
 * The play pages' keys: backquote toggles the debug overlay (returned as `debug`), F fullscreen,
 * Esc home (see escapeLeaves, with `lastAbortAtRef` from usePlayEngine), R or Tab restart from the
 * overlay or result (not from inside an open share menu), and while playing `restart` if given (a held key restarts once).
 * With the pause panel open (`pause.open`), Esc closes it instead of leaving. Keys typed into a
 * field do nothing here but Esc.
 */
export function usePlayKeys(
  view: View,
  engineRef: RefObject<Engine | null>,
  lastAbortAtRef: RefObject<number>,
  start: () => void,
  restart?: () => void,
  pause?: { open: boolean; close: () => void },
): boolean {
  const router = useRouter();
  const [debug, setDebug] = useState(false);

  useEffect(() => {
    const onKey = (ev: KeyboardEvent) => {
      // The share control (ShareMenu.tsx), open or closed, keeps its keys: Enter and Space press the icon.
      if ((ev.target as Element | null)?.closest?.('.share-wrap')) return;
      if (ev.code !== 'Escape' && typingIn(ev.target)) return;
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
        if (!escapeLeavesOn(ev, running, lastAbortAtRef.current)) return;
        if (pause?.open) pause.close();
        else router.push('/');
        return;
      }
      if (ev.code === 'Tab') ev.preventDefault();
      if (ev.code !== 'KeyR' && ev.code !== 'Tab') return;
      if (view !== 'playing') start();
      else if (restart && !ev.repeat) restart();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [start, restart, view, router, engineRef, lastAbortAtRef, pause]);

  return debug;
}
