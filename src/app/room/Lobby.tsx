'use client';

import { useRouter } from 'next/navigation';
import { useEffect, useState, type ReactElement } from 'react';
import type { Res } from '../../account/backend';
import { loadBackend } from '../../account/client';
import type { ClockSync } from '../../rooms/clock';
import { roomSettingsText } from '../../rooms/label';
import type { Reaction } from '../../rooms/live';
import type { RoomAction, RoomActError, RoomState } from '../../rooms/state';
import { Button, IconButton } from '../components/Button';
import { CheckIcon, CopyIcon } from '../components/icons';
import { memberRows, startRule } from './logic';
import { Members } from './Members';
import { Reactions } from './Reactions';
import { SettingsPicker } from './SettingsPicker';

// The lobby: the code with `copy link`, public / private and lock (host), the settings (the picker for
// the host), the members, the player's own ready / watching / leave, the host's start, and reactions.
// Present (the dots, the start rule) moves with time alone (a member going stale), so a light ticker
// re-renders it once a second on the corrected clock. One pending flag covers the host's row calls
// (`kick`, `make host`): set while one is in flight and until HOST_SETTLE_MS after the list next renders,
// so a double click cannot land on the row that moved up under the cursor.

/** After a host row call answers, its buttons stay disabled until this long after the next list. */
export const HOST_SETTLE_MS = 300;
/** The release when no new list comes after a host row call (its read failed). */
const HOST_SETTLE_MAX_MS = 3000;

export interface LobbyProps {
  state: RoomState;
  me: string;
  online: ReadonlySet<string>;
  busUp: boolean;
  clock: ClockSync;
  reactions: ReadonlyMap<string, { r: Reaction; at: number }>;
  muted: boolean;
  setMuted(on: boolean): void;
  act(a: RoomAction): Promise<Res<null, RoomActError>>;
  refresh(): void;
  sendReact(r: Reaction): void;
}

/** The local clock, ticked once a second. */
function useTick(): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, []);
  return now;
}

const RULES: readonly string[] = [
  'streaks charge your meter. fill it to send an attack.',
  'attacks land after 3 s: fill your meter first to block one.',
  'gold targets give a power-up.  1–4 picks who you attack.',
  'misses and attacks cost health. last one standing wins.',
];

function ArcadeRules({ win }: { win: 'score' | 'knockout' }): ReactElement {
  return (
    <div className="rm-rules" data-testid="arcade-rules">
      <p className="rm-rules-head">{win === 'knockout' ? 'arcade · knockout' : 'arcade · score race'}</p>
      {(win === 'knockout' ? RULES : RULES.slice(0, 3)).map((line) => (
        <p key={line}>{line}</p>
      ))}
    </div>
  );
}

