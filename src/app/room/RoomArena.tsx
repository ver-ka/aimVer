'use client';

import { memo, useCallback, useEffect, useRef, useState, type ReactElement } from 'react';
import type { Backend, RoomRun } from '../../account/backend';
import { loadBackend } from '../../account/client';
import { gzip } from '../../account/gzip';
import { encodeLog } from '../../account/wire';
import { startSession, type ArcadeControl, type SessionEnd } from '../../game/session';
import { runVerticalFov, summaryOf } from '../../game/setup';
import type { Arena } from '../../render/arena';
import type { ClockSync } from '../../rooms/clock';
import type { LiveArcade } from '../../rooms/live';
import type { RoomStatus } from '../../rooms/score';
import { roundRunConfig } from '../../rooms/settings';
import type { RoomRoundView } from '../../rooms/state';
import { TARGET_MODES, type TargetMode } from '../../rooms/targeting';
import { degPerCount } from '../../sens';
import { DEFAULT_PARAMS, Run, type RunConfig } from '../../sim';
import { activeMouse, saveRun, type Settings } from '../../store';
import { Button } from '../components/Button';
import { Hud, HudExtra, StartCue } from '../components/Hud';
import { getSettings } from '../components/useSettings';
import { elementsOrUnlock, lockForRun, readMode, restoreSky, sessionDeps, usePlayEngine } from '../play/engine';
import { comboScale, flashlightScale } from '../play/funbox';
import { FLASH_HIDDEN, Stage } from '../play/ui';
import { LIVE_DOM_MS } from '../../rooms/constants';
import { ArcadeHud } from './ArcadeHud';
import { ArcadeLink, liveArcadeOf, type ArcadeLiveData } from './arcadeLink';
import { LiveBatch, liveLine, readLiveShown, writeLiveShown } from './live';
import type { LiveRow } from './logic';
import { typingIn } from './Reactions';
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
// An arcade round's run also has an ArcadeLink (arcadeLink.ts): its sends go up as attack rows, the
// rows aimed at this player come in (on a timer and on each attack ping), keys 1–4 pick the target
// mode (not in 1v1), and a knockout survivor's run ends once everyone else is out. The run's end waits
// for its last attacks to go up (settle, at most ATTACK_SETTLE_MS) before the submit; a forfeit drops
// the link without waiting.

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
  /** The run's live score, from the frame loop (the page throttles what it sends); an arcade run's carries its hp (knockout) and ko. */
  onLive(score: number, arcade?: LiveArcade): void;
  onEnd(status: ArenaEnd): void;
  /** The hook's roundDone: called before this tab sends its submit or forfeit. */
  roundDone(round: number): void;
  refresh(): void;
  /** The live standings as they are now (this run's own score included), read on the arena's LIVE_DOM_MS timer. */
  live(): { rows: LiveRow[]; liveOff: boolean };
  /** The others' live scores, hp and ko as they are now: an arcade run's targeting reads them. */
  arcadeLive(): ArcadeLiveData;
  /** Calls `f` on each attack ping aimed at this player; returns the unsubscribe. */
  onAttack(f: () => void): () => void;
}

/** `go` shows this long at the go instant. */
export const GO_MS = 500;
const noDebug = () => false;
const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

