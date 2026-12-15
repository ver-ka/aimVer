'use client';

import Link from 'next/link';
import { useEffect, useMemo, useState, type ReactElement } from 'react';
import type { BestRow } from '../../account/backend';
import type { Board } from '../../account/boards';
import type { RunSummary } from '../../store';
import { drillName } from '../copy';
import { nextWeekStart, topPlacements, weekStats } from '../home/week';
import { boardHref } from '../leaderboards/logic';
import { runLabel } from '../play/result/stats';
import { playedLabel } from '../u/logic';
import { allSynced } from '../../sync/db';
import { useAccount, useSessionKnown } from './useAccount';
import { DASH } from './dash';

/** A dim label over a number: a dash until the history is read (hidden from screen readers), dim while it is nothing. */
function Num({ label, value, none, testId, className }: { label: string; value: string | null; none: boolean; testId: string; className?: string }): ReactElement {
  return (
    <div className={className ? `wk-num ${className}` : 'wk-num'}>
      <span className="wk-label">{label}</span>
      <b className={none ? 'wk-none' : undefined} data-testid={testId} aria-hidden={value === null || undefined}>
        {value ?? DASH}
      </b>
    </div>
  );
}

/** A board as boardName gives it, `gridshot 30 s`, the length kept whole where a narrow column wraps it. */
function placeLabel(b: Board): string {
  return `${drillName(b.drill)} ${runLabel(b.drill, b.durationMs).replace(' ', '\u00a0')}`;
}

/** When the clock last ticked: on mount, then at each Monday 00:00 Eastern while the page stays open. */
function useWeekTick(): number {
  const [at, setAt] = useState(() => Date.now());
  useEffect(() => {
    const t = setTimeout(() => setAt(Date.now()), Math.max(0, nextWeekStart(at) - Date.now()));
    return () => clearTimeout(t);
  }, [at]);
  return at;
}

/**
 * The rows of `history` that are the player's: recorded as theirs, or as no account's (played here
 * signed out); another account's runs on this device never count. Undefined until read, null when
 * the records cannot be read.
 */
function useOwnRuns(history: { runs: readonly RunSummary[] } | null, uid: string | null): readonly RunSummary[] | null | undefined {
  const [owners, setOwners] = useState<{ uid: string; map: Map<string, string> | null } | undefined>(undefined);
  useEffect(() => {
    if (uid === null || history === null) return;
    let alive = true;
    void allSynced().then((map) => alive && setOwners({ uid, map }));
    return () => {
      alive = false;
    };
  }, [history, uid]);
  return useMemo(() => {
    if (history === null || owners === undefined || owners.uid !== uid) return undefined;
    const map = owners.map;
    if (map === null) return null;
    return history.runs.filter((r) => {
      const o = map.get(r.id);
      return o === undefined || o === uid;
    });
  }, [history, owners, uid]);
}

/**
 * The home page's "this week": runs, time, drills and days played this Eastern week and the new bests set
 * in it, from `history` (home's one read of the local history, and when it was read) less other
 * accounts' runs (useOwnRuns), then the best placements from `rows` (useBestRows) when they arrive.
 * Shown once the session is read (storage, never the profile's network read) and for as long as the
 * account read agrees (loading, in, no handle yet, or the profile out of reach: the local week needs no
 * network); signed out it renders an empty slot, which holds the strip's room only while <html
 * data-session> (sessionHint.ts) says a session is likely.
 */
export function WeekStrip({ history, rows }: { history: { runs: readonly RunSummary[]; at: number } | null; rows: readonly BestRow[] | null }): ReactElement {
  const session = useSessionKnown();
  const account = useAccount();
  const uid = session?.id ?? null;
  // The session's player while the account agrees: not once it is read as signed out, or as another player.
  const signedIn = uid !== null && account.state !== 'out' && account.state !== 'off' && !('user' in account && account.user.id !== uid);
  const own = useOwnRuns(history, signedIn ? uid : null);
  const tick = useWeekTick();
  // As of the later of the history's read (a run pulled in may be newer than the page) and the clock's tick.
  const stats = useMemo(() => (signedIn && history !== null && own ? weekStats(own, Math.max(history.at, tick)) : null), [signedIn, history, own, tick]);
  if (!signedIn) return <div className="wk-slot" />;
  const n = (v: number | undefined) => (v === undefined ? null : String(v));
  const none = !stats || stats.runs === 0;
  const places = rows ? topPlacements(rows) : [];
  return (
    <div className="wk-slot">
      <section className="wk" data-testid="week" aria-labelledby="wk-h" aria-busy={stats === null}>
        <h2 className="wk-h" id="wk-h">
          this week
        </h2>
        <div className="wk-nums">
          <Num label="runs" value={n(stats?.runs)} none={none} testId="week-runs" />
          <Num label="time" value={stats ? playedLabel(stats.playedMs) : null} none={none} testId="week-time" />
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
    </div>
  );
}
