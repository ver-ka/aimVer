'use client';

import { memo, useCallback, useEffect, useRef, useState, type ReactElement } from 'react';
import type { RoomRun } from '../../account/backend';
import { loadBackend } from '../../account/client';
import { gzip } from '../../account/gzip';
import { encodeLog } from '../../account/wire';
import { startSession, type SessionEnd } from '../../game/session';
import { runVerticalFov, summaryOf } from '../../game/setup';
import type { Arena } from '../../render/arena';
import type { ClockSync } from '../../rooms/clock';
import type { RoomStatus } from '../../rooms/score';
import { roundRunConfig } from '../../rooms/settings';
import type { RoomRoundView } from '../../rooms/state';
import { degPerCount } from '../../sens';
import { DEFAULT_PARAMS, Run, type RunConfig } from '../../sim';
import { activeMouse, saveRun, type Settings } from '../../store';
import { Button } from '../components/Button';
import { Hud, HudExtra, StartCue } from '../components/Hud';
import { getSettings } from '../components/useSettings';
import { elementsOrUnlock, lockForRun, readMode, restoreSky, sessionDeps, usePlayEngine } from '../play/engine';
import { comboScale, flashlightScale } from '../play/funbox';
import { Stage } from '../play/ui';
import { LIVE_DOM_MS } from '../../rooms/constants';
import { LiveBatch, liveLine, readLiveShown, writeLiveShown } from './live';
import type { LiveRow } from './logic';
import { submitRoomRun } from './submit';

// A room round's arena, for a roster player whose round has its seed (loaded with next/dynamic from
// RoomClient, so the room page reaches three.js only through it). Every player's run starts at the
// round's go instant on the corrected clock (`goLocal`), whenever they lock in:
// - until a click the stage says `click to lock in` (through the countdown and after go, until the click);
// - once locked, the session's cue counts 3, 2, 1 in the last 3 s and the stage writes `go` for 500 ms at go;
// - Esc releases the lock without ending the run; a click on the stage locks again, and `forfeit` shows meanwhile;
// - with no session by go + the round's length, it forfeits.
// Nothing sits over the playfield: the live standing is one entry in the HUD's own row (`place`,
// `2 / 4 · −120`, with `live off` as its tag), written by ref on a LIVE_DOM_MS timer; the `live
// standings` toggle on the veil hides it. The full standings show once this player is not playing.
// The run ends as the play page's do: saved to local history labelled `room: { id, round }` only (no
// best, board, daily or upload takes a room run), then submitted, retried while the deadline allows.
// This tab's result is marked done with the room (`roundDone`) before any submit or forfeit is sent,
// so the keepalive forfeit a closing page sends can never race it.

declare global {
  interface Window {
    /** Test mode only: the round's go instant on this page's performance clock, the opened session's first targets and when it opened. */
    __aimverRoom?: { goLocal: number; targets?: string; openedAt?: number };
  }
}

/** What the arena tells the page about this tab's result: `submitted` once the run is over and going up, then the stored status. */
export type ArenaEnd = 'submitted' | RoomStatus;

export interface RoomArenaProps {
  code: string;
  /** The room's id, for the run's label. */
  roomId: string;
  round: RoomRoundView;
  me: string;
  clock: ClockSync;
  /** The run's live score, from the frame loop (the page throttles what it sends). */
  onLive(score: number): void;
  onEnd(status: ArenaEnd): void;
  /** The hook's roundDone: called before this tab sends its submit or forfeit. */
  roundDone(round: number): void;
  refresh(): void;
  /** The live standings as they are now (this run's own score included), read on the arena's LIVE_DOM_MS timer. */
  live(): { rows: LiveRow[]; liveOff: boolean };
}

/** `go` shows this long at the go instant. */
export const GO_MS = 500;
const noDebug = () => false;
const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

/** Sends the run (or the forfeit): submitRoomRun on this page's backend and corrected clock. */
function submit(code: string, round: RoomRoundView, run: RoomRun, clock: ClockSync, refresh: () => void): Promise<RoomStatus> {
  return submitRoomRun(run, {
    send: async (body) => {
      const b = await loadBackend().catch(() => null);
      return b ? b.roomSubmit(code, round.round, body) : null;
    },
    beforeDeadline: () => clock.now(Date.now()) < round.deadline,
    sleep,
    refresh,
  });
}

