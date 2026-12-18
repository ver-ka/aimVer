'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { COUNTDOWN_MS, startPlaylist, type PlaylistEnd } from '../../../../game/playlist';
import { START_COUNTDOWN_MS } from '../../../../game/session';
import {
  bestAfterSave,
  formatRating,
  formatScore,
  playlistRecord,
  ratePlaylist,
  runVerticalFov,
  scoresPoints,
} from '../../../../game/setup';
import { presetHash, stepConfig, stepTotal, type Preset } from '../../../../preset';
import { presetLabel } from '../../../custom/logic';
import type { Arena } from '../../../../render/arena';
import { degPerCount } from '../../../../sens';
import { Run, type ClustersParams, type DrillId, type RunLog } from '../../../../sim';
import { analyzeRun, type RunAnalysis } from '../../../../stats';
import { activeMouse, bestPlaylistTotal, findPreset, savePlaylist, type Settings } from '../../../../store';
import { CountdownHud, Hud, StartCue } from '../../../components/Hud';
import { debugStats, type DebugReadout } from '../../debug';
import { elementsOrUnlock, lockForRun, randomSeed, readMode, sessionDeps, usePlayEngine, usePlayKeys, type Engine, type Mode, type View } from '../../engine';
import { afterNextPaint, eachTask } from '../../paint';
import { PlaylistResult, type StepRow } from '../../result/PlaylistResult';
import { RunResultPanel } from '../../result/RunDetail';
import { clockLabel } from '../../result/stats';
import { PauseSettings } from '../../PauseSettings';
import { Stage, StartOverlay } from '../../ui';
import { getSettings } from '../../../components/useSettings';
import { emitLocal } from '../../../../sync/hooks';

interface ResultView {
  rows: StepRow[];
  total: number;
  best: number | null;
  /** The best total before this playlist, once read; null without one. */
  previous: number | null;
  newBest: boolean;
  /** Planned length of the whole playlist. */
  plannedMs: number;
}

/** A step analysed from its log, once the result has painted; null if the analysis fails (the step then shows its numbers alone). */
function analysisOf(log: RunLog): RunAnalysis | null {
  try {
    return analyzeRun(log);
  } catch {
    return null;
  }
}

/** Score with its unit: points, bits/s, percent or kills. */
function scoreWithUnit(drill: DrillId, score: number): string {
  const s = formatScore(drill, score);
  return scoresPoints(drill) ? `${s} points` : s;
}

/** The preset with every step's duration replaced (browser tests only, `ms`). */
function withStepMs(p: Preset, ms: number): Preset {
  return { ...p, steps: p.steps.map((s) => ({ ...s, durationMs: ms })) };
}

export default function CustomPlayClient({ id }: { id: string }) {
  const [mode] = useState(readMode);
  const [preset] = useState(() => {
    const p = findPreset(id);
    return p && mode.ms !== null ? withStepMs(p, mode.ms) : p;
  });
  if (!preset) return <main style={{ padding: 20, color: 'var(--dim)' }}>not found</main>;
  return <PresetPlayer preset={preset} mode={mode} />;
}