/** The arcade link's calls, on this page's backend once it has loaded (none: as offline). */
const linkBackend: Pick<Backend, 'roomAttack' | 'roomArcade'> = {
  roomAttack: async (roomId, round, a) => {
    const b = await loadBackend().catch(() => null);
    return b ? b.roomAttack(roomId, round, a) : { ok: false, error: 'offline' };
  },
  roomArcade: async (roomId, round) => {
    const b = await loadBackend().catch(() => null);
    return b ? b.roomArcade(roomId, round) : { ok: false, error: 'offline' };
  },
};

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
  const { code, roomId, round, clock, me } = props;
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
  /** An arcade round: its blackout attack reuses the flashlight mask, hidden until the attack is on. */
  const arcadeRound = round.config.arcade !== undefined;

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
  /** An arcade run's link, and its attack ping's unsubscribe; null otherwise and once dropped. */
  const link = useRef<ArcadeLink | null>(null);
  const offAttack = useRef<(() => void) | null>(null);
  const dropLink = useCallback(() => {
    offAttack.current?.();
    offAttack.current = null;
    link.current?.dispose();
    link.current = null;
  }, []);
  // Unmounted with the run still on (the round closed, the page went): the link goes with it. A run
  // that ended keeps its link until its last attacks are up (finish drops it).
  useEffect(
    () => () => {
      if (!ended.current) dropLink();
    },
    [dropLink],
  );
  const [playing, setPlaying] = useState(false);
  /** An arcade run's control once its session opens (mounts the HUD), the players out so far, this run's end and knockout, and the target mode. */
  const [arcadeCtl, setArcadeCtl] = useState<ArcadeControl | null>(null);
  const outRef = useRef<ReadonlySet<string>>(new Set());
  const hudFrame = useRef<(() => void) | null>(null);
  const [runEnded, setRunEnded] = useState(false);
  const [knockedOut, setKnockedOut] = useState(false);
  const [targetMode, setTargetMode] = useState<TargetMode>('random');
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
  const { engineRef, ready, rawMissing, setRawMissing, lockNote } = usePlayEngine(canvas, mode, showIdle);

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
    // no settle: a forfeit's attacks do not matter
    dropLink();
    const e = engineRef.current;
    if (e?.running) {
      e.running.abort();
      e.running = null;
    }
    const p = cb.current;
    p.roundDone(round.round);
    p.onEnd('dnf');
    void submit(code, round, 'forfeit', clock, () => cb.current.refresh()).then((status) => cb.current.onEnd(status));
  }, [engineRef, code, round, clock, dropLink]);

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
      if (flashlight || arcadeRound) restoreSky(stage.current, settings);
      // an abort is the forfeit's (or the page going): it has its own path
      if (end.kind === 'aborted') dropLink();
      if (end.kind === 'aborted' || ended.current) return;
      ended.current = true;
      setRunEnded(true);
      const r = end.result;
      // An arcade run's last attacks go up before the submit (at most ATTACK_SETTLE_MS): once this player
      // has a result room_attack refuses them. Then the link goes, whatever happens below, even a throw
      // from the room's callbacks next (with `ended` set, the unmount no longer drops it). On a
      // last-standing stop this runs inside the link's own call.
      const settled = (link.current?.settle() ?? Promise.resolve()).then(dropLink);
      const p = cb.current;
      p.roundDone(round.round);
      p.onEnd('submitted');
      // The round's config carries any twist; the label is the room alone.
      const summary = summaryOf(r, cfg.seed, settings, end.raw, crypto.randomUUID(), new Date().toISOString(), end.log.cfg.params, { room: { id: roomId, round: round.round } });
      void saveRun(summary, end.log).catch(() => false);
      const bytes = encodeLog(end.log);
      const run: RoomRun = bytes === null ? 'forfeit' : { summary, logGz: await gzip(bytes) };
      await settled;
      const status = await submit(code, round, run, clock, () => cb.current.refresh());
      cb.current.onEnd(status);
    },
    [engineRef, flashlight, arcadeRound, round, roomId, code, clock, dropLink],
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
    // An arcade round's run takes this player's seat: their roster slot and the roster's size.
    const arcade = round.config.arcade ?? null;
    const slot = round.roster.indexOf(me);
    if (ended.current || round.seed === null || (arcade !== null && slot < 0)) {
      e.input.unlock();
      return;
    }
    const hud = elementsOrUnlock(e, { time, primary, secondary, cue });
    if (!hud) return;
    if (flashlight && stage.current) stage.current.dataset.sky = 'dark';
    // An arcade run always has the mask, drawn only while a blackout attack lasts.
    const k = flashlight || arcadeRound ? flashlightScale(runVerticalFov(settings)) : null;
    setFlashK(k);
    setRawMissing(!raw);
    const seat = arcade === null ? undefined : { slot, roster: round.roster.length };
    const cfg = roundRunConfig(round.config, round.seed, degPerCount(settings.cm360, activeMouse(settings).dpi), seat);
    started.current = true;
    setPlaying(true);
    setUnlocked(false);
    const offLost = e.input.onLockLost(() => setUnlocked(true));
    // An arcade run's live message carries its hp and ko, read from the run as the score changes; the
    // link reports a change of them between scores (lastScore is the score last given).
    let readArcade: (() => LiveArcade) | null = null;
    let lastScore: number | null = null;
    const session = startSession(cfg, raw, sessionDeps(e, hud), (end) => void finish(end, settings, cfg, runId, offLost), {
      startAt: goLocal,
      keepOnLockLoss: true,
      microClock: true,
      freshLock: true,
      // The solo pitch setting; an arcade run ignores it (its hits climb with the combo).
      pitch: settings.sound.pitchClimb ? 'streak' : null,
      onLive: (score: number) => {
        lastScore = score;
        if (readArcade === null) cb.current.onLive(score);
        else cb.current.onLive(score, readArcade());
      },
      ...(arcadeRound && {
        // The arcade HUD's meter, hp and combo, written by ref from the session's own frame loop.
        onFrame: () => hudFrame.current?.(),
        // The blackout attack shows the mask and darkens the sky for the HUD; its end puts both back.
        onBlackout: (on: boolean) => {
          flash.current?.style.setProperty('--flash-c', on ? '1' : String(FLASH_HIDDEN));
          if (on) {
            if (stage.current) stage.current.dataset.sky = 'dark';
          } else restoreSky(stage.current, settings);
        },
      }),
      ...(flashlight && {
        onStreak: (n: number) => {
          flash.current?.style.setProperty('--flash-c', String(comboScale(n)));
        },
      }),
    });
    e.running = session;
    const control = session.arcade;
    if (arcade !== null && control !== null) {
      const win = arcade.win;
      readArcade = () => liveArcadeOf(control.state, win);
      const made = new ArcadeLink({
        backend: linkBackend,
        roomId,
        round: round.round,
        me,
        roster: round.roster,
        win,
        durationMs: cfg.durationMs,
        control,
        // the knockout feed (the arcade HUD) reads it
        onOut: (out) => {
          outRef.current = out;
        },
        live: () => cb.current.arcadeLive(),
        onSelf: (a) => {
          if (lastScore !== null) cb.current.onLive(lastScore, a);
        },
      });
      link.current = made;
      setArcadeCtl(control);
      offAttack.current = cb.current.onAttack(() => void made.poll());
      made.start();
    }
    if (mode.e2e) window.__aimverRoom = { goLocal, targets: JSON.stringify(new Run(cfg).targets()), openedAt: performance.now() };
  }, [engineRef, round, flashlight, arcadeRound, setRawMissing, goLocal, finish, mode.e2e, me, roomId]);

  // Keys 1–4 pick the target mode while an arcade run plays (not during its recap), never in 1v1 (one
  // opponent), never with a modifier, a repeat or typing (as the reactions' keys).
  const arcadeKeys = playing && !runEnded && round.config.arcade !== undefined && round.roster.length > 2;
  useEffect(() => {
    if (!arcadeKeys) return;
    const onKey = (ev: KeyboardEvent) => {
      if (ev.repeat || ev.altKey || ev.ctrlKey || ev.metaKey || typingIn(ev.target)) return;
      const i = ['1', '2', '3', '4'].indexOf(ev.key);
      if (i >= 0) {
        link.current?.setMode(TARGET_MODES[i]);
        setTargetMode(TARGET_MODES[i]);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [arcadeKeys]);

  const kills = round.config.drill === 'clusters' ? ((round.config.params as { total?: number } | undefined)?.total ?? DEFAULT_PARAMS.clusters.total) : undefined;
  // nothing asks to lock in once the run has ended (an arcade run's arena stays for its recap)
  const asking = ready && !runEnded && (!playing || unlocked);

  return (
    <div data-testid="room-arena" className={knockedOut ? 'rm-ko' : undefined}>
      <Stage
        stage={stage}
        canvas={canvas}
        crosshair={crosshair}
        view={playing ? 'playing' : 'overlay'}
        rawMissing={rawMissing}
        lockNote={lockNote}
        debug={false}
        readDebug={noDebug}
        rKey={null}
        escKey={null}
        flashlight={playing ? flashK : null}
        flashlightRef={flash}
        flashlightHidden={arcadeRound}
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
        {playing && arcadeCtl !== null && round.config.arcade !== undefined && (
          <ArcadeHud
            control={arcadeCtl}
            roster={round.roster}
            me={round.roster.indexOf(me)}
            win={round.config.arcade.win}
            mode={targetMode}
            live={() => cb.current.live()}
            arcadeLive={() => cb.current.arcadeLive()}
            out={() => outRef.current}
            ended={runEnded}
            frameRef={hudFrame}
            onKo={() => setKnockedOut(true)}
          />
        )}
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
