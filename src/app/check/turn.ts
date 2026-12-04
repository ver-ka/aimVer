import type { CSSProperties } from 'react';
import type { SessionStats } from '../../game/session';
import { formatSteps, stepsOf, type TurnCheck } from '../../game/turncheck';
import type { InputSink } from '../../input';
import { HUD_HALO } from '../components/Hud';
import type { Engine, Running } from '../play/engine';

// The turn check's live loop and HUD style, shared by /check and the finder's turn check: the arena
// turned by raw counts at the player's sens (TurnCheck uses the simulation's own turnAim), drawn every
// frame, the HUD numbers written only when they change.

/** The HUD elements the loop writes; `turned` always, the others where the page shows them. */
export interface CheckHudEls {
  turned: HTMLElement;
  counts?: HTMLElement;
  cm?: HTMLElement;
  hz?: HTMLElement;
  pitch?: HTMLElement;
}

/**
 * Feeds input to `check` and draws it every frame, writing HUD text only when a shown number
 * changes. The first movement sample after the lock is dropped, as a run drops it (see startSession).
 * `onLost` runs if the lock goes; `abort(keepLock)` stops it and releases the lock unless `keepLock`.
 */
export function startCheck(e: Engine, check: TurnCheck, hud: CheckHudEls, onLost: () => void): Running {
  const { input, arena } = e;
  let live = true;
  let rafId = 0;
  let primed = false;
  let shownTurned = NaN;
  let shownCounts = NaN;
  let shownCm = NaN;
  let shownPitch = NaN;
  let shownHz = NaN;
  let frameMs = 0;
  let fps = 0;
  let lastFrame = -1;

  const sink: InputSink = {
    move(ts, dx, dy) {
      void ts;
      if (!primed) {
        primed = true;
        return;
      }
      check.move(dx, dy);
    },
    down() {},
  };

  const writeHud = (): void => {
    const turned = stepsOf(check.turned(), 1);
    if (turned !== shownTurned) {
      shownTurned = turned;
      hud.turned.textContent = formatSteps(turned, 1);
    }
    if (hud.counts && check.counts !== shownCounts) {
      shownCounts = check.counts;
      hud.counts.textContent = String(check.counts);
    }
    if (hud.cm) {
      const cm = stepsOf(check.cm(), 2);
      if (cm !== shownCm) {
        shownCm = cm;
        hud.cm.textContent = formatSteps(cm, 2);
      }
    }
    if (hud.pitch) {
      const pitch = stepsOf(check.aim.pitch, 1);
      if (pitch !== shownPitch) {
        shownPitch = pitch;
        hud.pitch.textContent = formatSteps(pitch, 1);
      }
    }
    if (hud.hz) {
      const hz = input.measuredHz();
      if (hz !== shownHz) {
        shownHz = hz;
        hud.hz.textContent = String(hz);
      }
    }
  };

  let unsubscribeLost: () => void = () => {};
  const stop = (): void => {
    live = false;
    if (rafId !== 0) cancelAnimationFrame(rafId);
    rafId = 0;
    input.setSink(null);
    unsubscribeLost();
  };

  const frame = (): void => {
    rafId = 0;
    if (!live) return;
    const begin = performance.now();
    if (lastFrame >= 0) {
      const dt = begin - lastFrame;
      if (dt > 0) fps = fps === 0 ? 1000 / dt : fps * 0.9 + (1000 / dt) * 0.1;
    }
    lastFrame = begin;
    arena.render(check.aim);
    writeHud();
    frameMs = performance.now() - begin;
    rafId = requestAnimationFrame(frame);
  };

  unsubscribeLost = input.onLockLost(() => {
    if (!live) return;
    stop();
    onLost();
  });
  input.setSink(sink);
  writeHud();
  rafId = requestAnimationFrame(frame);

  return {
    abort(keepLock = false) {
      if (!live) return;
      stop();
      if (!keepLock) input.unlock();
    },
    stats(): SessionStats {
      return { frameMs, fps, inputHz: input.measuredHz() };
    },
  };
}

/** The turn check's HUD style: a row at the top left, `turned` big in blue, the rest as the play HUD's values. */
export const CHECK_HUD = (() => {
  const box: CSSProperties = { position: 'fixed', top: 16, left: 20, display: 'flex', alignItems: 'flex-end', gap: 26, pointerEvents: 'none' };
  const label: CSSProperties = { color: 'var(--hud-label, var(--dim))', textShadow: HUD_HALO, fontSize: 11, letterSpacing: 1.2 };
  const value: CSSProperties = { display: 'block', color: 'var(--hud-value, var(--hi))', fontSize: 22, letterSpacing: 0, fontWeight: 500 };
  const big: CSSProperties = { ...value, fontSize: 44, color: 'var(--blue)' };
  const small: CSSProperties = { ...value, fontSize: 13 };
  return { box, label, value, big, small };
})();
