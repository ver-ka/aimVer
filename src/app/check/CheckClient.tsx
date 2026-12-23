'use client';

import { useCallback, useEffect, useRef, useState, type RefObject } from 'react';
import { runVerticalFov } from '../../game/setup';
import { TurnCheck } from '../../game/turncheck';
import type { Arena } from '../../render/arena';
import { degPerCount } from '../../sens';
import { activeMouse } from '../../store';
import { getSettings } from '../components/useSettings';
import { formatCm360 } from '../settings/logic';
import { debugStats, type DebugReadout } from '../play/debug';
import { elementsOrUnlock, lockForRun, readMode, usePlayEngine, usePlayKeys, type View } from '../play/engine';
import { Stage, StartOverlay } from '../play/ui';
import { CHECK_HUD, startCheck } from './turn';

// The turn check: the arena with a marker at yaw 0 and no targets, turned by raw counts at the
// current settings exactly as a run turns (TurnCheck uses the simulation's own turnAim; the loop is
// startCheck, shared with the finder's turn check). Nothing is saved.

const NO_TARGETS: readonly never[] = [];

const { box, label, value, big, small } = CHECK_HUD;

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
  const { engineRef, lastAbortAtRef, ready, rawMissing, setRawMissing, lockNote } = usePlayEngine(canvas, mode, showIdle);

  const start = useCallback(async () => {
    const settings = getSettings();
    // The check page stores nothing, the raw result included.
    const locked = await lockForRun(engineRef, stage.current, crosshair.current, settings, { rememberRaw: false });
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

  const readDebug = useCallback((out: DebugReadout) => debugStats(engineRef.current, out), [engineRef]);

  return (
    <Stage
      stage={stage}
      canvas={canvas}
      crosshair={crosshair}
      view={view}
      rawMissing={rawMissing}
      lockNote={lockNote}
      debug={debug}
      readDebug={readDebug}
      rKey={view === 'playing' ? 'reset' : 'start'}
      hud={<CheckHud turned={turned} counts={counts} cm={cm} hz={hz} pitch={pitch} cm360={sens.cm360} dpi={sens.dpi} />}
    >
      {view === 'overlay' && <StartOverlay heading="check" ready={ready} onStart={startNow} best={null} />}
    </Stage>
  );
}
