'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { startFinder, type FinderEnd } from '../../game/finder';
import { runVerticalFov } from '../../game/setup';
import {
  BETWEEN_BLOCKS_MS,
  FinderBlock,
  blockConfig,
  blockLabel,
  estimate,
  logIds,
  newProgress,
  nextPlan,
  planFor,
  pooledSessions,
  resultView,
  sensRows,
  sessionRecord,
  startView,
  type FinderEstimate,
  type FinderProgress,
  type FinderStep,
  type PlayerContext,
  type SessionPlan,
} from '../../finder';
import type { Arena } from '../../render/arena';
import { degPerCount } from '../../sens';
import {
  activeMouse,
  clearFinder,
  currentSessions,
  listFinderSessions,
  saveBlockLog,
  saveFinderSession,
  type FinderSession,
  type Settings,
} from '../../store';
import { FinderHud, StartCue } from '../components/Hud';
import { getSettings, updateSettings, useSettings } from '../components/useSettings';
import { elementsOrUnlock, lockForRun, randomSeed, sessionDeps, usePlayEngine, type Engine } from '../play/engine';
import { Stage } from '../play/ui';
import { setCm360 } from '../settings/logic';
import { parseFinderMode, type FinderMode } from './mode';
import { FinderPaused, FinderResult, FinderStart } from './views';

// The sens finder page: the start screen, the session over the arena (warm-up, ten blind blocks with
// countdowns, a pause on Esc or a lost lock), and the result. Sessions and block logs are saved in the
// finder's own database once a session is complete; an unfinished session is never saved.

type View = 'start' | 'playing' | 'paused' | 'result';

interface Shown {
  est: FinderEstimate | null;
  /** The finished session's own rows (its five values). */
  rows: ReturnType<typeof sensRows>;
  sessions: number;
  ctx: PlayerContext;
}

function readFinderMode(): FinderMode {
  return parseFinderMode(window.location.search, process.env.NODE_ENV === 'production');
}

function playerOf(s: Settings): PlayerContext {
  return { gameId: s.gameId, dpi: activeMouse(s).dpi };
}

