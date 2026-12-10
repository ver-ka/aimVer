'use client';

import { useRouter } from 'next/navigation';
import { useEffect, useState, type ReactElement } from 'react';
import type { Res } from '../../account/backend';
import { loadBackend } from '../../account/client';
import { formatScore } from '../../game/setup';
import type { ClockSync } from '../../rooms/clock';
import { roomSettingsText } from '../../rooms/label';
import type { Reaction } from '../../rooms/live';
import type { RoomAction, RoomActError, RoomState } from '../../rooms/state';
import { Avatar } from '../components/Avatar';
import { Button } from '../components/Button';
import { DASH } from '../components/dash';
import { hostButtons, memberRows, resultsView } from './logic';
import { Members } from './Members';
import { Reactions } from './Reactions';

// Between rounds and once a match is over: the match standings first (a first-to-3 match: leader on
// top, wins and points, and the history strip of its rounds with each winner), then the latest
// round's rows by place (place, avatar, handle, score, accuracy, hits, points, a `void` or `dnf` tag),
// the viewer's rows marked. The host's buttons come from hostButtons on the corrected clock, ticked
// once a second (present moves with time alone): `next round`, `end match` between rounds whoever is
// present (owner), `rematch` once over. Then `leave`, the members and reactions. No share: the room's link is the share.

export interface RoundResultsProps {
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

export function RoundResults(p: RoundResultsProps): ReactElement {
  const { state, me } = p;
  const router = useRouter();
  const now = p.clock.now(useTick());
  const [note, setNote] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const host = state.host === me;
  const view = resultsView(state, me);
  const buttons = hostButtons(state, p.online, now, p.busUp);
  const drill = state.round?.config.drill ?? 'gridshot';
  const ft3 = state.settings.match === 'ft3';
  const winners = new Set(view.winners);

  /** A refused host call shows `busy` and reads once (the page may have missed a change). */
  const refused = (ok: boolean) => {
    setNote(ok ? null : 'busy');
    if (!ok) p.refresh();
  };

  const next = async () => {
    setBusy(true);
    const b = await loadBackend().catch(() => null);
    const r = b ? await b.roomStart(state.code, false) : null;
    setBusy(false);
    refused(r !== null && r.ok);
  };

  const newMatch = async () => {
    setBusy(true);
    const r = await p.act({ kind: 'new_match' });
    setBusy(false);
    // not_found and not_member are the hook's to show
    refused(r.ok || r.error === 'not_found' || r.error === 'not_member');
  };

  const leave = async () => {
    const r = await p.act({ kind: 'leave' });
    if (r.ok || r.error === 'not_member') router.push('/rooms');
    else setNote('busy');
  };

  return (
    <main className="page rm" data-testid="room-results">
      <header className="rm-head">
        <h1 className="rm-code" data-testid="room-code">
          {state.code}
        </h1>
        <p className="rm-settings" data-testid="room-settings">
          {roomSettingsText(state.settings)}
        </p>
      </header>
      <div className="rm-body">
        <section className="rm-main">
          {ft3 && (
            <>
              <table className="rm-table rm-standings" data-testid="standings">
                <thead>
                  <tr>
                    <th aria-label="place" />
                    <th aria-label="player" />
                    <th>wins</th>
                    <th>points</th>
                  </tr>
                </thead>
                <tbody>
                  {view.standings.map((s, i) => (
                    <tr key={s.userId} data-testid="standing" data-me={s.me ? '' : undefined} data-winner={winners.has(s.userId) ? '' : undefined}>
                      <td className="rm-num">{i + 1}</td>
                      <td>
                        <span className="rm-res-who">
                          <Avatar handle={s.handle} url={s.avatarUrl} size={24} />
                          <span className="rm-handle" data-player>
                            {s.handle}
                          </span>
                        </span>
                      </td>
                      <td className="rm-num" data-testid="standing-wins">
                        {s.wins}
                      </td>
                      <td className="rm-num" data-testid="standing-points">
                        {s.points}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
              <ol className="rm-history" data-testid="history">
                {view.history.map((h) => (
                  <li key={h.round} className="rm-hist">
                    round {h.round} ·{' '}
                    {h.winner === null ? (
                      DASH
                    ) : (
                      <span className="rm-handle" data-player>
                        {h.winner}
                      </span>
                    )}
                  </li>
                ))}
              </ol>
            </>
          )}
          <table className="rm-table rm-rows" data-testid="round-rows">
            <thead>
              <tr>
                <th aria-label="place" />
                <th aria-label="player" />
                <th>score</th>
                <th>acc</th>
                <th>hits</th>
                <th>points</th>
                <th aria-label="status" />
              </tr>
            </thead>
            <tbody>
              {view.round.map((r) => (
                <tr key={r.userId} data-testid="result-row" data-me={r.userId === me ? '' : undefined} data-user={r.userId}>
                  <td className="rm-num" data-testid="result-place">
                    {r.place}
                  </td>
                  <td>
                    <span className="rm-res-who">
                      <Avatar handle={r.handle} url={r.avatarUrl} size={24} />
                      <span className="rm-handle" data-player>
                        {r.handle}
                      </span>
                    </span>
                  </td>
                  <td className="rm-num" data-testid="result-score">
                    {r.status === 'ok' ? formatScore(drill, r.score) : DASH}
                  </td>
                  <td className="rm-num">{r.status !== 'ok' || drill === 'tracking' ? DASH : `${(r.accuracy * 100).toFixed(1)}%`}</td>
                  <td className="rm-num">{r.status === 'ok' ? r.hits : DASH}</td>
                  <td className="rm-num" data-testid="result-points">
                    {r.points}
                  </td>
                  <td>
                    {r.status !== 'ok' && (
                      <span className="rm-res-tag" data-testid="result-tag">
                        {r.status}
                      </span>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          <div className="rm-own">
            {host && buttons.next && (
              <Button kind="primary" disabled={busy} onClick={() => void next()}>
                next round
              </Button>
            )}
            {host && buttons.rematch && (
              <Button kind="primary" disabled={busy} onClick={() => void newMatch()}>
                rematch
              </Button>
            )}
            {host && buttons.endMatch && (
              <Button disabled={busy} onClick={() => void newMatch()}>
                end match
              </Button>
            )}
            <Button onClick={() => void leave()}>leave</Button>
          </div>
          {note !== null && (
            <span className="rm-note" role="status">
              {note}
            </span>
          )}
        </section>
        <aside className="rm-side">
          <Members rows={memberRows(state, me, p.online, now, p.busUp)} reactions={p.reactions} muted={p.muted} controls={false} states={false} onKick={() => undefined} onHost={() => undefined} />
          <Reactions onReact={p.sendReact} muted={p.muted} setMuted={p.setMuted} keys disabled={!p.busUp} />
        </aside>
      </div>
    </main>
  );
}
