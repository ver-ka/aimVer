'use client';

import { useRouter } from 'next/navigation';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { COUNTDOWN_MS, startPlaylist, type PlaylistEnd, type StepDone } from '../../../../game/playlist';
import { START_COUNTDOWN_MS } from '../../../../game/session';
import { bestAfterSave, formatRating, playlistRecord, ratePlaylist, runVerticalFov } from '../../../../game/setup';
import { presetHash, routineOf, stepConfig, stepTotal, type Preset } from '../../../../preset';
import { canAdd, presetLabel, upsertPreset } from '../../../custom/logic';
import { newId, nowIso, updatePresets, usePresets } from '../../../custom/components/usePresets';
import { lastResult, levelSuggestion, pickAt, routineResults, stepLine, type LevelHint } from '../../../routines/logic';
import type { Arena } from '../../../../render/arena';
import { degPerCount } from '../../../../sens';
import { Run, type ClustersParams, type RunLog } from '../../../../sim';
import { analyzeRun, type RunAnalysis } from '../../../../stats';
import {
  activeMouse,
  bestPlaylistTotal,
  findPreset,
  listPlaylists,
  savePlaylist,
  saveRoutineLevel,
  type PlaylistResult as PlaylistRecord,
  type Settings,
} from '../../../../store';
import { Button } from '../../../components/Button';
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
import { routineCopy } from '../../../routines/copy';
import { andRaw, lastStep, levelHintText, nextNote, pausedHeading, stepRows } from './paused';

interface ResultView {
  rows: StepRow[];
  total: number;
  best: number | null;
  /** The best total before this playlist, once read; null without one. */
  previous: number | null;
  newBest: boolean;
  /** Planned length of the whole playlist. */
  plannedMs: number;
  /** A routine's level suggestion, read once the result is saved; null without one. */
  level: LevelHint | null;
}

/** A paused playlist, kept for its resume: the step to replay, the steps done, and the run's seed, settings and raw so far. */
interface Kept {
  index: number;
  done: StepDone[];
  seed: number;
  settings: Settings;
  raw: boolean;
}