export default function FinderClient() {
  const [mode] = useState(readFinderMode);
  const settings = useSettings();

  const stage = useRef<HTMLDivElement>(null);
  const shell = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const crosshair = useRef<HTMLDivElement>(null);
  const stepEl = useRef<HTMLElement>(null);
  const countEl = useRef<HTMLElement>(null);
  const cue = useRef<HTMLElement>(null);
  const note = useRef<HTMLElement>(null);
  /** The session being played, and the settings it started under (a resume keeps them). */
  const playRef = useRef<{ progress: FinderProgress; settings: Settings } | null>(null);

  const [view, setView] = useState<View>('start');
  const [sessions, setSessions] = useState<FinderSession[] | null>(null);
  const [step, setStep] = useState<FinderStep>({ kind: 'warmup' });
  const [countdownCue, setCountdownCue] = useState(false);
  const [shown, setShown] = useState<Shown | null>(null);
  const [used, setUsed] = useState(false);
  const [debug, setDebug] = useState(false);

  const showIdle = useCallback((arena: Arena) => {
    arena.setVerticalFov(runVerticalFov(getSettings()));
    arena.setTargets(new FinderBlock(blockConfig(1, 1)).targets());
  }, []);
  const { engineRef, ready, rawMissing, setRawMissing } = usePlayEngine(canvas, mode, showIdle);

  useEffect(() => {
    let alive = true;
    void listFinderSessions().then((list) => {
      if (alive) setSessions(list);
    });
    return () => {
      alive = false;
    };
  }, []);

  const pooled = useMemo(() => (sessions ? pooledSessions(sessions) : []), [sessions]);
  // The list as it stands when a session ends, whatever render its callbacks came from.
  const sessionsRef = useRef<FinderSession[] | null>(null);
  useEffect(() => {
    sessionsRef.current = sessions;
  }, [sessions]);

  /** The arena shows only while a session runs or waits paused; the start and result screens are pages. */
  const showStage = (on: boolean) => {
    if (shell.current) shell.current.style.visibility = on ? 'visible' : 'hidden';
  };

  /** Works out and shows the result, then saves the logs and the session. After play, never in a frame. */
  const finish = useCallback(
    async (progress: FinderProgress, s: Settings, before: FinderSession[]) => {
      const mouse = activeMouse(s);
      const meta = { id: crypto.randomUUID(), at: new Date().toISOString(), mouseId: mouse.id, dpi: mouse.dpi, gameId: s.gameId };
      const rec = sessionRecord(progress, meta);
      const pool = pooledSessions([...currentSessions(before), rec]);
      let est: FinderEstimate | null = null;
      try {
        est = estimate(pool, { seed: rec.seed });
      } catch {
        est = null;
      }
      rec.result = est;
      setShown({ est, rows: sensRows([rec]), sessions: pool.length, ctx: playerOf(s) });
      setSessions([...before, rec]);
      const ids = logIds(meta.id, progress.logs.length);
      const logs = [saveBlockLog(ids.warmup, progress.warmupLog!), ...progress.logs.map((log, i) => saveBlockLog(ids.blocks[i], log!))];
      await Promise.all(logs);
      await saveFinderSession(rec);
    },
    [],
  );

  const onEnd = useCallback(
    (end: FinderEnd, runId: number) => {
      const e = engineRef.current;
      const play = playRef.current;
      if (!e || e.runId !== runId || !play) return;
      e.running = null;
      if (end.kind === 'paused') {
        setStep(end.step);
        setView('paused');
        return;
      }
      showStage(false);
      setShown(null);
      setView('result');
      const before = sessionsRef.current ?? [];
      // Let the result screen paint first: the replays and the bootstrap take a moment.
      requestAnimationFrame(() => setTimeout(() => void finish(play.progress, play.settings, before), 0));
    },
    [engineRef, finish],
  );

  /** Plays the session from where its progress stands, under a lock just taken. */
  const play = useCallback(
    (e: Engine, runId: number, raw: boolean) => {
      const p = playRef.current;
      if (!p) return;
      const els = elementsOrUnlock(e, { stepEl, countEl, cue, note });
      if (!els) return;
      const s = p.settings;
      const dpi = activeMouse(s).dpi;
      setView('playing');
      e.running = startFinder(
        p.progress,
        (cm) => degPerCount(cm, dpi),
        raw,
        sessionDeps(e, { cue: els.cue, note: els.note }),
        { step: els.stepEl, count: els.countEl },
        {
          onStep(next) {
            setStep(next);
            setCountdownCue(next.kind === 'block' || s.start === 'countdown');
          },
        },
        (end) => onEnd(end, runId),
        { freshLock: true, warmupStart: s.start, countdownMs: mode.cd ?? BETWEEN_BLOCKS_MS },
      );
    },
    [mode, onEnd],
  );

  /** Takes the lock (inside the click) and starts `plan` from its warm-up. */
  const begin = useCallback(
    async (plan: SessionPlan) => {
      const s = getSettings();
      showStage(true);
      const locked = await lockForRun(engineRef, stage.current, crosshair.current, s);
      if (!locked) {
        showStage(false);
        return;
      }
      setRawMissing(!locked.raw);
      setUsed(false);
      playRef.current = { progress: newProgress(plan, s.cm360, mode.lengths), settings: s };
      play(locked.e, locked.runId, locked.raw);
    },
    [engineRef, mode, play, setRawMissing],
  );

  const seedFor = useCallback((count: number) => (mode.e2e ? (mode.seed + count) >>> 0 : randomSeed()), [mode]);

  const onStart = useCallback(() => {
    if (!sessions) return;
    void begin(planFor(getSettings().cm360, pooled, seedFor(sessions.length)));
  }, [begin, pooled, seedFor, sessions]);

  const onNext = useCallback(() => {
    const est = shown?.est;
    const count = sessions?.length ?? 0;
    void begin(est ? nextPlan(est.next, seedFor(count)) : planFor(getSettings().cm360, pooled, seedFor(count)));
  }, [begin, pooled, seedFor, sessions, shown]);

  const onResume = useCallback(async () => {
    const p = playRef.current;
    if (!p) return;
    const locked = await lockForRun(engineRef, stage.current, crosshair.current, p.settings);
    if (!locked) return;
    if (!locked.raw) setRawMissing(true);
    play(locked.e, locked.runId, locked.raw);
  }, [engineRef, play, setRawMissing]);

  const onQuit = useCallback(() => {
    const e = engineRef.current;
    e?.running?.abort();
    if (e) e.running = null;
    playRef.current = null;
    showStage(false);
    setView('start');
  }, [engineRef]);

  const onReset = useCallback(async () => {
    await clearFinder();
    setSessions([]);
    setShown(null);
    setView('start');
  }, []);

  const onUse = useCallback(() => {
    const cm = shown?.est && shown.est.state === 'found' ? resultView(shown.est, shown.rows, shown.ctx, shown.sessions).useCm360 : null;
    if (cm === null) return;
    updateSettings((cur) => setCm360(cur, cm));
    setUsed(true);
  }, [shown]);

  // F fullscreen and ` the debug overlay while the arena shows. Esc is the browser's: it releases the
  // lock, which pauses.
  useEffect(() => {
    const onKey = (ev: KeyboardEvent) => {
      if (view !== 'playing' && view !== 'paused') return;
      if (ev.code === 'Backquote') setDebug((d) => !d);
      else if (ev.code === 'KeyF') {
        if (document.fullscreenElement) void document.exitFullscreen();
        else void document.documentElement.requestFullscreen().catch(() => undefined);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [view]);

  const stats = useCallback(() => engineRef.current?.running?.stats() ?? null, [engineRef]);

  const start = settings && sessions ? startView(settings.cm360, playerOf(settings), currentSessions(sessions).length, pooled.length > 0 ? pooled[pooled.length - 1].result : null) : null;
  const result = shown?.est ? resultView(shown.est, shown.rows, shown.ctx, shown.sessions) : null;
  const arena = view === 'playing' || view === 'paused';
  const place = step.kind === 'warmup' ? 'warm-up' : `block ${blockLabel(step.index)}`;

  return (
    <>
      {view === 'start' && <FinderStart view={start} ready={ready} onStart={onStart} onReset={() => void onReset()} />}
      {view === 'result' && (
        <FinderResult view={result} computing={shown === null} used={used} onUse={onUse} onNext={onNext} onReset={() => void onReset()} />
      )}
      <div ref={shell} style={{ visibility: arena ? 'visible' : 'hidden' }} data-testid="finder-stage">
        <Stage
          stage={stage}
          canvas={canvas}
          crosshair={crosshair}
          view={view === 'playing' ? 'playing' : 'overlay'}
          rawMissing={rawMissing && arena}
          debug={debug && arena}
          stats={stats}
          rKey={null}
          escKey={view === 'playing' ? 'pause' : null}
          hud={<FinderHud warmup={step.kind === 'warmup'} step={stepEl} count={countEl} hidden={!arena} />}
          cue={
            <div className="fd-cue">
              <StartCue cue={cue} note={note} countdown={countdownCue} visible={view === 'playing'} />
            </div>
          }
        >
          {view === 'paused' && <FinderPaused place={place} ready={ready} onResume={() => void onResume()} onQuit={onQuit} />}
        </Stage>
      </div>
    </>
  );
}
