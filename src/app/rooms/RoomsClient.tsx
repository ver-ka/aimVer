'use client';

import { useRouter } from 'next/navigation';
import { useEffect, useState, type FormEvent, type ReactElement } from 'react';
import type { RoomPeek } from '../../rooms/state';
import { loadBackend } from '../../account/client';
import { parseRoomCode, ROOM_CODE_LENGTH } from '../../rooms/code';
import { ROOM_MAX } from '../../rooms/constants';
import { roomSettingsText } from '../../rooms/label';
import { DEFAULT_ROOM_SETTINGS } from '../../rooms/settings';
import { Button, ButtonLink } from '../components/Button';
import { DASH } from '../components/dash';
import { useAccount } from '../components/useAccount';

// The rooms list: `make a room` (signed in with a handle; `sign in to join` otherwise), `join by code`,
// and the open public rooms, read once as the page opens (no session needed to read them).

/** A refused create's words: the one sentence for a full server, `busy` for the rest. */
const createNote = (error: string): string => (error === 'busy' ? 'rooms are full, try again soon' : 'busy');

export function RoomsClient(): ReactElement {
  const account = useAccount();
  const router = useRouter();
  const [list, setList] = useState<RoomPeek[] | 'loading' | 'failed'>('loading');
  const [note, setNote] = useState<string | null>(null);
  const [making, setMaking] = useState(false);
  const [typed, setTyped] = useState('');
  const typedCode = parseRoomCode(typed);

  useEffect(() => {
    let alive = true;
    void loadBackend()
      .then((b) => (b ? b.roomsPublic() : null))
      .catch(() => null)
      .then((r) => alive && setList(r !== null && r.ok ? r.data : 'failed'));
    return () => {
      alive = false;
    };
  }, []);

  const make = async () => {
    setMaking(true);
    setNote(null);
    try {
      const b = await loadBackend();
      const r = b ? await b.roomCreate(DEFAULT_ROOM_SETTINGS) : null;
      if (r !== null && r.ok) return router.push(`/room/${r.data.code}`);
      if (r !== null && !r.ok && r.error === 'have_room') return router.push(`/room/${r.code}`);
      setNote(createNote(r === null ? 'failed' : r.error));
      setMaking(false);
    } catch {
      setNote('busy');
      setMaking(false);
    }
  };

  const joinTyped = (e: FormEvent) => {
    e.preventDefault();
    if (typedCode !== null) router.push(`/room/${typedCode}`);
  };

  const canMake = account.state === 'in' || account.state === 'offline';
  return (
    <main className="page rms" data-testid="rooms">
      <header className="rms-head">
        <h1 className="rms-title">rooms</h1>
        <div className="rms-make">
          {canMake ? (
            <Button kind="primary" onClick={() => void make()} disabled={making}>
              make a room
            </Button>
          ) : account.state === 'loading' ? null : (
            <ButtonLink kind="primary" href="/account">
              sign in to join
            </ButtonLink>
          )}
          {note !== null && (
            <span className="rms-note" role="status">
              {note}
            </span>
          )}
        </div>
      </header>
      <section className="rms-sec">
        <h2 className="rms-h">join by code</h2>
        <form className="rms-join" onSubmit={joinTyped}>
          <input
            className="rms-code"
            type="text"
            aria-label="code"
            placeholder="code"
            maxLength={ROOM_CODE_LENGTH}
            autoComplete="off"
            spellCheck={false}
            value={typed}
            onChange={(e) => setTyped(e.target.value.toUpperCase())}
          />
          <Button type="submit" disabled={typedCode === null}>
            join
          </Button>
        </form>
      </section>
      <section className="rms-sec">
        <h2 className="rms-h">public</h2>
        {list === 'loading' || list === 'failed' ? (
          <span className="rms-dim">{DASH}</span>
        ) : list.length === 0 ? (
          <p className="rms-none">no public rooms</p>
        ) : (
          <ul className="rms-list">
            {list.map((r) => (
              <li key={r.code} className="rms-row" data-testid="room-row">
                <span className="rms-set">{roomSettingsText(r.settings)}</span>
                <span className="rms-n">
                  {r.players} / {ROOM_MAX}
                </span>
                <span className="rms-phase">{r.phase}</span>
                <ButtonLink href={`/room/${r.code}`}>join</ButtonLink>
              </li>
            ))}
          </ul>
        )}
      </section>
    </main>
  );
}
