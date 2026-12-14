'use client';

import dynamic from 'next/dynamic';
import { useRouter } from 'next/navigation';
import { useCallback, useEffect, useRef, useState, type ReactElement } from 'react';
import type { RoomJoinError } from '../../account/backend';
import { ROOM_MAX } from '../../rooms/constants';
import { roomPhaseText, roomSettingsText } from '../../rooms/label';
import { LiveThrottle, liveIntervalMs, liveKey, type LiveArcade } from '../../rooms/live';
import type { RoomPeek, RoomRoundView, RoomState } from '../../rooms/state';
import { Button, ButtonLink } from '../components/Button';
import { DASH } from '../components/dash';
import { useAccount } from '../components/useAccount';
import { Lobby } from './Lobby';
import { LiveStandings } from './LiveStandings';
import { ARCADE_RECAP_MS, arenaShows, heldRound, holdsRecap, liveRows } from './logic';
import { Reactions, useMute } from './Reactions';
import type { ArenaEnd } from './RoomArena';
import { RoundResults } from './RoundResults';
import { RoomLost } from './RoomLost';
import { useRoom, type RoomHook } from './useRoom';

// The room page, for a code that parses. The room's hook is mounted here, once, for the page's life
// (a second mount would reset the reload rule and forfeit a round being played), and everything below
// gets what it needs as props.
//
// - Signed out (or with no handle): `sign in to join` only, no facts; the hook reads nothing then. The
//   link carries the room (`from`): a signed-out player comes back here after sign in, and after the
//   handle step too when the account is new. A signed-in player with no handle yet is shown the handle
//   form, which stays on the account page after the claim.
// - Another tab of this player has the room: `open in another tab` and `use here` only.
// - No room, or a banned player (as their profile is not found): the not-found block.
// - Outside (signed in, not joined; read once, as each read is a peek): the facts and `join`, a refused
//   join's `full`, `locked` or `busy` beside it until the next answer; or `kicked` alone (from the read
//   or a join refused `kicked`).
// - In: the lobby; a round (the arena, or the live standings to watch); between rounds and over, the results.

export default function RoomClient({ code }: { code: string }): ReactElement {
  const account = useAccount();
  const room = useRoom(code);
  const [refused, setRefused] = useState<RoomJoinError | 'offline' | 'failed' | null>(null);
  const [joining, setJoining] = useState(false);
  const [muted, setMuted] = useMute();
  // A member's page loads the arena's code ahead of the first round: the countdown is only ROUND_LEAD_MS long.
  const inRoom = typeof room.read === 'object' && room.read.kind === 'in';
  useEffect(() => {
    if (inRoom) void import('./RoomArena').catch(() => undefined);
  }, [inRoom]);
  // The last `in` state, kept so a read that decides nothing (too_fast, failed) never unmounts a round being played (heldRound).
  const [lastIn, setLastIn] = useState<RoomState | null>(null);
  const inState = typeof room.read === 'object' && room.read.kind === 'in' ? room.read.state : null;
  if (inState !== null && inState !== lastIn) setLastIn(inState);

  if (account.state === 'loading') return <Dim />;
  if (account.state === 'out' || account.state === 'claim' || account.state === 'off') return <SignIn code={code} />;
  if (room.otherTab) return <OtherTab onUse={() => room.useHere()} />;
  const read = room.read;
  if (read === 'loading') return <Dim />;
  if (read === 'banned' || refused === 'not_found' || refused === 'banned' || (typeof read === 'object' && read.kind === 'none')) return <RoomLost />;
  const held = room.me === null ? null : heldRound(read, lastIn);
  if (held !== null && room.me !== null) return <RoomRound state={held} room={room} me={room.me} muted={muted} setMuted={setMuted} />;
  if (read === 'failed' || read === 'too_fast' || room.me === null) return <Busy />;
  if (read.kind === 'outside') {
    const join = async () => {
      setJoining(true);
      const r = await room.join();
      setJoining(false);
      setRefused(r.ok ? null : r.error);
    };
    return <Outside peek={read.peek} kicked={read.kicked} refused={refused} joining={joining} onJoin={() => void join()} />;
  }
  const state = read.state;
  if (state.phase === 'lobby') {
    return (
      <Lobby
        state={state}
        me={room.me}
        online={room.online}
        busUp={room.busUp}
        clock={room.clock}
        reactions={room.reactions}
        muted={muted}
        setMuted={setMuted}
        act={room.act}
        refresh={room.refresh}
        sendReact={room.sendReact}
      />
    );
  }
  return <RoomRound state={state} room={room} me={room.me} muted={muted} setMuted={setMuted} />;
}

/** The round's arena, with three.js: loaded only once a round needs it, so the room page itself stays free of it. */
const RoomArena = dynamic(() => import('./RoomArena'), { ssr: false });

