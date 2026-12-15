'use client';

import { useSearchParams } from 'next/navigation';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { START_COUNTDOWN_MS, startSession, type SessionEnd } from '../../../game/session';
import { bestAfterSave, formatScore, runLengthMs, runVerticalFov, summaryOf } from '../../../game/setup';
import type { Arena } from '../../../render/arena';
import { degPerCount } from '../../../sens';
import { DEFAULT_PARAMS, resolveParams, Run, type DrillId, type RunConfig } from '../../../sim';
import { analyzeRun, type RunAnalysis } from '../../../stats';
import { activeMouse, bestKey, bestScore, bestsOf, dailyBestOf, listRuns, saveRun, type RunSummary, type Settings } from '../../../store';
import { TWIST_NAME } from '../../../daily/twists';
import { dailyConfig, type DailyToday } from '../../../daily/def';
import { msToDayEnd } from '../../daily/logic';
import { dailyNote } from '../../../daily/label';
import { Hud, StartCue } from '../../components/Hud';
import { debugStats, type DebugReadout } from '../debug';
import { elementsOrUnlock, lockForRun, randomSeed, readMode, restoreSky, sessionDeps, usePlayEngine, usePlayKeys, type Engine, type View } from '../engine';
import { comboScale, flashlightScale, funboxConfig, funboxOf, type Funbox } from '../funbox';
import { afterNextPaint } from '../paint';
import { ResultNumbers, RunDetail, RunResultPanel } from '../result/RunDetail';
import { dailyShareMessage, dailyShareUrl, runShareUrl, shareShown, type ShareRun } from '../result/share';
import { runLabel } from '../result/stats';
import { PauseSettings } from '../PauseSettings';
import { Stage, StartOverlay } from '../ui';
import { getSettings } from '../../components/useSettings';
import { drillName } from '../../copy';
import type { Ticket } from '../../../account/backend';
import { isBoard, type Board } from '../../../account/boards';
import { emitLocal, onLocal, onRunStatus, setRunStatus, setSyncTimingLog, type RunStatus } from '../../../sync/hooks';
import {
  dailyClosed,
  dailyRankable,
  dailyTicketFor,
  keepDailyTopped,
  keepTopped,
  rankable,
  startDailyTicket,
  startTicket,
  ticketFor,
  topUpDaily,
  topUpTickets,
} from '../../../sync/play';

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
  /** A ranked run's board status; `unverified` for one that could have ranked but had no ticket (rankable); absent for a run that could not rank. */
  board?: RunStatus;
  /** A ranked run once saved: whose it is (the ticket's player) and its id, for its run page's link. */
  run?: { userId: string; runId: string };
}

/**
 * The daily, played on this page instead of a drill (the /play/daily page, DailyPlayClient): today's
 * definition and public seed, read once by the page. A run takes the daily's ticket when signed in with
 * a handle (its seed the ticket's, the same day's), else plays unranked on `today.seed`; the URL's
 * `seed`, `ms` and funbox are never read.
 */
export interface DailyPlay {
  today: DailyToday;
  /** The account's own score on today's board, when signed in with a handle and read; null shows the device's best. */
  best: number | null;
  /** The page has just read a new daily (the last one ended while it was open): the overlay says so until a start. */
  fresh: boolean;
  /** The server has shown today's daily is over (no start took it): the page reads the daily again. */
  onNewDay: () => void;
  /** A run of it was counted on its board: the page reads the account's row again. */
  onCounted: () => void;
}

/** The run's board, when its length is one (a test-mode length override never is); a funbox run has none, so it never takes a ticket. */
function boardOf(drill: DrillId, durationMs: number, override: number | null, funbox: Funbox | null): Board | null {
  const b = { drill, durationMs };
  return override === null && funbox === null && isBoard(b) ? b : null;
}

/** The run analysed from its log, after the run; never during it. */
function analysisOf(end: Extract<SessionEnd, { kind: 'finished' }>): RunAnalysis | null {
  try {
    return analyzeRun(end.log);
  } catch {
    return null;
  }
}

/** The stage's cue while a start waits for its board's ticket. */
const RANKING_CUE = 'ranking…';
/** The view while a start waits for its ticket: straight ahead, with no target. */
const AHEAD = { yaw: 0, pitch: 0 };

/** The result's and the start overlay's note: the length, and a funbox run's twist (`30 s · tiny targets`). */
function noteOf(drill: DrillId, durationMs: number, funbox: Funbox | null): string {
  const length = runLabel(drill, durationMs);
  return funbox === null ? length : `${length} · ${TWIST_NAME[funbox.twist]}`;
}