function RoomArena(props: RoomArenaProps): ReactElement {
  const { code, roomId, round, clock } = props;
  // The page's callbacks, current for the async work below (the component re-renders only per round).
  const cb = useRef(props);
  useEffect(() => {
    cb.current = props;
  });
  // The site footer's palette button would draw over the arena (the footer shows on /room): the root's mark hides it, as the finder's does.
  useEffect(() => {
    const root = document.documentElement;
    root.dataset.roomArena = '';
    return () => {
      delete root.dataset.roomArena;
    };
  }, []);
  const [mode] = useState(readMode);
  const [initialSettings] = useState(getSettings);
  /** The go instant on this page's performance clock: fixed for the round at mount, from the read that carried it. */
  const [goLocal] = useState(() => performance.now() + (round.goAt - clock.now(Date.now())));
  const flashlight = round.twist === 'flashlight';

  const stage = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const crosshair = useRef<HTMLDivElement>(null);
  const time = useRef<HTMLElement>(null);
  const primary = useRef<HTMLElement>(null);
  const secondary = useRef<HTMLElement>(null);
  const cue = useRef<HTMLElement>(null);
  const flash = useRef<HTMLDivElement>(null);

  /** A session was opened (the player locked in). */
  const started = useRef(false);
  /** This tab's result is decided (finished or forfeited): nothing more starts or is sent. */
  const ended = useRef(false);
  const [playing, setPlaying] = useState(false);
  const [unlocked, setUnlocked] = useState(false);
  const [goShown, setGoShown] = useState(false);
  const [flashK, setFlashK] = useState<number | null>(null);
  /** The HUD's live place line (`2 / 4 · −120`) and its `live off` tag, written by ref on a LIVE_DOM_MS timer, never per frame or per message. */
  const liveNum = useRef<HTMLElement>(null);
  const liveTag = useRef<HTMLElement>(null);
  const [liveShown, setLiveShown] = useState(readLiveShown);
  const drill = round.config.drill;
  useEffect(() => {
    const batch = new LiveBatch<string>((x, y) => x === y);
    const write = () => {
      const { rows, liveOff } = cb.current.live();
      const line = liveLine(rows, drill);
      const tag = liveOff ? 'live off' : '';
      if (batch.take(`${line}|${tag}`, performance.now()) === null) return;
      if (liveNum.current) liveNum.current.textContent = line;
      if (liveTag.current) liveTag.current.textContent = tag;
    };
    write();
    const t = setInterval(write, LIVE_DOM_MS);
    return () => clearInterval(t);
  }, [drill]);
  const toggleLive = () => {
    const on = !liveShown;
    setLiveShown(on);
    writeLiveShown(on);
  };

  // The idle view: the arena with no target, straight ahead; the round's targets show once a session opens.
  const showIdle = useCallback(
    (arena: Arena) => {
      arena.setVerticalFov(runVerticalFov(initialSettings));
      arena.setTargets([]);
    },
    [initialSettings],
  );
  const { engineRef, ready, rawMissing, setRawMissing } = usePlayEngine(canvas, mode, showIdle);

  useEffect(() => {
    if (!mode.e2e) return;
    window.__aimverRoom = { goLocal };
    return () => {
      delete window.__aimverRoom;
    };
  }, [mode.e2e, goLocal]);

  const forfeit = useCallback(() => {
    if (ended.current) return;
    ended.current = true;
    const e = engineRef.current;
    if (e?.running) {
      e.running.abort();
      e.running = null;
    }
    const p = cb.current;
    p.roundDone(round.round);
    p.onEnd('dnf');
    void submit(code, round, 'forfeit', clock, () => cb.current.refresh()).then((status) => cb.current.onEnd(status));
  }, [engineRef, code, round, clock]);

  // `go` for GO_MS at go; and with no session by the round's end, a forfeit.
  useEffect(() => {
    const at = (t: number, f: () => void) => setTimeout(f, Math.max(0, t - performance.now()));
    const timers = [
      at(goLocal, () => setGoShown(true)),
      at(goLocal + GO_MS, () => setGoShown(false)),
      at(goLocal + round.config.durationMs, () => {
        if (!started.current) forfeit();
      }),
    ];
    return () => timers.forEach(clearTimeout);
  }, [goLocal, round.config.durationMs, forfeit]);

  const finish = useCallback(
    async (end: SessionEnd, settings: Settings, cfg: RunConfig, runId: number, offLost: () => void) => {
      offLost();
      const e = engineRef.current;
      if (e && e.runId === runId) e.running = null;
      if (flashlight) restoreSky(stage.current, settings);
      // an abort is the forfeit's (or the page going): it has its own path
      if (end.kind === 'aborted' || ended.current) return;
      ended.current = true;
      const r = end.result;
      const p = cb.current;
      p.roundDone(round.round);
      p.onEnd('submitted');
      // The round's config carries any twist; the label is the room alone.
      const summary = summaryOf(r, cfg.seed, settings, end.raw, crypto.randomUUID(), new Date().toISOString(), end.log.cfg.params, { room: { id: roomId, round: round.round } });
      void saveRun(summary, end.log).catch(() => false);
      const bytes = encodeLog(end.log);
      const run: RoomRun = bytes === null ? 'forfeit' : { summary, logGz: await gzip(bytes) };
      const status = await submit(code, round, run, clock, () => cb.current.refresh());
      cb.current.onEnd(status);
    },
    [engineRef, flashlight, round, roomId, code, clock],
  );

  /** A click on the stage: the lock and the session; while the run goes on unlocked, the lock again. */
  const onStage = useCallback(async () => {
    if (ended.current) return;
    const e0 = engineRef.current;
    if (started.current) {
      if (e0 && stage.current) {
        const r = await e0.input.lock(stage.current);
        if (r.locked) setUnlocked(false);
      }
      return;
    }
    const settings = getSettings();
    const locked = await lockForRun(engineRef, stage.current, crosshair.current, settings);
    if (!locked) return;
    const { e, runId, raw } = locked;
    if (ended.current || round.seed === null) {
      e.input.unlock();
      return;
    }
    const hud = elementsOrUnlock(e, { time, primary, secondary, cue });
    if (!hud) return;
    if (flashlight && stage.current) stage.current.dataset.sky = 'dark';
    const k = flashlight ? flashlightScale(runVerticalFov(settings)) : null;
    setFlashK(k);
    setRawMissing(!raw);
    const cfg = roundRunConfig(round.config, round.seed, degPerCount(settings.cm360, activeMouse(settings).dpi));
    started.current = true;
    setPlaying(true);
    setUnlocked(false);
    const offLost = e.input.onLockLost(() => setUnlocked(true));
    e.running = startSession(cfg, raw, sessionDeps(e, hud), (end) => void finish(end, settings, cfg, runId, offLost), {
      startAt: goLocal,
      keepOnLockLoss: true,
      microClock: true,
      freshLock: true,
      onLive: (score: number) => cb.current.onLive(score),
      ...(k !== null && {
        onStreak: (n: number) => {
          flash.current?.style.setProperty('--flash-c', String(comboScale(n)));
        },
      }),
    });
    if (mode.e2e) window.__aimverRoom = { goLocal, targets: JSON.stringify(new Run(cfg).targets()), openedAt: performance.now() };
  }, [engineRef, round, flashlight, setRawMissing, goLocal, finish, mode.e2e]);

  const kills = round.config.drill === 'clusters' ? ((round.config.params as { total?: number } | undefined)?.total ?? DEFAULT_PARAMS.clusters.total) : undefined;
  const asking = ready && (!playing || unlocked);

  return (
    <div data-testid="room-arena">
      <Stage
        stage={stage}
        canvas={canvas}
        crosshair={crosshair}
        view={playing ? 'playing' : 'overlay'}
        rawMissing={rawMissing}
        debug={false}
        readDebug={noDebug}
        rKey={null}
        escKey={null}
        flashlight={playing ? flashK : null}
        flashlightRef={flash}
        hud={
          <Hud
            drill={drill}
            durationMs={round.config.durationMs}
            kills={kills}
            time={time}
            primary={primary}
            secondary={secondary}
            extra={<HudExtra name="place" num={liveNum} tag={liveTag} hidden={!liveShown} testId="live-line" />}
          />
        }
        cue={<StartCue cue={cue} countdown visible={playing} />}
      >
        {playing && goShown && (
          <div className="rm-go" data-testid="room-go">
            go
          </div>
        )}
        {asking && (
          <div className="rm-lock" data-testid="room-lock" onClick={() => void onStage()}>
            <div className="rm-lock-box">
              <p className="rm-lock-line">
                <b>click</b> to lock in
              </p>
              <div className="rm-lock-btns">
                <Button
                  className="rm-toggle"
                  aria-pressed={liveShown}
                  onClick={(ev) => {
                    ev.stopPropagation();
                    toggleLive();
                  }}
                >
                  live standings
                </Button>
                {playing && (
                  <Button
                    onClick={(ev) => {
                      ev.stopPropagation();
                      forfeit();
                    }}
                  >
                    forfeit
                  </Button>
                )}
              </div>
            </div>
          </div>
        )}
      </Stage>
    </div>
  );
}

/** Re-rendered only for another round: the page's live messages and reads never touch the arena. */
export default memo(RoomArena, (a, b) => a.code === b.code && a.roomId === b.roomId && a.me === b.me && a.clock === b.clock && a.round.round === b.round.round && a.round.goAt === b.round.goAt && a.round.seed === b.round.seed);
