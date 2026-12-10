'use client';

import { useCallback, useEffect, useRef, useState, type CSSProperties, type ReactElement } from 'react';
import { formatScoreFigure } from '../../game/setup';
import { LIVE_DOM_MS } from '../../rooms/constants';
import type { DrillId } from '../../sim';
import { Avatar } from '../components/Avatar';
import { Button } from '../components/Button';
import { LiveBatch, sameRows, scoreParts } from './live';
import type { LiveRow } from './logic';

// The live standings: the round's roster by live score (liveRows), place, avatar, handle and score,
// the viewer's row marked with its gap to the leader, `disconnected` for a player out of presence and
// `live off` while the bus is down. A DOM list beside the canvas: its rows are read through `read`
// and written at most every LIVE_DOM_MS, only when they changed (LiveBatch), on its own timer, never
// from the frame loop; a score eases up to its new value in CSS (two integer counters).
// Beside one's own run (`side`), a per-viewer `live standings` toggle hides it (remembered on this device).

export const LIVE_KEY = 'aimver.room.live';

function readShown(): boolean {
  try {
    return localStorage.getItem(LIVE_KEY) !== '0';
  } catch {
    return true;
  }
}

export interface LiveStandingsProps {
  /** The rows as they stand now; called on the sidebar's own timer. */
  read(): LiveRow[];
  liveOff: boolean;
  drill: DrillId;
  /** Beside the viewer's own run: over the arena's right edge, with the `live standings` toggle. Else full width. */
  side?: boolean;
}

export function LiveStandings({ read, liveOff, drill, side = false }: LiveStandingsProps): ReactElement {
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

  const [shown, setShown] = useState(readShown);
  const toggle = useCallback(() => {
    const on = !shown;
    setShown(on);
    try {
      localStorage.setItem(LIVE_KEY, on ? '1' : '0');
    } catch {
      // no storage: kept for this page only
    }
  }, [shown]);
  const open = !side || shown;

  return (
    <section className={side ? 'rm-live side' : 'rm-live'} data-testid="live">
      <header className="rm-live-head">
        {side ? (
          <Button className="rm-toggle" aria-pressed={shown} onClick={toggle}>
            live standings
          </Button>
        ) : (
          <h2 className="rm-live-h">live standings</h2>
        )}
        {liveOff && (
          <span className="rm-tag" data-testid="live-off">
            live off
          </span>
        )}
      </header>
      {open && (
        <ol className="rm-live-rows">
          {rows.map((r) => (
            <LiveRowView key={r.userId} row={r} drill={drill} />
          ))}
        </ol>
      )}
    </section>
  );
}

function LiveRowView({ row, drill }: { row: LiveRow; drill: DrillId }): ReactElement {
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
        <span className="rm-live-num" style={ease} data-digits={parts.digits} aria-hidden="true" />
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
}
