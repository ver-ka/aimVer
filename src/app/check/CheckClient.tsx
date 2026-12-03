'use client';

import { useCallback, useEffect, useRef, useState, type RefObject } from 'react';
import type { SessionStats } from '../../game/session';
import { runVerticalFov } from '../../game/setup';
import { formatSteps, stepsOf, TurnCheck } from '../../game/turncheck';
import type { InputSink } from '../../input';
import type { Arena } from '../../render/arena';
import { degPerCount } from '../../sens';
import { activeMouse } from '../../store';
import { HUD_HALO } from '../components/Hud';
import { getSettings } from '../components/useSettings';
import { formatCm360 } from '../settings/logic';
import { elementsOrUnlock, lockForRun, readMode, usePlayEngine, usePlayKeys, type Engine, type Running, type View } from '../play/engine';
import { Stage, StartOverlay } from '../play/ui';

// The turn check: the arena with a marker at yaw 0 and no targets, turned by raw counts at the
// current settings exactly as a run turns (TurnCheck uses the simulation's own turnAim). Nothing is saved.

const NO_TARGETS: readonly never[] = [];

interface CheckHudEls {
  turned: HTMLElement;
  counts: HTMLElement;
  cm: HTMLElement;
  hz: HTMLElement;
  pitch: HTMLElement;
}

/**
 * Feeds input to `check` and draws it every frame, writing HUD text only when a shown number
 * changes. The first movement sample after the lock is dropped, as a run drops it (see startSession).
 */
function startCheck(e: Engine, check: TurnCheck, hud: CheckHudEls, onLost: () => void): Running {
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
    if (check.counts !== shownCounts) {
      shownCounts = check.counts;
      hud.counts.textContent = String(check.counts);
    }
    const cm = stepsOf(check.cm(), 2);
    if (cm !== shownCm) {
      shownCm = cm;
      hud.cm.textContent = formatSteps(cm, 2);
    }
    const pitch = stepsOf(check.aim.pitch, 1);
    if (pitch !== shownPitch) {
      shownPitch = pitch;
      hud.pitch.textContent = formatSteps(pitch, 1);
    }
    const hz = input.measuredHz();
    if (hz !== shownHz) {
      shownHz = hz;
      hud.hz.textContent = String(hz);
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
    abort() {
      if (!live) return;
      stop();
      input.unlock();
    },
    stats(): SessionStats {
      return { frameMs, fps, inputHz: input.measuredHz() };
    },
  };
}

const box: React.CSSProperties = { position: 'fixed', top: 16, left: 20, display: 'flex', alignItems: 'flex-end', gap: 26, pointerEvents: 'none' };
const label: React.CSSProperties = { color: 'var(--hud-label, var(--dim))', textShadow: HUD_HALO, fontSize: 11, letterSpacing: 1.2 };
const value: React.CSSProperties = { display: 'block', color: 'var(--hud-value, var(--hi))', fontSize: 22, letterSpacing: 0, fontWeight: 500 };
const big: React.CSSProperties = { ...value, fontSize: 44, color: 'var(--blue)' };
const small: React.CSSProperties = { ...value, fontSize: 13 };

/** Static markup; the check writes the live numbers straight into these elements. */
function CheckHud({
  turned,
  counts,
  cm,
  hz,
  pitch,
  cm360,
  dpi,
}: {
  turned: RefObject<HTMLElement | null>;
  counts: RefObject<HTMLElement | null>;
  cm: RefObject<HTMLElement | null>;
  hz: RefObject<HTMLElement | null>;
  pitch: RefObject<HTMLElement | null>;
  cm360: number;
  dpi: number;
}) {
  return (
    <div style={box} data-testid="check-hud">
      <div style={label}>
        turned
        <b ref={turned} style={big} data-testid="check-turned">
          0.0
        </b>
      </div>
      <div style={label}>
        counts
        <b ref={counts} style={value} data-testid="check-counts">
          0
        </b>
      </div>
      <div style={label}>
        cm
        <b ref={cm} style={value} data-testid="check-cm">
          0.00
        </b>
      </div>
      <div style={label}>
        cm/360
        <b style={value} data-testid="check-cm360">
          {formatCm360(cm360)}
        </b>
      </div>
      <div style={label}>
        dpi
        <b style={value} data-testid="check-dpi">
          {dpi}
        </b>
      </div>
      <div style={label}>
        hz
        <b ref={hz} style={value} data-testid="check-hz">
          0
        </b>
      </div>
      <div style={label}>
        pitch
        <b ref={pitch} style={small} data-testid="check-pitch">
          0.0
        </b>
      </div>
    </div>
  );
}

