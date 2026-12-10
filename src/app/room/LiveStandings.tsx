'use client';

import { memo, useEffect, useRef, useState, type CSSProperties, type ReactElement } from 'react';
import { formatScoreFigure } from '../../game/setup';
import { LIVE_DOM_MS } from '../../rooms/constants';
import type { DrillId } from '../../sim';
import { Avatar } from '../components/Avatar';
import { LiveBatch, sameRows, scoreEases, scoreParts } from './live';
import type { LiveRow } from './logic';

// The full live standings, for a member who is not playing the round (watching, finished, forfeited,
// or not on the roster): the round's roster by live score (liveRows), place, avatar, handle and score,
// the viewer's row marked with its gap to the leader, `disconnected` for a player out of presence and
// `live off` while the bus is down. During one's own run nothing sits over the arena: the HUD's row
// carries the compact live place instead (RoomArena). The rows are read through `read` on the list's
// own timer and written at most every LIVE_DOM_MS, only when they changed (LiveBatch); a whole score
// eases up to its new value in CSS (an integer counter). A score with decimals is two counters that
// would ease apart (1.95 to 2.05 passing 1.50 or 2.90), so it is shown without easing.

export interface LiveStandingsProps {
  /** The rows as they stand now; called on the list's own timer. */
  read(): LiveRow[];
  liveOff: boolean;
  drill: DrillId;
}

function LiveStandingsView({ read, liveOff, drill }: LiveStandingsProps): ReactElement {
  const [batch] = useState(() => new LiveBatch<LiveRow[]>(sameRows));
  const [rows, setRows] = useState<LiveRow[]>(() => batch.take(read(), performance.now()) ?? []);
  const readRef = useRef(read);
  useEffect(() => {
    readRef.current = read;
  });
  useEffect(() => {
    const t = setInterval(() => {
      const next = batch.take(readRef.current(), performance.now());
      if (next !== null) setRows(next);
    }, LIVE_DOM_MS);
    return () => clearInterval(t);
  }, [batch]);

  return (
    <section className="rm-live" data-testid="live">
      <header className="rm-live-head">
        <h2 className="rm-live-h">live standings</h2>
        {liveOff && (
          <span className="rm-tag" data-testid="live-off">
            live off
          </span>
        )}
      </header>
      <ol className="rm-live-rows">
        {rows.map((r) => (
          <LiveRowView key={r.userId} row={r} drill={drill} />
        ))}
      </ol>
    </section>
  );
}

/** Re-rendered only when `read` (stable), `liveOff` or the drill change; its rows move on its own timer. */
export const LiveStandings = memo(LiveStandingsView);

const LiveRowView = memo(function LiveRowView({ row, drill }: { row: LiveRow; drill: DrillId }): ReactElement {
  const parts = scoreParts(drill, row.score);
  const ease = { '--rm-w': parts.whole, '--rm-f': parts.frac ?? 0 } as CSSProperties;
  return (
    <li className="rm-live-row" data-testid="live-row" data-me={row.me ? '' : undefined} data-user={row.userId}>
      <span className="rm-live-place">{row.place}</span>
      <Avatar handle={row.handle} url={row.avatarUrl} size={24} />
      <span className="rm-live-who">
        <span className="rm-handle" data-player>
          {row.handle}
        </span>
        {row.disconnected && <span className="rm-live-tag">disconnected</span>}
      </span>
      <span className="rm-live-score">
        <span className={scoreEases(parts) ? 'rm-live-num' : 'rm-live-num flat'} style={ease} data-digits={parts.digits} aria-hidden="true" />
        <span className="sr-only" data-testid="live-score">
          {formatScoreFigure(drill, row.score)}
        </span>
        {row.gap !== null && (
          <span className="rm-live-gap" data-testid="live-gap">
            {row.gap}
          </span>
        )}
      </span>
    </li>
  );
});
