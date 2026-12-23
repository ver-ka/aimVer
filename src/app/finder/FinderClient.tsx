'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { startFinder, type FinderEnd } from '../../game/finder';
import { runVerticalFov } from '../../game/setup';
import { TurnCheck } from '../../game/turncheck';
import {
  BETWEEN_BLOCKS_MS,
  FinderBlock,
  blockConfig,
  blockLabel,
  checkDue,
  dashboardView,
  holdsCm360,
  newProgress,
  nextPlan,
  planFor,
  playerContext,
  poolKeyOf,
  pooledSessions,
  resultView,
  type SensRow,
  type FinderEstimate,
  type FinderProgress,
  type FinderStep,
  type PlayerContext,
  type PoolMarks,
  type SessionPlan,
  type SetupKey,
} from '../../finder';
import type { Arena } from '../../render/arena';
import { degPerCount } from '../../sens';
import {
  activeMouse,
  clearFinder,
  clearPassedCheck,
  currentSessions,
  DEFAULT_SETTINGS,
  listFinderSessions,
  loadLastRaw,
  loadPassedCheck,
  saveBlockLog,
  saveFinderSession,
  savePassedCheck,
  type FinderSession,
  type Settings,
} from '../../store';
import { startCheck } from '../check/turn';
import { FinderHud, StartCue } from '../components/Hud';
import { getSettings, updateSettings, useSettings } from '../components/useSettings';
import { debugStats, type DebugReadout } from '../play/debug';
import { elementsOrUnlock, lockForRun, randomSeed, sessionDeps, usePlayEngine, type Engine } from '../play/engine';
import { Stage } from '../play/ui';
import { setCm360 } from '../settings/logic';
import { parseFinderMode, type FinderMode } from './mode';
import { FinderDashboard } from './Dashboard';
import { FinderCheckPaused, FinderNoMatch, FinderPaused, FinderResult, TurnHud } from './views';
import { SaveQueue, computeResult } from './finish';
import type { Target } from '../../sim';
import { emitLocal } from '../../sync/hooks';

// The sens finder page: the dashboard (the rolling estimate, its graph, the history, `new session`), the
// turn check when one is due (before the first session and after a dpi, cm/360 or game change), the
// session over the arena (warm-up, ten blind blocks with countdowns, a pause on Esc or a lost lock), and
// the result, with `back` to the dashboard. Sessions and block logs are saved in the finder's own
// database once a session is complete; an unfinished session is never saved.

/** `start` is the dashboard; `check` turns under the lock; `checkpaused` is the check after its lock went; `nomatch` a page. */
type View = 'start' | 'check' | 'checkpaused' | 'nomatch' | 'playing' | 'paused' | 'result';

interface Shown {
  est: FinderEstimate | null;
  /** The finished session's own rows (its five values). */
  rows: SensRow[];
  sessions: number;
  ctx: PlayerContext;
  marks: PoolMarks;
}

function readFinderMode(): FinderMode {
  return parseFinderMode(window.location.search, process.env.NODE_ENV === 'production');
}

/** What a turn check is passed at, from settings. */
function setupOf(s: Settings): SetupKey {
  return { dpi: activeMouse(s).dpi, cm360: s.cm360, gameId: s.gameId };
}