/** The device's best under `key`, among `runs`: a daily's (its `daily:<n>` key) or bestsOf's. */
function bestsIn(runs: readonly RunSummary[], daily: DailyToday | null): Map<string, number> {
  if (daily === null) return bestsOf(runs);
  const b = dailyBestOf(runs, daily.number);
  return new Map(b === null ? [] : [[dailyKeyOf(daily), b]]);
}

const dailyKeyOf = (d: DailyToday) => `daily:${d.number}`;

/**
 * An unranked daily start past its day's end by this device's clock: the page offers the new daily
 * rather than play an old one (no ticket says so for a run that cannot rank). A ranked start goes by
 * the server's word alone (dailyClosed, the ticket's day).
 */
function dailyOverHere(today: DailyToday): boolean {
  return !dailyRankable() && (msToDayEnd(today.date, Date.now()) ?? 1) <= 0;
}

/** The overlay's flag once a new daily has been read in place of one that ended. */
const NEW_DAILY = 'a new daily is up';

/**
 * The result's share, or null. A board run's once verified, linking its run page. A daily's once
 * verified (with its rank of the day's total), or when it could never rank (signed out or no handle,
 * so no board line: its line has no rank), linking the day's page.
 */
function shareOf(result: ResultView, today: DailyToday | null): { run: ShareRun; url: string; message?: string } | null {
  const run: ShareRun = { drill: result.drill, durationMs: result.durationMs, score: result.score, handle: null };
  if (today === null) return result.run && shareShown(result.board) ? { run, url: runShareUrl(location.origin, result.run.userId, result.run.runId) } : null;
  const verified = result.board?.state === 'verified' ? result.board : null;
  if (verified === null && result.board !== undefined) return null;
  const message = dailyShareMessage({ number: today.number, drill: result.drill, score: result.score, rank: verified?.rank ?? null, total: verified?.total ?? null });
  return { run, url: dailyShareUrl(location.origin, today.number), message };
}

