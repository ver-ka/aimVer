'use client';

import Link from 'next/link';
import { useEffect, useState, type ReactElement } from 'react';
import type { BestRow } from '../../account/backend';
import type { Board } from '../../account/boards';
import { listRuns } from '../../store';
import { onLocal } from '../../sync/hooks';
import { topPlacements, weekStats, type WeekStats } from '../home/week';
import { boardHref } from '../leaderboards/logic';
import { runLabel } from '../play/result/stats';
import { playedLabel } from '../u/logic';
import { useAccount } from './useAccount';

/** A dim label over a number: a dash until the history is read, dim while it is nothing. */
function Num({ label, value, none, testId, className }: { label: string; value: string; none: boolean; testId: string; className?: string }): ReactElement {
  return (
    <div className={className ? `wk-num ${className}` : 'wk-num'}>
      <span className="wk-label">{label}</span>
      <b className={none ? 'wk-none' : undefined} data-testid={testId}>
        {value}
      </b>
    </div>
  );
}

/** A board as boardLabel gives it, `gridshot 30 s`, the length kept whole where a narrow column wraps it. */
function placeLabel(b: Board): string {
  return `${b.drill} ${runLabel(b.drill, b.durationMs).replace(' ', '\u00a0')}`;
}

/**
 * The home page's "this week", signed in only: runs, time, drills and days played this UTC week and
 * the new bests set in it, from the local history at once (read again when the sync engine has pulled
 * rows in or a run is saved), then the best placements from `rows` (useBestRows) when they arrive.
 */
export function WeekStrip({ rows }: { rows: readonly BestRow[] | null }): ReactElement | null {
  const account = useAccount();
  const signedIn = account.state === 'in' || account.state === 'claim' || account.state === 'offline';
  const [stats, setStats] = useState<WeekStats | null>(null);
  const [reads, setReads] = useState(0);

  useEffect(() => {
    if (!signedIn) return;
    return onLocal((c) => (c.kind === 'pulled' || c.kind === 'run' || c.kind === 'playlist') && setReads((n) => n + 1));
  }, [signedIn]);

  useEffect(() => {
    if (!signedIn) return;
    let alive = true;
    listRuns()
      .then((runs) => alive && setStats(weekStats(runs, Date.now())))
      .catch(() => undefined); // the numbers keep their dashes
    return () => {
      alive = false;
    };
  }, [signedIn, reads]);

  if (!signedIn) return null;
  const n = (v: number | undefined) => (v === undefined ? '–' : String(v));
  const none = !stats || stats.runs === 0;
  const places = rows ? topPlacements(rows) : [];
  return (
    <section className="wk" data-testid="week" aria-labelledby="wk-h">
      <h2 className="wk-h" id="wk-h">
        this week
      </h2>
      <div className="wk-nums">
        <Num label="runs" value={n(stats?.runs)} none={none} testId="week-runs" />
        <Num label="time" value={stats ? playedLabel(stats.playedMs) : '–'} none={none} testId="week-time" />
        <Num label="drills" value={n(stats?.drills)} none={none} testId="week-drills" />
        <Num label="days" value={n(stats?.days)} none={none} testId="week-days" />
        {stats !== null && stats.newBests > 0 && <Num label="new bests" value={String(stats.newBests)} none={false} testId="week-bests" className="wk-pb" />}
      </div>
      {places.length > 0 && (
        <ol className="wk-places" data-testid="week-places" aria-label="placements">
          {places.map((p) => (
            <li key={`${p.board.drill}:${p.board.durationMs}`}>
              <Link href={boardHref(p.board, 'all')} data-testid="week-place">
                <b className={p.rank <= 3 ? `rk-${p.rank}` : undefined}>#{p.rank}</b> <span className="wk-label">{placeLabel(p.board)}</span>
              </Link>
            </li>
          ))}
        </ol>
      )}
    </section>
  );
}