interface RoundProps {
  state: RoomState;
  room: RoomHook;
  me: string;
  muted: boolean;
  setMuted(on: boolean): void;
}

/** A round, between rounds and over: the arena or the live standings while a round runs; the results after. */
function RoomRound(p: RoundProps): ReactElement {
  const { state, room, me } = p;
  if (state.phase === 'round' && state.round !== null) return <RoundLive key={state.round.round} {...p} round={state.round} />;
  return (
    <RoundResults
      state={state}
      me={me}
      online={room.online}
      busUp={room.busUp}
      clock={room.clock}
      reactions={room.reactions}
      muted={p.muted}
      setMuted={p.setMuted}
      act={room.act}
      refresh={room.refresh}
      sendReact={room.sendReact}
    />
  );
}

/**
 * One open round (remounted per round). A roster player whose round has its seed, and whose tab has
 * neither forfeited it at load (the reload rule: `forfeited`) nor ended its run, plays it in the
 * arena (its HUD row carries the compact live place; nothing sits over the playfield); an arcade run's
 * arena stays ARCADE_RECAP_MS past its end, for its recap and `knocked out`. Everyone else sees the full standings, tagged
 * `watching`, or with this tab's `void` or `dnf`. The run's live score is kept here, off React state
 * (the frame loop writes it), sent through a LiveThrottle and read by the standings on their own timer.
 */
function RoundLive({ state, room, me, muted, setMuted, round }: RoundProps & { round: RoomRoundView }): ReactElement {
  const [ended, setEnded] = useState<ArenaEnd | null>(null);
  // An arcade run's arena stays ARCADE_RECAP_MS past the run's end (its recap, `knocked out`), then the standings.
  const arcade = round.config.arcade !== undefined;
  const [recap, setRecap] = useState(false);
  useEffect(() => {
    if (!recap) return;
    const t = setTimeout(() => setRecap(false), ARCADE_RECAP_MS);
    return () => clearTimeout(t);
  }, [recap]);
  const myScore = useRef<number | null>(null);
  // An arcade run's hp (knockout) and ko, sent with the score; a change of either is a change to send.
  const myArcade = useRef<LiveArcade | undefined>(undefined);
  const [throttle] = useState(() => new LiveThrottle<number | string>(liveIntervalMs(round.roster.length)));
  const { sendLive, roundDone, refresh } = room;
  const onRoster = round.roster.includes(me);
  const playing = arenaShows(onRoster && round.seed !== null && room.forfeited !== round.round, ended, recap);

  const onLive = useCallback(
    (score: number, arcade?: LiveArcade) => {
      myScore.current = score;
      myArcade.current = arcade;
      if (throttle.offer(liveKey(score, arcade), performance.now())) sendLive(score, arcade);
    },
    [throttle, sendLive],
  );
  // A score that changed inside the throttle's interval and then held still is sent on this timer, so the
  // others never sit on a stale value until the run's end (the frame loop calls onLive only on a change).
  useEffect(() => {
    if (!playing) return;
    const t = setInterval(() => {
      const s = myScore.current;
      if (s !== null && throttle.offer(liveKey(s, myArcade.current), performance.now())) sendLive(s, myArcade.current);
    }, liveIntervalMs(round.roster.length));
    return () => clearInterval(t);
  }, [playing, throttle, sendLive, round.roster.length]);
  const onEnd = useCallback(
    (status: ArenaEnd) => {
      // the run's last live score goes once at its end (the frame loop gave it just before)
      const s = myScore.current;
      if (status === 'submitted' && s !== null && throttle.last(liveKey(s, myArcade.current))) sendLive(s, myArcade.current);
      if (holdsRecap(status, arcade)) setRecap(true);
      setEnded(status);
    },
    [throttle, sendLive, arcade],
  );

  // What the live views read on their own timers, through a ref: their callbacks stay the same for the round,
  // so a live message re-renders neither the arena (memo) nor the standings list (memo).
  const src = useRef({ round, members: state.members, live: room.live, liveArcade: room.liveArcade, online: room.online, liveOff: room.liveOff });
  useEffect(() => {
    src.current = { round, members: state.members, live: room.live, liveArcade: room.liveArcade, online: room.online, liveOff: room.liveOff };
  });
  const read = useCallback(() => {
    const s = src.current;
    return liveRows(s.round, s.members, s.live, me, myScore.current, s.online);
  }, [me]);
  const liveNow = useCallback(() => ({ rows: read(), liveOff: src.current.liveOff }), [read]);
  // the arcade link's targeting reads the others' scores, hp and ko (src.current has them)
  const arcadeLive = useCallback(() => src.current, []);
  const drill = round.config.drill;

  if (playing) {
    return (
      <RoomArena
        code={state.code}
        roomId={state.id}
        round={round}
        me={me}
        clock={room.clock}
        onLive={onLive}
        onEnd={onEnd}
        roundDone={roundDone}
        refresh={refresh}
        live={liveNow}
        arcadeLive={arcadeLive}
        onAttack={room.onAttack}
      />
    );
  }
  const tag = !onRoster || room.forfeited === round.round ? 'watching' : ended === 'dnf' || ended === 'void' ? ended : null;
  return (
    <main className="page rm" data-testid="room-watch">
      <header className="rm-head">
        <h1 className="rm-code" data-testid="room-code">
          {state.code}
        </h1>
        <p className="rm-settings" data-testid="room-settings">
          {roomSettingsText(state.settings)}
        </p>
        {tag !== null && (
          <span className="rm-tag rm-flags" data-testid="watch-tag">
            {tag}
          </span>
        )}
      </header>
      <LiveStandings read={read} liveOff={room.liveOff} drill={drill} />
      <div className="rm-own">
        <LeaveButton act={room.act} />
      </div>
      <Reactions onReact={room.sendReact} muted={muted} setMuted={setMuted} keys disabled={!room.busUp} />
    </main>
  );
}