const NO_TARGETS: readonly Target[] = [];
/** Chrome refuses a new pointer lock for about a second after Esc releases one: resume is offered after this. */
const RELOCK_MS = 1100;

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
  const turned = useRef<HTMLElement>(null);
  /** The session waiting on the turn check, the settings the check runs at, and the check's lock. */
  const pendingRef = useRef<{ plan: SessionPlan; settings: Settings; runId: number; raw: boolean; check: TurnCheck | null } | null>(null);

  const [view, setView] = useState<View>('start');
  const [sessions, setSessions] = useState<FinderSession[] | null>(null);
  const [step, setStep] = useState<FinderStep>({ kind: 'warmup' });
  const [countdownCue, setCountdownCue] = useState(false);
  const [shown, setShown] = useState<Shown | null>(null);
  const [used, setUsed] = useState(false);
  const [debug, setDebug] = useState(false);
  /** The last real raw result of a lock on any page (null before one): the dashboard's mark. */
  const [lastRaw, setLastRaw] = useState<boolean | null>(loadLastRaw);
  /** The pause overlay takes a click (a new lock) only once the browser will grant it. */
  const [canResume, setCanResume] = useState(false);
  /** The check just answered `it does not` ran without raw input: the fix screen adds the mouse acceleration line. */
  const [fixRawOff, setFixRawOff] = useState(false);
  const saverRef = useRef<SaveQueue | null>(null);
  const saver = (): SaveQueue => {
    // A reset clears the passed turn check with the sessions. The sync engine hears of each session
    // saved and of a reset (the sessions it cleared), in the background.
    const clear = async (): Promise<boolean> => {
      const ids = (await listFinderSessions()).map((s) => s.id);
      clearPassedCheck();
      const cleared = await clearFinder();
      if (cleared) emitLocal({ kind: 'finder-reset', ids });
      return cleared;
    };
    const session = async (s: FinderSession): Promise<boolean> => {
      const saved = await saveFinderSession(s);
      if (saved) emitLocal({ kind: 'finder', id: s.id });
      return saved;
    };
    saverRef.current ??= new SaveQueue({ session, log: saveBlockLog, clear });
    return saverRef.current;
  };

  const showIdle = useCallback((arena: Arena) => {
    arena.setVerticalFov(runVerticalFov(getSettings()));
    arena.setTargets(new FinderBlock(blockConfig(1, 1)).targets());
  }, []);
  const { engineRef, ready, rawMissing, setRawMissing, lockNote } = usePlayEngine(canvas, mode, showIdle);

  useEffect(() => {
    let alive = true;
    void listFinderSessions().then((list) => {
      if (alive) setSessions(list);
    });
    return () => {
      alive = false;
    };
  }, []);

  // Sessions pool only at the current mouse's dpi and game.
  const dpi = settings ? activeMouse(settings).dpi : null;
  const gameId = settings?.gameId ?? null;
  const pooled = useMemo(() => (sessions && dpi !== null ? pooledSessions(sessions, poolKeyOf({ dpi, gameId })) : []), [sessions, dpi, gameId]);
  // The list as it stands when a session ends, whatever render its callbacks came from.
  const sessionsRef = useRef<FinderSession[] | null>(null);
  useEffect(() => {
    sessionsRef.current = sessions;
  }, [sessions]);

  /** The arena shows only while a session runs or waits paused; the dashboard and the result are pages. */
  const showStage = (on: boolean) => {
    if (shell.current) shell.current.style.visibility = on ? 'visible' : 'hidden';
  };

  /**
   * Works out and shows the result (after play, never in a frame), then saves the session, record first
   * and logs after. The session counts on this page only once its record is stored.
   */
  const finish = useCallback(async (progress: FinderProgress, s: Settings, before: FinderSession[]) => {
    const mouse = activeMouse(s);
    const meta = { id: crypto.randomUUID(), at: new Date().toISOString(), mouseId: mouse.id, dpi: mouse.dpi, gameId: s.gameId };
    const r = computeResult(progress, meta, currentSessions(before));
    if (!r) {
      setShown({ est: null, rows: [], sessions: 0, ctx: playerContext(s), marks: { rawOff: false } });
      return;
    }
    setShown({ est: r.est, rows: r.rows, sessions: r.pooled, ctx: playerContext(s), marks: r.marks });
    if (await saver().save(r.rec, progress)) setSessions((cur) => [...(cur ?? before), r.rec]);
  }, []);

  const onEnd = useCallback(
    (end: FinderEnd, runId: number) => {
      const e = engineRef.current;
      const play = playRef.current;
      if (!e || e.runId !== runId || !play) return;
      e.running = null;
      if (end.kind === 'paused') {
        // The arena behind the pause: no crosshair and no targets (the step starts over on a new seed).
        if (crosshair.current) crosshair.current.style.visibility = 'hidden';
        e.arena.setTargets(NO_TARGETS);
        e.arena.render({ yaw: 0, pitch: 0 });
        setStep(end.step);
        setCanResume(false);
        setView('paused');
        setTimeout(() => {
          if (engineRef.current === e) setCanResume(true);
        }, RELOCK_MS);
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

  /**
   * Plays the session from where its progress stands, under a lock just taken (`freshLock`), or held
   * on from the turn check.
   */
  const play = useCallback(
    (e: Engine, runId: number, raw: boolean, freshLock = true) => {
      const p = playRef.current;
      if (!p) return;
      const els = elementsOrUnlock(e, { stepEl, countEl, cue, note });
      if (!els) return;
      const s = p.settings;
      const dpi = activeMouse(s).dpi;
      if (crosshair.current) crosshair.current.style.visibility = '';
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
        { freshLock, warmupStart: s.start, countdownMs: mode.cd ?? BETWEEN_BLOCKS_MS },
      );
    },
    [mode, onEnd],
  );

  /** Shows the arena and takes a lock (inside the click) for a new session at `s`; null, the arena hidden again, if refused. */
  const lockNew = useCallback(
    async (s: Settings) => {
      showStage(true);
      const locked = await lockForRun(engineRef, stage.current, crosshair.current, s);
      if (!locked) {
        showStage(false);
        return null;
      }
      setRawMissing(!locked.raw);
      setLastRaw(locked.raw);
      setUsed(false);
      return locked;
    },
    [engineRef, setRawMissing],
  );

  /** Takes the lock (inside the click) and starts `plan` from its warm-up. */
  const begin = useCallback(
    async (plan: SessionPlan) => {
      const s = getSettings();
      const locked = await lockNew(s);
      if (!locked) return;
      playRef.current = { progress: newProgress(plan, s.cm360, mode.lengths), settings: s };
      play(locked.e, locked.runId, locked.raw);
    },
    [lockNew, mode, play],
  );

  /** The check lost its lock: its pause, which offers a new lock once the browser will grant one. */
  const checkLost = useCallback(
    (e: Engine) => {
      e.running = null;
      if (crosshair.current) crosshair.current.style.visibility = 'hidden';
      setCanResume(false);
      setView('checkpaused');
      setTimeout(() => {
        if (engineRef.current === e) setCanResume(true);
      }, RELOCK_MS);
    },
    [engineRef],
  );

  /** Runs the turn check for the pending session under a lock just taken: the marker, no targets, a fresh zero. */
  const runCheck = useCallback(
    (e: Engine, runId: number, raw: boolean) => {
      const p = pendingRef.current;
      if (!p) return;
      const els = elementsOrUnlock(e, { turned });
      if (!els) return;
      const dpi = activeMouse(p.settings).dpi;
      const check = new TurnCheck(degPerCount(p.settings.cm360, dpi), dpi);
      pendingRef.current = { ...p, runId, raw, check };
      e.arena.setTargets(NO_TARGETS);
      e.arena.setMarker(true);
      if (crosshair.current) crosshair.current.style.visibility = '';
      setView('check');
      e.running = startCheck(e, check, els, () => {
        if (engineRef.current === e && e.runId === runId) checkLost(e);
      });
    },
    [checkLost, engineRef],
  );

  /** Takes the lock (inside the click) and opens the turn check in place of `plan`'s warm-up. */
  const beginCheck = useCallback(
    async (plan: SessionPlan) => {
      const s = getSettings();
      const locked = await lockNew(s);
      if (!locked) return;
      pendingRef.current = { plan, settings: s, runId: locked.runId, raw: locked.raw, check: null };
      runCheck(locked.e, locked.runId, locked.raw);
    },
    [lockNew, runCheck],
  );

  /** Starts `plan`: through the turn check when one is due at the current settings, else straight to its warm-up. */
  const startPlan = useCallback(
    (plan: SessionPlan) => {
      const due = mode.turnCheck && checkDue(loadPassedCheck(), setupOf(getSettings()));
      void (due ? beginCheck(plan) : begin(plan));
    },
    [begin, beginCheck, mode],
  );

  /** From the check to the warm-up of the pending session, on the lock `e` holds (`it matches` stores the pass first). */
  const checkToWarmup = useCallback(
    (e: Engine, runId: number, raw: boolean, freshLock: boolean) => {
      const p = pendingRef.current;
      if (!p) return;
      pendingRef.current = null;
      savePassedCheck(setupOf(p.settings));
      e.arena.setMarker(false);
      playRef.current = { progress: newProgress(p.plan, p.settings.cm360, mode.lengths), settings: p.settings };
      play(e, runId, raw, freshLock);
    },
    [mode, play],
  );

  /** `it matches` from the running check (a key): the warm-up follows under the same lock. */
  const onCheckGo = useCallback(() => {
    const e = engineRef.current;
    const p = pendingRef.current;
    if (!e || !p || !e.running || e.runId !== p.runId) return;
    e.running.abort(true);
    e.running = null;
    checkToWarmup(e, p.runId, p.raw, false);
  }, [checkToWarmup, engineRef]);

  /**
   * Whether the check that asked for a lock is still the pending one once the lock is granted: a
   * `no match` or `quit` clicked while the lock was pending left it, so the lock is released, never
   * left held over a page with nothing running.
   */
  const stillPending = useCallback((e: Engine, p: object): boolean => {
    if (pendingRef.current === p) return true;
    e.input.unlock();
    return false;
  }, []);

  /** A new lock for the pending check, from its pause; null if refused or the check was left meanwhile. */
  const relockCheck = useCallback(async () => {
    const p = pendingRef.current;
    if (!p) return null;
    const locked = await lockForRun(engineRef, stage.current, crosshair.current, p.settings);
    if (!locked || !stillPending(locked.e, p)) return null;
    if (!locked.raw) setRawMissing(true);
    setLastRaw(locked.raw);
    return locked;
  }, [engineRef, setRawMissing, stillPending]);

  /** `it matches` from the check's pause (a click or key): takes a new lock, then the warm-up. */
  const onCheckPausedGo = useCallback(async () => {
    const locked = await relockCheck();
    if (locked) checkToWarmup(locked.e, locked.runId, locked.raw, true);
  }, [checkToWarmup, relockCheck]);

  /** Turning again from the check's pause: a new lock and a fresh zero. */
  const onCheckResume = useCallback(async () => {
    const locked = await relockCheck();
    if (locked) runCheck(locked.e, locked.runId, locked.raw);
  }, [relockCheck, runCheck]);

  /** Leaves the check (releasing the lock) for `next`: the no-match page or the start. Nothing is stored. */
  const leaveCheck = useCallback(
    (next: 'nomatch' | 'start') => {
      // Only from the check: a key read just after `match` started the session must not abort it.
      if (!pendingRef.current) return;
      const e = engineRef.current;
      e?.running?.abort();
      if (e) {
        e.running = null;
        e.arena.setMarker(false);
      }
      setFixRawOff(next === 'nomatch' && pendingRef.current !== null && !pendingRef.current.raw);
      pendingRef.current = null;
      showStage(false);
      setView(next);
    },
    [engineRef],
  );

  const seedFor = useCallback((count: number) => (mode.e2e ? (mode.seed + count) >>> 0 : randomSeed()), [mode]);

  const onStart = useCallback(() => {
    if (!sessions) return;
    startPlan(planFor(getSettings().cm360, pooled, seedFor(sessions.length)));
  }, [startPlan, pooled, seedFor, sessions]);

  const onNext = useCallback(() => {
    const est = shown?.est;
    const count = sessions?.length ?? 0;
    startPlan(est ? nextPlan(est.next, seedFor(count)) : planFor(getSettings().cm360, pooled, seedFor(count)));
  }, [startPlan, pooled, seedFor, sessions, shown]);

  const onResume = useCallback(async () => {
    const p = playRef.current;
    if (!p) return;
    const locked = await lockForRun(engineRef, stage.current, crosshair.current, p.settings);
    if (!locked) return;
    if (!locked.raw) setRawMissing(true);
    setLastRaw(locked.raw);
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

  // Waits for any save still running, so a session being written cannot come back after the reset.
  const onReset = useCallback(async () => {
    await saver().reset();
    setSessions(await listFinderSessions());
    setShown(null);
    setView('start');
  }, []);

  /** `use`, on the result and on the dashboard: cm/360 set to the value that view offers. */
  const applyCm360 = useCallback((cm: number | null) => {
    if (cm === null) return;
    updateSettings((cur) => setCm360(cur, cm));
    setUsed(true);
  }, []);

  /** From the result to the dashboard; a `use` there does not carry over to the estimate shown. */
  const onBack = useCallback(() => {
    setUsed(false);
    setView('start');
  }, []);

  // F fullscreen and ` the debug overlay while the arena shows. Esc is the browser's: it releases the
  // lock, which pauses. In the turn check: enter it matches, N it does not, R or space a fresh zero; in
  // its pause enter takes a new lock once one can be had (a key press grants it), N it does not. A
  // chord (ctrl, cmd or alt) is left to the browser.
  useEffect(() => {
    const onKey = (ev: KeyboardEvent) => {
      if (view !== 'playing' && view !== 'paused' && view !== 'check' && view !== 'checkpaused') return;
      const chord = ev.ctrlKey || ev.metaKey || ev.altKey;
      const enter = ev.code === 'Enter' || ev.code === 'NumpadEnter';
      if (view === 'check' && !ev.repeat && !chord) {
        const act = enter
          ? () => onCheckGo()
          : ev.code === 'KeyN'
            ? () => leaveCheck('nomatch')
            : ev.code === 'KeyR' || ev.code === 'Space'
              ? () => pendingRef.current?.check?.reset()
              : null;
        if (act) {
          ev.preventDefault();
          act();
          return;
        }
      }
      if (view === 'checkpaused' && !ev.repeat && !chord) {
        const act =
          enter && canResume
            ? () => void onCheckPausedGo()
            : ev.code === 'KeyN'
              ? () => leaveCheck('nomatch')
              : null;
        if (act) {
          ev.preventDefault();
          act();
          return;
        }
      }
      if (ev.code === 'Backquote') setDebug((d) => !d);
      else if (ev.code === 'KeyF') {
        if (document.fullscreenElement) void document.exitFullscreen();
        else void document.documentElement.requestFullscreen().catch(() => undefined);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [view, canResume, onCheckGo, onCheckPausedGo, leaveCheck]);

  const readDebug = useCallback((out: DebugReadout) => debugStats(engineRef.current, out), [engineRef]);

  // The year in the history's dates is read off the clock when the list or settings change.
  const dash = useMemo(
    () => (settings && sessions ? dashboardView(settings, sessions, lastRaw, new Date()) : null),
    [settings, sessions, lastRaw],
  );
  const result = shown?.est ? resultView(shown.est, shown.rows, shown.ctx, shown.sessions, shown.marks) : null;
  // `in use` once used here, or whenever the settings already hold the value (a flat `keep` from the start), as on the dashboard.
  const resultUsed = used || (settings !== null && result !== null && holdsCm360(settings.cm360, result.useCm360));
  const checking = view === 'check' || view === 'checkpaused';
  const arena = view === 'playing' || view === 'paused' || checking;
  const live = view === 'playing' || view === 'check';
  // The site footer's palette button would draw over the arena (the footer shows by route, and this route has both): the root's mark hides it.
  useEffect(() => {
    if (!arena) return;
    const root = document.documentElement;
    root.dataset.finderArena = '';
    return () => {
      delete root.dataset.finderArena;
    };
  }, [arena]);
  // the pause's own words (the HUD's in-run note reads the same: `block 3 / 10`)
  const place = step.kind === 'warmup' ? 'warm-up' : `block ${blockLabel(step.index)}`;

  return (
    <>
      {view === 'start' && (
        <FinderDashboard
          view={dash}
          ready={ready}
          onStart={onStart}
          onUse={() => applyCm360(dash?.estimate?.useCm360 ?? null)}
          onReset={() => void onReset()}
        />
      )}
      {view === 'result' && (
        <FinderResult
          view={result}
          computing={shown === null}
          used={resultUsed}
          onUse={() => applyCm360(result?.useCm360 ?? null)}
          onNext={onNext}
          onBack={onBack}
          onReset={() => void onReset()}
        />
      )}
      {view === 'nomatch' && <FinderNoMatch rawOff={fixRawOff} onBack={() => setView('start')} />}
      <div ref={shell} style={{ visibility: arena ? 'visible' : 'hidden' }} data-testid="finder-stage">
        <Stage
          stage={stage}
          canvas={canvas}
          crosshair={crosshair}
          view={live ? 'playing' : 'overlay'}
          rawMissing={rawMissing && arena}
          lockNote={lockNote}
          debug={debug && arena}
          readDebug={readDebug}
          rKey={view === 'check' ? 'reset' : null}
          escKey={live ? 'pause' : null}
          hud={
            <>
              <FinderHud warmup={step.kind === 'warmup'} step={stepEl} count={countEl} hidden={!arena || checking} />
              <TurnHud turned={turned} hidden={!checking} actions={view === 'check'} cm360={settings?.cm360 ?? DEFAULT_SETTINGS.cm360} />
            </>
          }
          cue={
            <div className="fd-cue">
              <StartCue cue={cue} note={note} countdown={countdownCue} visible={view === 'playing'} />
            </div>
          }
        >
          {view === 'paused' && <FinderPaused place={place} ready={ready && canResume} onResume={() => void onResume()} onQuit={onQuit} />}
          {view === 'checkpaused' && (
            <FinderCheckPaused
              ready={ready && canResume}
              onResume={() => void onCheckResume()}
              onMatch={() => void onCheckPausedGo()}
              onNoMatch={() => leaveCheck('nomatch')}
              onQuit={() => leaveCheck('start')}
            />
          )}
        </Stage>
      </div>
    </>
  );
}
