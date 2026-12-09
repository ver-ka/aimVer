'use client';

import { useState, type ReactElement } from 'react';
import type { RoomJoinError } from '../../account/backend';
import { ROOM_MAX } from '../../rooms/constants';
import { roomSettingsText } from '../../rooms/label';
import type { RoomPeek, RoomState } from '../../rooms/state';
import { Button, ButtonLink } from '../components/Button';
import { DASH } from '../components/dash';
import { useAccount } from '../components/useAccount';
import { Lobby } from './Lobby';
import { memberRows } from './logic';
import { Members } from './Members';
import { useMute } from './Reactions';
import { RoomLost } from './RoomLost';
import { useRoom, type RoomHook } from './useRoom';

// The room page, for a code that parses. The room's hook is mounted here, once, for the page's life
// (a second mount would reset the reload rule and forfeit a round being played), and everything below
// gets what it needs as props.
//
// - Signed out (or with no handle): `sign in to join` only, no facts; the hook reads nothing then.
// - Another tab of this player has the room: `open in another tab` and `use here` only.
// - No room, or a banned player (as their profile is not found): the not-found block.
// - Outside (signed in, not joined; read once, as each read is a peek): the facts and `join`, or
//   `kicked`, or a refused join's `full`, `locked` or `busy`.
// - In: the lobby; the other phases are Task 14's (the settings and members until then).

export default function RoomClient({ code }: { code: string }): ReactElement {
  const account = useAccount();
  const room = useRoom(code);
  const [refused, setRefused] = useState<RoomJoinError | 'offline' | 'failed' | null>(null);
  const [joining, setJoining] = useState(false);
  const [muted, setMuted] = useMute();

  if (account.state === 'loading') return <Dim />;
  if (account.state === 'out' || account.state === 'claim' || account.state === 'off') return <SignIn />;
  if (room.otherTab) return <OtherTab onUse={() => room.useHere()} />;
  const read = room.read;
  if (read === 'loading') return <Dim />;
  if (read === 'banned' || refused === 'not_found' || refused === 'banned' || (typeof read === 'object' && read.kind === 'none')) return <RoomLost />;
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
  return <RoomRound state={state} room={room} me={room.me} muted={muted} />;
}

/**
 * A round, between rounds and over: Task 14 replaces this with the arena, the live standings and the
 * results. Until then, the settings and the members.
 */
function RoomRound({ state, room, me, muted }: { state: RoomState; room: RoomHook; me: string; muted: boolean }): ReactElement {
  const rows = memberRows(state, me, room.online, state.now, room.busUp);
  return (
    <main className="page rm" data-testid="room-round">
      <header className="rm-head">
        <h1 className="rm-code" data-testid="room-code">
          {state.code}
        </h1>
      </header>
      <p className="rm-settings" data-testid="room-settings">
        {roomSettingsText(state.settings)}
      </p>
      <Members rows={rows} reactions={room.reactions} muted={muted} controls={false} onKick={() => undefined} onHost={() => undefined} />
    </main>
  );
}

const REFUSED: Partial<Record<RoomJoinError | 'offline' | 'failed', string>> = { full: 'full', locked: 'locked', kicked: 'kicked' };

function Outside({ peek, kicked, refused, joining, onJoin }: { peek: RoomPeek; kicked: boolean; refused: RoomJoinError | 'offline' | 'failed' | null; joining: boolean; onJoin(): void }): ReactElement {
  const why = kicked ? 'kicked' : refused === null ? null : (REFUSED[refused] ?? 'busy');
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
          <span>{peek.phase}</span>
        </div>
        {why !== null ? (
          <span className="rm-refused" role="status">
            {why}
          </span>
        ) : (
          <Button kind="primary" disabled={joining} onClick={onJoin}>
            join
          </Button>
        )}
      </div>
    </main>
  );
}

function SignIn(): ReactElement {
  return (
    <main className="page rm rm-out" data-testid="room-signed-out">
      <div className="rm-peek">
        <ButtonLink kind="primary" href="/account">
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