export function Lobby(p: LobbyProps): ReactElement {
  const { state, me } = p;
  const router = useRouter();
  const local = useTick();
  const now = p.clock.now(local);
  const [note, setNote] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const [starting, setStarting] = useState(false);
  // 'call': a host row call in flight; 'settle': answered, waiting for the next list; then HOST_SETTLE_MS
  const [pending, setPending] = useState<{ phase: 'call' | 'settle'; list: RoomState } | null>(null);
  useEffect(() => {
    if (pending === null || pending.phase !== 'settle') return;
    // the list rendered again (a read answered), or the read never came: release HOST_SETTLE_MS after
    const t = setTimeout(() => setPending(null), pending.list !== state ? HOST_SETTLE_MS : HOST_SETTLE_MAX_MS);
    return () => clearTimeout(t);
  }, [pending, state]);
  const host = state.host === me;
  const rows = memberRows(state, me, p.online, now, p.busUp);
  const mine = rows.find((r) => r.me);
  const rule = startRule(state, p.online, now, p.busUp);

  const act = async (a: RoomAction) => {
    const r = await p.act(a);
    // not_found: the hook shows the room gone; not_member: it reads, and shows left or kicked
    const handled = r.ok || r.error === 'not_found' || r.error === 'not_member';
    setNote(handled ? null : 'busy');
    // any other refusal (not_host: the host moved and its nudge was missed; busy): read once, so the page drops controls it no longer has
    if (!handled) p.refresh();
    return r;
  };

  const hostCall = async (a: RoomAction) => {
    if (pending !== null) return;
    setPending({ phase: 'call', list: state });
    await act(a);
    setPending({ phase: 'settle', list: state });
  };

  const start = async (force: boolean) => {
    setStarting(true);
    const b = await loadBackend().catch(() => null);
    const r = b ? await b.roomStart(state.code, force) : null;
    setStarting(false);
    // a refusal (not_ready, need_2, busy, …) reads busy; either way read once, to catch up with what the server sees
    setNote(r !== null && r.ok ? null : 'busy');
    p.refresh();
  };

  const copy = () => {
    void navigator.clipboard
      ?.writeText(location.href)
      .then(() => {
        setCopied(true);
        setTimeout(() => setCopied(false), 1500);
      })
      .catch(() => undefined);
  };

  const leave = async () => {
    const r = await p.act({ kind: 'leave' });
    // gone already (not_member) counts as left; any other refusal stays, still a member
    if (r.ok || r.error === 'not_member') router.push('/rooms');
    else setNote('busy');
  };

  return (
    <main className="page rm" data-testid="lobby">
      <header className="rm-head">
        <h1 className="rm-code" data-testid="room-code">
          {state.code}
        </h1>
        <IconButton label="copy link" icon={copied ? <CheckIcon /> : <CopyIcon />} onClick={copy} />
        <div className="rm-flags">
          {host ? (
            <>
              <div className="seg" role="group" aria-label="visibility">
                <button type="button" aria-pressed={state.public} onClick={() => !state.public && void act({ kind: 'public', on: true })}>
                  public
                </button>
                <button type="button" aria-pressed={!state.public} onClick={() => state.public && void act({ kind: 'public', on: false })}>
                  private
                </button>
              </div>
              <Button className="rm-toggle" aria-pressed={state.locked} onClick={() => void act({ kind: 'lock', on: !state.locked })}>
                lock
              </Button>
            </>
          ) : (
            <>
              <span className="rm-tag">{state.public ? 'public' : 'private'}</span>
              {state.locked && <span className="rm-tag">locked</span>}
            </>
          )}
        </div>
      </header>
      <div className="rm-body">
        <section className="rm-main">
          <p className="rm-settings" data-testid="room-settings">
            {roomSettingsText(state.settings)}
          </p>
          {state.settings.arcade && <ArcadeRules win={state.settings.arcade.win} />}
          {host && <SettingsPicker state={state} refresh={p.refresh} />}
          <div className="rm-own">
            <Button className="rm-toggle" aria-pressed={mine?.ready ?? false} disabled={mine?.watching ?? false} onClick={() => void act({ kind: 'ready', on: !(mine?.ready ?? false) })}>
              ready
            </Button>
            <Button className="rm-toggle" aria-pressed={mine?.watching ?? false} onClick={() => void act({ kind: 'watch', on: !(mine?.watching ?? false) })}>
              watching
            </Button>
            <Button onClick={() => void leave()}>leave</Button>
          </div>
          {host && (
            <div className="rm-start">
              <Button kind="primary" disabled={!rule.start || starting} onClick={() => void start(false)}>
                start
              </Button>
              {rule.anyway && (
                <Button disabled={starting} onClick={() => void start(true)}>
                  start anyway
                </Button>
              )}
            </div>
          )}
          {note !== null && (
            <span className="rm-note" role="status">
              {note}
            </span>
          )}
        </section>
        <aside className="rm-side">
          <Members
            rows={rows}
            reactions={p.reactions}
            muted={p.muted}
            controls={host}
            pending={pending !== null}
            onKick={(userId) => void hostCall({ kind: 'kick', userId })}
            onHost={(userId) => void hostCall({ kind: 'host', userId })}
          />
          <Reactions onReact={p.sendReact} muted={p.muted} setMuted={p.setMuted} keys disabled={!p.busUp} />
        </aside>
      </div>
    </main>
  );
}