/** A step analysed from its log, once the result has painted; null if the analysis fails (the step then shows its numbers alone). */
function analysisOf(log: RunLog): RunAnalysis | null {
  try {
    return analyzeRun(log);
  } catch {
    return null;
  }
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

/** A routine's result footer: the level suggestion as a button, and `copy to custom` (disabled at the preset limit). */
function RoutineFoot({ routine, hint }: { routine: NonNullable<ReturnType<typeof routineOf>>; hint: LevelHint | null }) {
  const router = useRouter();
  const presets = usePresets();
  const room = presets !== null && canAdd(presets);
  const { routine: r, level } = routine;
  const goTo = async (to: number) => {
    const target = r.levels[to - 1];
    if (!target) return;
    // after every run of the routine (this one included), even one a fast clock stamped ahead, so the pick shows
    saveRoutineLevel(r.id, to, pickAt(routineResults(await listPlaylists(), r.id), Date.now()));
    router.push(`/play/custom/${target.id}`);
  };
  const copy = () => {
    // The routine level as defined (not as a test run shortened it), saved as /custom's duplicate saves.
    const p = routineCopy(r.levels[level - 1], newId(), nowIso());
    if (updatePresets((list) => upsertPreset(list, p))) router.push(`/custom/${p.id}`);
  };
  return (
    <>
      {hint && (
        <Button data-testid="level-hint" onClick={() => void goTo(hint.to)}>
          {levelHintText(hint)}
        </Button>
      )}
      <Button data-testid="copy-to-custom" disabled={!room} onClick={copy}>
        copy to custom
      </Button>
    </>
  );
}

function PresetPlayer({ preset, mode }: { preset: Preset; mode: Mode }) {
  const [initialSettings] = useState(getSettings);
  const hash = useMemo(() => presetHash(preset), [preset]);
  const routine = useMemo(() => routineOf(preset.id), [preset.id]);
  // A player's preset name is their text; a routine's or built-in's is ours.
  const player = !preset.builtin;
  const heading = player ? presetLabel(preset.name) : preset.name;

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
  const countdownLine = useRef<HTMLElement>(null);
  /** The lock's raw flag and the settings of the playlist that took it, for a restart in place. */
  const lockedRef = useRef<{ raw: boolean; settings: Settings } | null>(null);
  /** The preset's previous result (same hash), read once on load, then the one this page saved; undefined until read. */
  const lastRef = useRef<PlaylistRecord | null | undefined>(undefined);
  /** The last finished step's line against last time (empty for a warm-up), for the next step's note. */
  const lineRef = useRef('');

  const [view, setView] = useState<View>('overlay');
  /** The settings over the overlay (PauseSettings): open after a run is cut short, or from the overlay's link. */
  const [pauseOpen, setPauseOpen] = useState(false);
  const [best, setBest] = useState<number | null>(null);
  const [result, setResult] = useState<ResultView | null>(null);
  /** A playlist paused by a lost lock: the overlay offers its resume. */
  const [paused, setPaused] = useState<Kept | null>(null);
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

  // The previous result of this preset, read once like the best: each step's line and the result's `last` column compare with it.
  useEffect(() => {
    let alive = true;
    void listPlaylists().then((list) => {
      if (alive && lastRef.current === undefined) lastRef.current = lastResult(list, hash);
    });
    return () => {
      alive = false;
    };
  }, [hash]);

  const onEnd = useCallback(
    async (end: PlaylistEnd, settings: Settings, seed: number, runId: number, raw: boolean) => {
      const e = engineRef.current;
      if (!e || e.runId !== runId) return;
      e.running = null;
      setCounting(false);
      setHudIndex(0);
      if (end.kind === 'paused') {
        // Kept for its resume; the overlay shows it paused, with no settings.
        lastAbortAtRef.current = performance.now();
        setPaused({ index: end.index, done: end.done, seed, settings, raw });
        setView('overlay');
        return;
      }
      if (end.kind === 'aborted') {
        lastAbortAtRef.current = performance.now();
        setView('overlay');
        setPauseOpen(true);
        return;
      }
      const steps = end.steps.map((s, i) => ({
        drill: s.result.drill,
        score: s.result.score,
        plannedMs: s.cfg.durationMs,
        total: stepTotal(s.result.drill, s.cfg.params),
        warmup: preset.steps[i]?.warmup === true,
      }));
      const { ratings, total } = ratePlaylist(steps);
      const last = lastRef.current ?? null;
      const rows: StepRow[] = stepRows(
        end.steps.map((s, i) => ({ drill: s.result.drill, score: s.result.score, accuracy: s.result.accuracy, warmup: steps[i].warmup, rating: ratings[i] })),
        last,
      );
      const plannedMs = steps.reduce((sum, s) => sum + s.plannedMs, 0);
      setResult({ rows, total, best: null, previous: null, newBest: false, plannedMs, level: null });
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
      // Raw only if every lock of the run was (a resume locks again).
      const record = playlistRecord(end.steps, preset, seed, settings, andRaw(raw, end.raw), ids, new Date().toISOString());
      const saved = await savePlaylist(record.result, record.runs);
      // Synced in the background (unranked: a playlist never takes a ticket); nothing waits on it.
      if (saved) {
        emitLocal({ kind: 'playlist', id: record.result.id, runIds: record.runs.map((r) => r.summary.id) });
        // The next run here compares with this one.
        lastRef.current = record.result;
      }
      // A routine's level suggestion counts this run.
      const level = routine ? levelSuggestion(routineResults(await listPlaylists(), routine.routine.id), routine.level, routine.routine.levels.length) : null;
      if (engineRef.current?.runId !== runId) return;
      const { best: shown, newBest } = bestAfterSave(previous, total, saved);
      setBest(shown);
      // Functional: the rows now in the view carry the analyses that have landed since the result showed.
      setResult((cur) => ({ rows: cur ? cur.rows : rows, total, best: shown, previous, newBest, plannedMs, level }));
    },
    [engineRef, lastAbortAtRef, hash, preset, routine],
  );

  /**
   * The playlist under the held lock, its first step waiting for its start; `freshLock` false for a restart in place.
   * With `resume`, the paused playlist goes on at its cut step, with its seed and the AND of its locks' raw.
   */
  const begin = useCallback(
    (e: Engine, runId: number, raw: boolean, settings: Settings, freshLock: boolean, resume: Kept | null) => {
      const els = elementsOrUnlock(e, { time, primary, secondary, step, countdownDrill, countdownSeconds, countdownLine, cue, note });
      if (!els) return;
      const { step: stepEl, countdownDrill: drillEl, countdownSeconds: secondsEl, countdownLine: lineEl } = els;
      const hud = { time: els.time, primary: els.primary, secondary: els.secondary, cue: els.cue, note: els.note };
      const seed = resume ? resume.seed : mode.e2e ? mode.seed : randomSeed();
      const runRaw = resume ? andRaw(resume.raw, raw) : raw;
      lineRef.current = '';
      lineEl.textContent = '';
      setView('playing');
      setCounting(false);
      setHudIndex(resume ? resume.index : 0);
      setCountdown(settings.start === 'countdown');
      e.running = startPlaylist(
        preset,
        seed,
        degPerCount(settings.cm360, activeMouse(settings).dpi),
        raw,
        sessionDeps(e, hud),
        {
          onStepStart(index, total) {
            stepEl.textContent = preset.steps[index]?.warmup ? 'warm-up' : `${index + 1} / ${total}`;
            setHudIndex(index);
            setCounting(false);
          },
          onCountdown(index, total, drill, secondsLeft) {
            drillEl.textContent = drill;
            secondsEl.textContent = String(secondsLeft);
            setHudIndex(index);
            setCounting(true);
          },
          // The finished step against last time, for the pause after it; a warm-up shows none.
          onStepEnd(index, r) {
            const line = preset.steps[index]?.warmup ? '' : stepLine(r.drill, r.score, r.accuracy, lastStep(lastRef.current ?? null, index, r.drill));
            lineRef.current = line;
            lineEl.textContent = line;
          },
          stepNote(index) {
            return nextNote(lineRef.current, preset.steps[index].drill);
          },
        },
        (end) => void onEnd(end, settings, seed, runId, runRaw),
        {
          countdownMs: mode.cd ?? COUNTDOWN_MS,
          start: settings.start,
          startCountdownMs: mode.cd ?? START_COUNTDOWN_MS,
          freshLock,
          pitch: settings.sound.pitchClimb ? 'streak' : null,
          resume: resume ? { index: resume.index, done: resume.done } : undefined,
        },
      );
    },
    [preset, mode, onEnd],
  );

  /** Locks and plays: `kept` resumes a paused playlist under its own settings (frozen while paused), else a new run under the current ones. */
  const launch = useCallback(
    async (kept: Kept | null) => {
      const settings = kept ? kept.settings : getSettings();
      const locked = await lockForRun(engineRef, stage.current, crosshair.current, settings);
      if (!locked) return;
      const { e, runId, raw } = locked;
      setRawMissing(!raw);
      lockedRef.current = { raw, settings };
      setPaused(null);
      begin(e, runId, raw, settings, true, kept);
    },
    [engineRef, setRawMissing, begin],
  );

  // R or Tab while playing: the playlist from its first step, waiting again, under the same lock.
  const restart = useCallback(() => {
    const e = engineRef.current;
    const locked = lockedRef.current;
    if (!e || !e.running || e.starting || !locked) return;
    e.running.abort(true);
    e.running = null;
    begin(e, ++e.runId, locked.raw, locked.settings, false, null);
  }, [engineRef, begin]);

  // A click on the overlay resumes a paused playlist; R or Tab (keyStart) restarts it from step 1.
  const startNow = useCallback(() => void launch(paused), [launch, paused]);
  const keyStart = useCallback(() => void launch(null), [launch]);
  /** Drops a paused playlist: back to the start overlay, nothing saved. */
  const quit = useCallback(() => setPaused(null), []);
  // A run under way closes the settings.
  useEffect(() => {
    if (view === 'playing') setPauseOpen(false);
  }, [view]);
  const closePause = useCallback(() => setPauseOpen(false), []);
  // Esc on the paused overlay quits it (as Esc closes the settings), else as usual.
  const pause = useMemo(() => (paused ? { open: true, close: quit } : { open: pauseOpen, close: closePause }), [paused, quit, pauseOpen, closePause]);
  const debug = usePlayKeys(view, engineRef, lastAbortAtRef, keyStart, restart, pause);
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
      // Esc while playing releases the lock, which pauses the playlist
      escKey={view === 'playing' ? 'pause' : paused ? 'quit' : pauseOpen ? 'close settings' : undefined}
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
          <CountdownHud drill={countdownDrill} seconds={countdownSeconds} line={countdownLine} visible={counting && view === 'playing'} />
        </>
      }
      cue={<StartCue cue={cue} note={note} countdown={countdown} visible={!counting && view === 'playing'} />}
    >
      {view === 'overlay' &&
        (paused ? (
          // Paused: settings stay frozen until the playlist ends or is quit, so no settings link.
          <StartOverlay
            heading={pausedHeading(paused.index, preset.steps.length)}
            prompt="click to resume"
            ready={ready}
            onStart={startNow}
            best={best === null ? null : formatRating(best)}
            onQuit={quit}
          />
        ) : (
          <StartOverlay
            heading={heading}
            player={player}
            start={initialSettings.start}
            ready={ready}
            onStart={startNow}
            best={best === null ? null : formatRating(best)}
            onSettings={() => setPauseOpen(true)}
            besideSettings={pauseOpen}
          />
        ))}
      {view === 'overlay' && !paused && pauseOpen && <PauseSettings onClose={closePause} />}
      {view === 'result' && result && (
        <RunResultPanel heading={heading} player={player} note={clockLabel(result.plannedMs)} onRestart={startNow}>
          <PlaylistResult
            rows={result.rows}
            total={result.total}
            best={result.best}
            previous={result.previous}
            newBest={result.newBest}
            footer={routine ? <RoutineFoot routine={routine} hint={result.level} /> : undefined}
          />
        </RunResultPanel>
      )}
    </Stage>
  );
}
