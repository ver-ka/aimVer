'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { START_COUNTDOWN_MS, startSession, type SessionEnd } from '../../../game/session';
import { bestAfterSave, formatScore, runLengthMs, runVerticalFov, summaryOf } from '../../../game/setup';
import type { Arena } from '../../../render/arena';
import { degPerCount } from '../../../sens';
import { DEFAULT_PARAMS, resolveParams, Run, type DrillId, type RunConfig } from '../../../sim';
import { analyzeRun, type RunAnalysis } from '../../../stats';
import { activeMouse, bestKey, bestScore, bestsOf, listRuns, saveRun, type Settings } from '../../../store';
import { Hud, StartCue } from '../../components/Hud';
import { elementsOrUnlock, lockForRun, randomSeed, readMode, sessionDeps, usePlayEngine, usePlayKeys, type Engine, type View } from '../engine';
import { ResultNumbers, RunDetail, RunResultPanel } from '../result/RunDetail';
import { runShareUrl, shareShown } from '../result/share';
import { runLabel } from '../result/stats';
import { Stage, StartOverlay } from '../ui';
import { getSettings } from '../../components/useSettings';
import type { Ticket } from '../../../account/backend';
import { isBoard, type Board } from '../../../account/boards';
import { emitLocal, onLocal, onRunStatus, setRunStatus, type RunStatus } from '../../../sync/hooks';
import { ticketFor, topUpTickets } from '../../../sync/play';

interface ResultView {
  drill: DrillId;
  durationMs: number;
  score: number;
  accuracy: number;
  best: number | null;
  /** The best before this run, once read; null without one. */
  previous: number | null;
  newBest: boolean;
  /** Null if the analysis failed: the view then shows the numbers alone. `pending` until it has run, after the view's first paint. */
  analysis: RunAnalysis | null | 'pending';
  /** A ranked run's board status; absent for a run played without a ticket. */
  board?: RunStatus;
  /** A ranked run once saved: whose it is (the ticket's player) and its id, for its run page's link. */
  run?: { userId: string; runId: string };
}

/** The run's board, when its length is one (a test-mode length override never is). */
function boardOf(drill: DrillId, durationMs: number, override: number | null): Board | null {
  const b = { drill, durationMs };
  return override === null && isBoard(b) ? b : null;
}

/** The run analysed from its log, after the run; never during it. */
function analysisOf(end: Extract<SessionEnd, { kind: 'finished' }>): RunAnalysis | null {
  try {
    return analyzeRun(end.log);
  } catch {
    return null;
  }
}

/** Calls `fn` once the next frame has painted. */
function afterNextPaint(fn: () => void): void {
  requestAnimationFrame(() => setTimeout(fn, 0));
}