export default function PlayClient({ drill, daily = null }: { drill: DrillId; daily?: DailyPlay | null }) {
  const today = daily?.today ?? null;
  const [mode] = useState(readMode);
  const [initialSettings] = useState(getSettings);
  // The router's query, not location.search: on a client-side navigation (the picker's play link) this
  // renders before the address bar changes. PlayClient renders only in the browser (PlayMount), so the
  // hook never runs in a prerender and needs no Suspense boundary.
  const search = useSearchParams();
  /** A funbox run's twist and length, from the URL (`?twist=tiny&len=30`), read once; null for a plain run. */
  const [funbox] = useState(() => (today ? null : funboxOf(search.toString(), drill, initialSettings.durationMs)));
  const twist = today?.twist ?? funbox?.twist;
  const flashlight = twist === 'flashlight';
  /** The run's length under these settings: a funbox run keeps its own, and the daily its own whatever the test mode's `ms`. */
  const lengthFor = useCallback(
    (s: Settings) => (today ? today.durationMs : runLengthMs(drill, funbox ? funbox.durationMs : s.durationMs, mode.ms)),
    [drill, funbox, mode.ms, today],
  );
  /** The key the device's best of this page is kept under. */
  const bestKeyOf = useCallback((length: number) => (today ? dailyKeyOf(today) : bestKey(drill, length, twist)), [today, drill, twist]);
  const durationMs = lengthFor(initialSettings);

  const stage = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const crosshair = useRef<HTMLDivElement>(null);
  const time = useRef<HTMLElement>(null);
  const primary = useRef<HTMLElement>(null);
  const secondary = useRef<HTMLElement>(null);
  const cue = useRef<HTMLElement>(null);
  /** The flashlight's mask, while a flashlight run plays: its combo scale is written straight to it. */
  const flash = useRef<HTMLDivElement>(null);
  /** The lock's raw flag and the settings of the run that took it, for a restart in place. */
  const lockedRef = useRef<{ raw: boolean; settings: Settings } | null>(null);

  const [view, setView] = useState<View>('overlay');
  /** The settings over the overlay (PauseSettings): open after a run is cut short, or from the overlay's link. */
  const [pauseOpen, setPauseOpen] = useState(false);
  const [best, setBest] = useState<number | null>(null);
  const [result, setResult] = useState<ResultView | null>(null);
  const [countdown, setCountdown] = useState(initialSettings.start === 'countdown');
  /** A flashlight run's lit radius over half the view's height, set at each start from its fov (flashlightScale). */
  const [flashK, setFlashK] = useState<number | null>(null);
  /** The overlay's `a new daily is up`, until a start. */
  const [fresh, setFresh] = useState(daily?.fresh === true);
  /** The shown run's board status subscription. */
  const boardSub = useRef<(() => void) | null>(null);

  // Idle view: the drill's opening layout, straight ahead.
  const showIdle = useCallback(
    (arena: Arena) => {
      const idle: RunConfig = { drill, seed: mode.seed, durationMs: 1, degPerCount: 1 };
      // a funbox run's idle view shows its twist too (tiny targets); the daily's, its own opening
      const preview = new Run(today ? { ...dailyConfig(today, 1), durationMs: 1 } : funbox ? funboxConfig(funbox, idle) : idle);
      arena.setVerticalFov(runVerticalFov(initialSettings));
      arena.setTargets(preview.targets());
    },
    [drill, mode.seed, initialSettings, funbox, today],
  );
  const { engineRef, lastAbortAtRef, ready, rawMissing, setRawMissing } = usePlayEngine(canvas, mode, showIdle);

  // The ticket pool for this page's board fills in the background, and again once the account turns
  // `in` (keepTopped); a start waits on it only when it holds none (startTicket).
  useEffect(() => {
    if (today) return keepDailyTopped(today.number);
    const board = boardOf(drill, durationMs, mode.ms, funbox);
    return board ? keepTopped(board) : undefined;
  }, [drill, durationMs, mode.ms, funbox, today]);

  useEffect(() => () => boardSub.current?.(), []);

  // The device's bests, read once here (and again when a pull wrote runs), then kept up to date from
  // each saved run: a run's end never reads every stored run again.
  const bestsRef = useRef<Map<string, number> | null>(null);
  useEffect(() => {
    let alive = true;
    const read = () =>
      void listRuns().then((runs) => {
        if (!alive) return;
        const bests = bestsIn(runs, today);
        bestsRef.current = bests;
        setBest(bests.get(bestKeyOf(durationMs)) ?? null);
      });
    read();
    const off = onLocal((c) => {
      if (c.kind === 'pulled') read();
    });
    return () => {
      alive = false;
      off();
    };
  }, [durationMs, today, bestKeyOf]);

  const onEnd = useCallback(
    async (end: SessionEnd, settings: Settings, seed: number, runId: number, ticket: Ticket | null) => {
      const e = engineRef.current;
      if (!e || e.runId !== runId) return;
      e.running = null;
      // A flashlight run's dark sky gives way to the display's own again.
      if (flashlight) restoreSky(stage.current, settings);
      // The pool refills once the run is over, never during it.
      const board = today ? null : boardOf(drill, lengthFor(settings), mode.ms, funbox);
      if (board) topUpTickets(board);
      if (today) topUpDaily(today.number);
      if (end.kind === 'aborted') {
        lastAbortAtRef.current = performance.now();
        setView('overlay');
        setPauseOpen(true);
        return;
      }
      const r = end.result;
      // Queued until judged. Without a ticket, a run that could have ranked (signed in, or the account
      // still being read with a session held) went up unranked, and says so; even if the account
      // turned `in` only after it started.
      const status: RunStatus | undefined = ticket ? { state: 'queued' } : (today ? dailyRankable() : rankable(board)) ? { state: 'unverified' } : undefined;
      const base = { drill: r.drill, durationMs: r.durationMs, score: r.score, accuracy: r.accuracy };
      setResult({ ...base, analysis: 'pending', best: null, previous: null, newBest: false, board: status });
      setView('result');
      // The analysis replays the whole log: it runs once the result has painted, not in the run's last frame.
      afterNextPaint(() => {
        if (engineRef.current?.runId !== runId) return;
        const analysis = analysisOf(end);
        setResult((cur) => (cur ? { ...cur, analysis } : cur));
      });
      // A funbox run's best is its twist's own (bestsOf keeps it apart), never the plain one; a daily's its day's.
      const key = bestKeyOf(r.durationMs);
      const known = bestsRef.current;
      const previous = known ? (known.get(key) ?? null) : twist ? (bestsIn(await listRuns(), today).get(key) ?? null) : await bestScore(r.drill, r.durationMs);
      const label = today ? { twist: today.twist, daily: today.number } : twist ? { twist } : undefined;
      const summary = summaryOf(r, seed, settings, end.raw, crypto.randomUUID(), new Date().toISOString(), end.log.cfg.params, label);
      const saved = await saveRun(summary, end.log);
      if (saved && bestsRef.current && (previous === null || r.score > previous)) bestsRef.current.set(key, r.score);
      // The sync engine queues the upload and sends it in the background; nothing here waits on it.
      if (saved) emitLocal({ kind: 'run', summary, ticket });
      if (engineRef.current?.runId !== runId) return;
      const { best: shown, newBest } = bestAfterSave(previous, r.score, saved);
      setBest(shown);
      const run = saved && ticket ? { userId: ticket.uid, runId: summary.id } : undefined;
      setResult((cur) => ({ ...base, analysis: cur ? cur.analysis : 'pending', best: shown, previous, newBest, board: status, run }));
      if (saved && ticket) {
        setRunStatus(summary.id, { state: 'queued' });
        boardSub.current?.();
        boardSub.current = onRunStatus(summary.id, (s) => {
          if (s.state === 'verified') daily?.onCounted();
          if (engineRef.current?.runId === runId) setResult((cur) => (cur ? { ...cur, board: s } : cur));
        });
      }
    },
    [engineRef, lastAbortAtRef, drill, mode.ms, funbox, twist, flashlight, lengthFor, today, daily, bestKeyOf],
  );

  /** A run under the held lock, waiting for its start; `freshLock` false for a restart in place. */
  const begin = useCallback(
    (e: Engine, runId: number, raw: boolean, settings: Settings, freshLock: boolean) => {
      const hud = elementsOrUnlock(e, { time, primary, secondary, cue });
      if (!hud) return;
      const length = lengthFor(settings);
      const board = today ? null : boardOf(drill, length, mode.ms, funbox);
      const k = flashlight ? flashlightScale(runVerticalFov(settings)) : null;
      setFlashK(k);
      boardSub.current?.();
      boardSub.current = null;
      setFresh(false);
      setView('playing');
      /**
       * The daily is over by the server's word (a mint with none of its tickets, or a ticket of another
       * day): no run starts; the lock goes, the overlay comes back, and the page reads the new daily.
       */
      const newDay = () => {
        e.running = null;
        e.input.unlock();
        lastAbortAtRef.current = performance.now();
        setView('overlay');
        daily?.onNewDay();
      };
      /** The session, on `ticket`: unranked without one. */
      const play = (ticket: Ticket | null) => {
        if (today && (ticket ? ticket.daily !== today.number : dailyClosed(today.number) || dailyOverHere(today))) return newDay();
        const k360 = degPerCount(settings.cm360, activeMouse(settings).dpi);
        const base: RunConfig = {
          drill,
          seed: ticket ? ticket.seed : mode.e2e ? mode.seed : randomSeed(),
          durationMs: length,
          degPerCount: k360,
          // Written out so the stored log replays the same after the defaults are retuned.
          params: resolveParams(drill),
        };
        // The daily's own config, on its ticket's seed (the same day's), else today's public one: never the URL's.
        const cfg = today ? dailyConfig({ ...today, seed: ticket ? ticket.seed : today.seed }, k360) : funbox ? funboxConfig(funbox, base) : base;
        setCountdown(settings.start === 'countdown');
        e.running = startSession(cfg, raw, sessionDeps(e, hud), (end) => void onEnd(end, settings, cfg.seed, runId, ticket), {
          start: settings.start,
          countdownMs: mode.cd ?? START_COUNTDOWN_MS,
          // True after a ticket wait too, on purpose: the lock's first move may carry the pre-lock offset; a click within 200 ms is from the wait.
          freshLock,
          // A ranked run's times on whole microseconds, so its log goes up and replays exactly; a daily's always.
          microClock: ticket !== null || today !== null,
          // The solo pitch setting: each hit of a streak a step higher.
          pitch: settings.sound.pitchClimb ? 'streak' : null,
          // The combo flashlight: the lit circle closes in as the streak grows, and opens again on a miss.
          ...(k !== null && {
            onStreak: (n: number) => {
              flash.current?.style.setProperty('--flash-c', String(comboScale(n)));
            },
          }),
        });
      };
      // From the pool at once: a run whose ticket is pooled, or that cannot rank, starts here with nothing awaited.
      const ticket = today ? startDailyTicket(today.number, mode.e2e) : startTicket(board, mode.e2e);
      if (!(ticket instanceof Promise)) {
        play(ticket);
        return;
      }
      // The pool is empty, or the account is still being read (a cold load). The run's seed is its
      // ticket's, so it waits under the held lock, the cue showing and no target drawn, for the
      // board's top-up (TICKET_WAIT_MS at most); without a ticket by then it plays unranked. A lost
      // lock or an abort (a restart, the page going) ends the wait; the ticket is taken only once the
      // wait is over and still this run's, so an ended wait leaves it in the pool.
      setCountdown(false);
      hud.cue.textContent = RANKING_CUE;
      e.arena.setTargets([]);
      e.arena.render(AHEAD);
      let waiting = true;
      let offLost = () => {};
      const stop = () => {
        waiting = false;
        offLost();
      };
      offLost = e.input.onLockLost(() => {
        if (!waiting) return;
        stop();
        void onEnd({ kind: 'aborted' }, settings, 0, runId, null);
      });
      e.running = {
        abort(keepLock = false) {
          if (!waiting) return;
          stop();
          if (!keepLock) e.input.unlock();
        },
      };
      void ticket
        .catch(() => undefined)
        .then(() => {
          if (!waiting || engineRef.current !== e || e.runId !== runId) return;
          stop();
          play(today ? dailyTicketFor(today.number, mode.e2e) : ticketFor(board, mode.e2e));
        });
    },
    [drill, mode, onEnd, engineRef, lastAbortAtRef, funbox, flashlight, lengthFor, today, daily],
  );

  const start = useCallback(async () => {
    const settings = getSettings();
    const locked = await lockForRun(engineRef, stage.current, crosshair.current, settings);
    if (!locked) return;
    const { e, runId, raw } = locked;
    // The flashlight darkens the arena whatever its sky: the HUD takes the dark sky's ink while it shows.
    if (flashlight && stage.current) stage.current.dataset.sky = 'dark';
    setRawMissing(!raw);
    lockedRef.current = { raw, settings };
    begin(e, runId, raw, settings, true);
  }, [engineRef, setRawMissing, begin, flashlight]);

  // R or Tab while playing: a fresh run, waiting again, under the same lock.
  const restart = useCallback(() => {
    const e = engineRef.current;
    const locked = lockedRef.current;
    if (!e || !e.running || e.starting || !locked) return;
    e.running.abort(true);
    e.running = null;
    // A run that took its ticket spent it (an aborted wait spent none): the pool is asked for one more
    // now (a fetch only; the next run waits for it only when the pool holds none).
    const board = today ? null : boardOf(drill, lengthFor(locked.settings), mode.ms, funbox);
    if (board) topUpTickets(board);
    if (today) topUpDaily(today.number);
    begin(e, ++e.runId, locked.raw, locked.settings, false);
  }, [engineRef, begin, drill, mode.ms, funbox, lengthFor, today]);

  const startNow = useCallback(() => void start(), [start]);
  // A run under way closes the settings.
  useEffect(() => {
    if (view === 'playing') setPauseOpen(false);
  }, [view]);
  const closePause = useCallback(() => setPauseOpen(false), []);
  const pause = useMemo(() => ({ open: pauseOpen, close: closePause }), [pauseOpen, closePause]);
  const debug = usePlayKeys(view, engineRef, lastAbortAtRef, startNow, restart, pause);
  // The debug overlay also logs each ranked submission's timing (sync/send.ts), off again when it closes.
  useEffect(() => {
    setSyncTimingLog(debug);
    return () => setSyncTimingLog(false);
  }, [debug]);

  const readDebug = useCallback((out: DebugReadout) => debugStats(engineRef.current, out), [engineRef]);

  const heading = today ? `daily #${today.number}` : drillName(drill);
  /** The daily's overlay shows the account's own score on its board when it has one, else the device's best. */
  const shownBest = daily?.best ?? best;
  const share = result ? shareOf(result, today) : null;

  return (
    <Stage
      stage={stage}
      canvas={canvas}
      crosshair={crosshair}
      view={view}
      rawMissing={rawMissing}
      debug={debug}
      readDebug={readDebug}
      sKey={view === 'result' && share !== null ? 'share' : null}
      escKey={view === 'playing' ? 'settings' : pauseOpen ? 'close settings' : undefined}
      flashlight={view === 'playing' ? flashK : null}
      flashlightRef={flash}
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
        <StartOverlay
          heading={heading}
          note={today ? dailyNote(today) : funbox ? noteOf(drill, durationMs, funbox) : undefined}
          flag={fresh ? NEW_DAILY : undefined}
          start={initialSettings.start}
          ready={ready}
          onStart={startNow}
          best={shownBest === null ? null : formatScore(drill, shownBest)}
          onSettings={() => setPauseOpen(true)}
          besideSettings={pauseOpen}
        />
      )}
      {view === 'overlay' && pauseOpen && <PauseSettings onClose={closePause} />}
      {view === 'result' && result && (
        <RunResultPanel heading={heading} note={today ? dailyNote(today) : noteOf(result.drill, result.durationMs, funbox)} onRestart={startNow}>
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
                share={share}
                shareKey
              />
            }
          />
        </RunResultPanel>
      )}
    </Stage>
  );
}