function sensOf(): { cm360: number; dpi: number } {
  const s = getSettings();
  return { cm360: s.cm360, dpi: activeMouse(s).dpi };
}

export default function CheckClient() {
  const [mode] = useState(readMode);
  const [initialSettings] = useState(getSettings);
  const [sens, setSens] = useState(sensOf);

  const stage = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const crosshair = useRef<HTMLDivElement>(null);
  const turned = useRef<HTMLElement>(null);
  const counts = useRef<HTMLElement>(null);
  const cm = useRef<HTMLElement>(null);
  const hz = useRef<HTMLElement>(null);
  const pitch = useRef<HTMLElement>(null);
  const checkRef = useRef<TurnCheck | null>(null);

  const [view, setView] = useState<View>('overlay');

  // Idle view: the marker straight ahead, no targets.
  const showIdle = useCallback(
    (arena: Arena) => {
      arena.setVerticalFov(runVerticalFov(initialSettings));
      arena.setTargets(NO_TARGETS);
      arena.setMarker(true);
    },
    [initialSettings],
  );
  const { engineRef, lastAbortAtRef, ready, rawMissing, setRawMissing } = usePlayEngine(canvas, mode, showIdle);

  const start = useCallback(async () => {
    const settings = getSettings();
    const locked = await lockForRun(engineRef, stage.current, crosshair.current, settings);
    if (!locked) return;
    const { e, runId, raw } = locked;
    setRawMissing(!raw);
    const dpi = activeMouse(settings).dpi;
    setSens({ cm360: settings.cm360, dpi });
    const hud = elementsOrUnlock(e, { turned, counts, cm, hz, pitch });
    if (!hud) return;
    // A fresh zero at every lock: the aim back on the marker.
    const check = new TurnCheck(degPerCount(settings.cm360, dpi), dpi);
    checkRef.current = check;
    setView('playing');
    e.running = startCheck(e, check, hud, () => {
      if (engineRef.current !== e || e.runId !== runId) return;
      e.running = null;
      lastAbortAtRef.current = performance.now();
      setView('overlay');
    });
  }, [engineRef, lastAbortAtRef, setRawMissing]);

  const startNow = useCallback(() => void start(), [start]);
  const debug = usePlayKeys(view, engineRef, lastAbortAtRef, startNow);

  // R or Space puts the zero back while locked.
  useEffect(() => {
    if (view !== 'playing') return;
    const onKey = (ev: KeyboardEvent) => {
      if (ev.code !== 'KeyR' && ev.code !== 'Space') return;
      ev.preventDefault();
      checkRef.current?.reset();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [view]);

  const stats = useCallback(() => engineRef.current?.running?.stats() ?? null, [engineRef]);

  return (
    <Stage
      stage={stage}
      canvas={canvas}
      crosshair={crosshair}
      view={view}
      rawMissing={rawMissing}
      debug={debug}
      stats={stats}
      rKey={view === 'playing' ? 'reset' : 'start'}
      hud={<CheckHud turned={turned} counts={counts} cm={cm} hz={hz} pitch={pitch} cm360={sens.cm360} dpi={sens.dpi} />}
    >
      {view === 'overlay' && <StartOverlay heading="check" ready={ready} onStart={startNow} best={null} />}
    </Stage>
  );
}