/** `leave` for the watch view: as the lobby's, back to the list once left (or gone already). */
function LeaveButton({ act }: { act: RoomHook['act'] }): ReactElement {
  const router = useRouter();
  const [note, setNote] = useState<string | null>(null);
  const leave = async () => {
    const r = await act({ kind: 'leave' });
    if (r.ok || r.error === 'not_member') router.push('/rooms');
    else setNote('busy');
  };
  return (
    <>
      <Button onClick={() => void leave()}>leave</Button>
      {note !== null && (
        <span className="rm-note" role="status">
          {note}
        </span>
      )}
    </>
  );
}

const REFUSED: Partial<Record<RoomJoinError | 'offline' | 'failed', string>> = { full: 'full', locked: 'locked' };

function Outside({ peek, kicked, refused, joining, onJoin }: { peek: RoomPeek; kicked: boolean; refused: RoomJoinError | 'offline' | 'failed' | null; joining: boolean; onJoin(): void }): ReactElement {
  // a refused join (full, locked, busy for offline or failed) is a note beside `join`, never instead of it;
  // a kick, from the read or a join refused `kicked`, is final and replaces `join`.
  // A room locked when read says so among its facts; `join` stays, since the page reads a visitor once and
  // the host may unlock meanwhile (the server decides on the join).
  const why = refused === null ? null : (REFUSED[refused] ?? 'busy');
  const out = kicked || refused === 'kicked';
  return (
    <main className="page rm rm-out" data-testid="room-outside">
      <div className="rm-peek">
        <h1 className="rm-code" data-testid="room-code">
          {peek.code}
        </h1>
        <p className="rm-settings" data-testid="room-settings">
          {roomSettingsText(peek.settings)}
        </p>
        <div className="rm-facts">
          <span>
            {peek.players} / {ROOM_MAX}
          </span>
          <span>{roomPhaseText(peek.phase)}</span>
          {peek.locked && (
            <span className="rm-locked" data-testid="room-locked">
              locked
            </span>
          )}
        </div>
        {out ? (
          <span className="rm-refused" role="status">
            kicked
          </span>
        ) : (
          <div className="rm-join">
            <Button kind="primary" disabled={joining} onClick={onJoin}>
              join
            </Button>
            {why !== null && (
              <span className="rm-refused" role="status">
                {why}
              </span>
            )}
          </div>
        )}
      </div>
    </main>
  );
}

/** The room's sign-in link, as the navbar's `from`: back to this room after sign in, and after the handle step for a new account signed in through it. */
export const roomSignInHref = (code: string): string => `/account?from=${encodeURIComponent(`/room/${code}`)}`;

function SignIn({ code }: { code: string }): ReactElement {
  return (
    <main className="page rm rm-out" data-testid="room-signed-out">
      <div className="rm-peek">
        <ButtonLink kind="primary" href={roomSignInHref(code)}>
          sign in to join
        </ButtonLink>
      </div>
    </main>
  );
}

function OtherTab({ onUse }: { onUse(): void }): ReactElement {
  return (
    <main className="page rm rm-out" data-testid="room-other-tab">
      <div className="rm-peek">
        <p className="rm-state-line">open in another tab</p>
        <Button kind="primary" onClick={onUse}>
          use here
        </Button>
      </div>
    </main>
  );
}

function Busy(): ReactElement {
  return (
    <main className="page rm rm-out">
      <div className="rm-peek">
        <p className="rm-state-line">busy</p>
      </div>
    </main>
  );
}

function Dim(): ReactElement {
  return (
    <main className="page rm rm-out">
      <div className="rm-peek">
        <span className="rm-dim">{DASH}</span>
      </div>
    </main>
  );
}