export default function PlayClient({ drill }: { drill: DrillId }) {
  const [mode] = useState(readMode);
  const [initialSettings] = useState(getSettings);
  const durationMs = runLengthMs(drill, initialSettings.durationMs, mode.ms);

  const stage = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const crosshair = useRef<HTMLDivElement>(null);
  const time = useRef<HTMLElement>(null);
  const primary = useRef<HTMLElement>(null);
  const secondary = useRef<HTMLElement>(null);
  const cue = useRef<HTMLElement>(null);
  /** The lock's raw flag and the settings of the run that took it, for a restart in place. */
  const lockedRef = useRef<{ raw: boolean; settings: Settings } | null>(null);

  const [view, setView] = useState<View>('overlay');
  const [best, setBest] = useState<number | null>(null);
  const [result, setResult] = useState<ResultView | null>(null);
  const [countdown, setCountdown] = useState(initialSettings.start === 'countdown');
  /** The shown run's board status subscription. */
  const boardSub = useRef<(() => void) | null>(null);

  // Idle view: the drill's opening layout, straight ahead.
  const showIdle = useCallback(
    (arena: Arena) => {
      const preview = new Run({ drill, seed: mode.seed, durationMs: 1, degPerCount: 1 });
      arena.setVerticalFov(runVerticalFov(initialSettings));
      arena.setTargets(preview.targets());
    },
    [drill, mode.seed, initialSettings],
  );
  const { engineRef, lastAbortAtRef, ready, rawMissing, setRawMissing } = usePlayEngine(canvas, mode, showIdle);

  // The ticket pool for this page's board fills in the background; nothing waits on it.
  useEffect(() => {
    const board = boardOf(drill, durationMs, mode.ms);
    if (board) topUpTickets(board);
  }, [drill, durationMs, mode.ms]);

  useEffect(() => () => boardSub.current?.(), []);

  // The device's bests, read once here (and again when a pull wrote runs), then kept up to date from
  // each saved run: a run's end never reads every stored run again.
  const bestsRef = useRef<Map<string, number> | null>(null);
  useEffect(() => {
    let alive = true;
    const read = () =>
      void listRuns().then((runs) => {
        if (!alive) return;
        const bests = bestsOf(runs);
        bestsRef.current = bests;
        setBest(bests.get(bestKey(drill, durationMs)) ?? null);
      });
    read();
    const off = onLocal((c) => {
      if (c.kind === 'pulled') read();
    });
    return () => {
      alive = false;
      off();
    };
  }, [drill, durationMs]);

  const onEnd = useCallback(
    async (end: SessionEnd, settings: Settings, seed: number, runId: number, ticket: Ticket | null) => {
      const e = engineRef.current;
      if (!e || e.runId !== runId) return;
      e.running = null;
      // The pool refills once the run is over, never during it.
      const board = boardOf(drill, runLengthMs(drill, settings.durationMs, mode.ms), mode.ms);
      if (board) topUpTickets(board);
      if (end.kind === 'aborted') {
        lastAbortAtRef.current = performance.now();
        setView('overlay');
        return;
      }
      const r = end.result;
      const queued: RunStatus | undefined = ticket ? { state: 'queued' } : undefined;
      const base = { drill: r.drill, durationMs: r.durationMs, score: r.score, accuracy: r.accuracy };
      setResult({ ...base, analysis: 'pending', best: null, previous: null, newBest: false, board: queued });
      setView('result');
      // The analysis replays the whole log: it runs once the result has painted, not in the run's last frame.
      afterNextPaint(() => {
        if (engineRef.current?.runId !== runId) return;
        const analysis = analysisOf(end);
        setResult((cur) => (cur ? { ...cur, analysis } : cur));
      });
      const key = bestKey(r.drill, r.durationMs);
      const known = bestsRef.current;
      const previous = known ? (known.get(key) ?? null) : await bestScore(r.drill, r.durationMs);
      const summary = summaryOf(r, seed, settings, end.raw, crypto.randomUUID(), new Date().toISOString(), end.log.cfg.params);
      const saved = await saveRun(summary, end.log);
      if (saved && bestsRef.current && (previous === null || r.score > previous)) bestsRef.current.set(key, r.score);
      // The sync engine queues the upload and sends it in the background; nothing here waits on it.
      if (saved) emitLocal({ kind: 'run', summary, ticket });
      if (engineRef.current?.runId !== runId) return;
      const { best: shown, newBest } = bestAfterSave(previous, r.score, saved);
      setBest(shown);
      const run = saved && ticket ? { userId: ticket.uid, runId: summary.id } : undefined;
      setResult((cur) => ({ ...base, analysis: cur ? cur.analysis : 'pending', best: shown, previous, newBest, board: queued, run }));
      if (saved && ticket) {
        setRunStatus(summary.id, { state: 'queued' });
        boardSub.current?.();
        boardSub.current = onRunStatus(summary.id, (s) => {
          if (engineRef.current?.runId === runId) setResult((cur) => (cur ? { ...cur, board: s } : cur));
        });
      }
    },
    [engineRef, lastAbortAtRef, drill, mode.ms],
  );

  /** A run under the held lock, waiting for its start; `freshLock` false for a restart in place. */
  const begin = useCallback(
    (e: Engine, runId: number, raw: boolean, settings: Settings, freshLock: boolean) => {
      const hud = elementsOrUnlock(e, { time, primary, secondary, cue });
      if (!hud) return;
      const length = runLengthMs(drill, settings.durationMs, mode.ms);
      const board = boardOf(drill, length, mode.ms);
      // Taken from the pool at once: a run never waits for a ticket, and plays unranked without one.
      const ticket = ticketFor(board, mode.e2e);
      const cfg: RunConfig = {
        drill,
        seed: ticket ? ticket.seed : mode.e2e ? mode.seed : randomSeed(),
        durationMs: length,
        degPerCount: degPerCount(settings.cm360, activeMouse(settings).dpi),
        // Written out so the stored log replays the same after the defaults are retuned.
        params: resolveParams(drill),
      };
      boardSub.current?.();
      boardSub.current = null;
      setView('playing');
      setCountdown(settings.start === 'countdown');
      e.running = startSession(cfg, raw, sessionDeps(e, hud), (end) => void onEnd(end, settings, cfg.seed, runId, ticket), {
        start: settings.start,
        countdownMs: mode.cd ?? START_COUNTDOWN_MS,
        freshLock,
        // A ranked run's times on whole microseconds, so its log goes up and replays exactly.
        microClock: ticket !== null,
      });
    },
    [drill, mode, onEnd],
  );

  const start = useCallback(async () => {
    const settings = getSettings();
    const locked = await lockForRun(engineRef, stage.current, crosshair.current, settings);
    if (!locked) return;
    const { e, runId, raw } = locked;
    setRawMissing(!raw);
    lockedRef.current = { raw, settings };
    begin(e, runId, raw, settings, true);
  }, [engineRef, setRawMissing, begin]);

  // R or Tab while playing: a fresh run, waiting again, under the same lock.
  const restart = useCallback(() => {
    const e = engineRef.current;
    const locked = lockedRef.current;
    if (!e || !e.running || e.starting || !locked) return;
    e.running.abort(true);
    e.running = null;
    // The aborted run spent its ticket: the pool is asked for one more now (a fetch only; the
    // countdown or first shot of the next run does not wait for it).
    const board = boardOf(drill, runLengthMs(drill, locked.settings.durationMs, mode.ms), mode.ms);
    if (board) topUpTickets(board);
    begin(e, ++e.runId, locked.raw, locked.settings, false);
  }, [engineRef, begin, drill, mode.ms]);

  const startNow = useCallback(() => void start(), [start]);
  const debug = usePlayKeys(view, engineRef, lastAbortAtRef, startNow, restart);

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
      hud={
        <Hud
          drill={drill}
          durationMs={durationMs}
          kills={DEFAULT_PARAMS.clusters.total}
          time={time}
          primary={primary}
          secondary={secondary}
          hidden={view === 'result'}
        />
      }
      cue={<StartCue cue={cue} countdown={countdown} visible={view === 'playing'} />}
    >
      {view === 'overlay' && (
        <StartOverlay heading={drill} ready={ready} onStart={startNow} best={best === null ? null : formatScore(drill, best)} />
      )}
      {view === 'result' && result && (
        <RunResultPanel heading={result.drill} note={runLabel(result.drill, result.durationMs)} onRestart={startNow}>
          <RunDetail
            analysis={result.analysis === 'pending' ? null : result.analysis}
            numbers={
              <ResultNumbers
                drill={result.drill}
                score={result.score}
                accuracy={result.accuracy}
                best={result.best}
                previous={result.previous}
                newBest={result.newBest}
                board={result.board}
                shareUrl={result.run && shareShown(result.board) ? runShareUrl(location.origin, result.run.userId, result.run.runId) : null}
              />
            }
          />
        </RunResultPanel>
      )}
    </Stage>
  );
}