function PresetPlayer({ preset, mode }: { preset: Preset; mode: Mode }) {
  const [initialSettings] = useState(getSettings);
  const hash = useMemo(() => presetHash(preset), [preset]);

  const stage = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const crosshair = useRef<HTMLDivElement>(null);
  const time = useRef<HTMLElement>(null);
  const primary = useRef<HTMLElement>(null);
  const secondary = useRef<HTMLElement>(null);
  const step = useRef<HTMLElement>(null);
  const countdownDrill = useRef<HTMLElement>(null);
  const countdownSeconds = useRef<HTMLElement>(null);
  const cue = useRef<HTMLElement>(null);
  const note = useRef<HTMLElement>(null);
  /** The lock's raw flag and the settings of the playlist that took it, for a restart in place. */
  const lockedRef = useRef<{ raw: boolean; settings: Settings } | null>(null);

  const [view, setView] = useState<View>('overlay');
  /** The settings over the overlay (PauseSettings): open after a run is cut short, or from the overlay's link. */
  const [pauseOpen, setPauseOpen] = useState(false);
  const [best, setBest] = useState<number | null>(null);
  const [result, setResult] = useState<ResultView | null>(null);
  // The step the HUD's labels are for (the next one during a pause between steps), and whether that pause shows.
  // Changed per step, never per frame; the numbers themselves are written straight to the DOM.
  const [hudIndex, setHudIndex] = useState(0);
  const [counting, setCounting] = useState(false);
  const [countdown, setCountdown] = useState(initialSettings.start === 'countdown');

  // Idle view: the first step's opening layout, straight ahead.
  const showIdle = useCallback(
    (arena: Arena) => {
      arena.setVerticalFov(runVerticalFov(initialSettings));
      arena.setTargets(new Run(stepConfig(preset, 0, mode.seed, 1)).targets());
    },
    [preset, mode.seed, initialSettings],
  );
  const { engineRef, lastAbortAtRef, ready, rawMissing, setRawMissing } = usePlayEngine(canvas, mode, showIdle);

  useEffect(() => {
    let alive = true;
    void bestPlaylistTotal(hash).then((b) => {
      if (alive) setBest(b);
    });
    return () => {
      alive = false;
    };
  }, [hash]);

  const onEnd = useCallback(
    async (end: PlaylistEnd, settings: Settings, seed: number, runId: number) => {
      const e = engineRef.current;
      if (!e || e.runId !== runId) return;
      e.running = null;
      setCounting(false);
      setHudIndex(0);
      if (end.kind === 'aborted' || end.kind === 'paused') {
        lastAbortAtRef.current = performance.now();
        setView('overlay');
        setPauseOpen(true);
        return;
      }
      const steps = end.steps.map((s) => ({ drill: s.result.drill, score: s.result.score, plannedMs: s.cfg.durationMs, total: stepTotal(s.result.drill, s.cfg.params) }));
      const { ratings, total } = ratePlaylist(steps);
      const rows: StepRow[] = end.steps.map((s, i) => ({
        drill: s.result.drill,
        score: s.result.score,
        scoreText: scoreWithUnit(s.result.drill, s.result.score),
        accuracy: s.result.accuracy,
        rating: ratings[i],
        analysis: null,
      }));
      const plannedMs = steps.reduce((sum, s) => sum + s.plannedMs, 0);
      setResult({ rows, total, best: null, previous: null, newBest: false, plannedMs });
      setView('result');
      // Each step's log is replayed once the result has painted, one step per task, never in the run's last frame.
      // A step that lands after another run started, or the page was left, is dropped; a row that landed is kept by every later update.
      afterNextPaint(() =>
        eachTask(
          end.steps,
          (s, i) => {
            const analysis = analysisOf(s.log);
            setResult((cur) => (cur ? { ...cur, rows: cur.rows.map((r, j) => (j === i ? { ...r, analysis } : r)) } : cur));
          },
          () => engineRef.current?.runId === runId,
        ),
      );
      const previous = await bestPlaylistTotal(hash);
      const ids = { playlist: crypto.randomUUID(), runs: end.steps.map(() => crypto.randomUUID()) };
      const record = playlistRecord(end.steps, preset, seed, settings, end.raw, ids, new Date().toISOString());
      const saved = await savePlaylist(record.result, record.runs);
      // Synced in the background (unranked: a playlist never takes a ticket); nothing waits on it.
      if (saved) emitLocal({ kind: 'playlist', id: record.result.id, runIds: record.runs.map((r) => r.summary.id) });
      if (engineRef.current?.runId !== runId) return;
      const { best: shown, newBest } = bestAfterSave(previous, total, saved);
      setBest(shown);
      // Functional: the rows now in the view carry the analyses that have landed since the result showed.
      setResult((cur) => ({ rows: cur ? cur.rows : rows, total, best: shown, previous, newBest, plannedMs }));
    },
    [engineRef, lastAbortAtRef, hash, preset],
  );

  /** The playlist under the held lock, its first step waiting for its start; `freshLock` false for a restart in place. */
  const begin = useCallback(
    (e: Engine, runId: number, raw: boolean, settings: Settings, freshLock: boolean) => {
      const els = elementsOrUnlock(e, { time, primary, secondary, step, countdownDrill, countdownSeconds, cue, note });
      if (!els) return;
      const { step: stepEl, countdownDrill: drillEl, countdownSeconds: secondsEl } = els;
      const hud = { time: els.time, primary: els.primary, secondary: els.secondary, cue: els.cue, note: els.note };
      const seed = mode.e2e ? mode.seed : randomSeed();
      setView('playing');
      setCounting(false);
      setHudIndex(0);
      setCountdown(settings.start === 'countdown');
      e.running = startPlaylist(
        preset,
        seed,
        degPerCount(settings.cm360, activeMouse(settings).dpi),
        raw,
        sessionDeps(e, hud),
        {
          onStepStart(index, total) {
            stepEl.textContent = `${index + 1} / ${total}`;
            setHudIndex(index);
            setCounting(false);
          },
          onCountdown(index, total, drill, secondsLeft) {
            drillEl.textContent = drill;
            secondsEl.textContent = String(secondsLeft);
            setHudIndex(index);
            setCounting(true);
          },
        },
        (end) => void onEnd(end, settings, seed, runId),
        {
          countdownMs: mode.cd ?? COUNTDOWN_MS,
          start: settings.start,
          startCountdownMs: mode.cd ?? START_COUNTDOWN_MS,
          freshLock,
          pitch: settings.sound.pitchClimb ? 'streak' : null,
        },
      );
    },
    [preset, mode, onEnd],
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

  // R or Tab while playing: the playlist from its first step, waiting again, under the same lock.
  const restart = useCallback(() => {
    const e = engineRef.current;
    const locked = lockedRef.current;
    if (!e || !e.running || e.starting || !locked) return;
    e.running.abort(true);
    e.running = null;
    begin(e, ++e.runId, locked.raw, locked.settings, false);
  }, [engineRef, begin]);

  const startNow = useCallback(() => void start(), [start]);
  // A run under way closes the settings.
  useEffect(() => {
    if (view === 'playing') setPauseOpen(false);
  }, [view]);
  const closePause = useCallback(() => setPauseOpen(false), []);
  const pause = useMemo(() => ({ open: pauseOpen, close: closePause }), [pauseOpen, closePause]);
  const debug = usePlayKeys(view, engineRef, lastAbortAtRef, startNow, restart, pause);
  const readDebug = useCallback((out: DebugReadout) => debugStats(engineRef.current, out), [engineRef]);

  const hudStep = preset.steps[hudIndex];
  return (
    <Stage
      stage={stage}
      canvas={canvas}
      crosshair={crosshair}
      view={view}
      rawMissing={rawMissing}
      debug={debug}
      readDebug={readDebug}
      escKey={view === 'playing' ? 'settings' : pauseOpen ? 'close settings' : undefined}
      hud={
        <>
          <Hud
            drill={hudStep.drill}
            durationMs={hudStep.durationMs}
            kills={hudStep.drill === 'clusters' ? (hudStep.params as ClustersParams).total : undefined}
            time={time}
            primary={primary}
            secondary={secondary}
            step={step}
            hidden={counting || view === 'result'}
          />
          <CountdownHud drill={countdownDrill} seconds={countdownSeconds} visible={counting && view === 'playing'} />
        </>
      }
      cue={<StartCue cue={cue} note={note} countdown={countdown} visible={!counting && view === 'playing'} />}
    >
      {view === 'overlay' && (
        <StartOverlay
          heading={presetLabel(preset.name)}
          player
          start={initialSettings.start}
          ready={ready}
          onStart={startNow}
          best={best === null ? null : formatRating(best)}
          onSettings={() => setPauseOpen(true)}
          besideSettings={pauseOpen}
        />
      )}
      {view === 'overlay' && pauseOpen && <PauseSettings onClose={closePause} />}
      {view === 'result' && result && (
        <RunResultPanel heading={presetLabel(preset.name)} player note={clockLabel(result.plannedMs)} onRestart={startNow}>
          <PlaylistResult rows={result.rows} total={result.total} best={result.best} previous={result.previous} newBest={result.newBest} />
        </RunResultPanel>
      )}
    </Stage>
  );
}
