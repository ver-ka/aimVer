'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { getRun, type RunSummary } from '../../store';
import { onAnyRunStatus } from '../../sync/hooks';

// A shown board's re-reads, for the drill boards (BoardsClient) and the daily's (DailyClient): it is
// read again on a verified run of this device that `matches` it, on a return to the tab when older than
// STALE_MS, and every REFRESH_MS while visible. At most one re-read is in flight: a trigger during one
// is remembered and runs once after it. The page bumps its reads' effects on `rev`, wraps each read in
// `track` and calls `stamp` when the board's rows read.

/** A shown board is read again on a verified run, on a return to the tab when older than this, and on a timer while visible. */
export const STALE_MS = 15_000;
export const REFRESH_MS = 60_000;
/** A failed read retries itself after these waits, then leaves the retry button. */
export const AUTO_RETRY_MS = [2_000, 5_000, 15_000] as const;

export interface BoardRefresh {
  /** Bumped by each re-read: the page's read effects depend on it (not on their keys, so rows shown stay). */
  rev: number;
  /** A re-read now, or once the one in flight is done. */
  again: () => void;
  /** A re-read now, whatever is in flight (the failed read's own retries). */
  bump: () => void;
  /** Counts `p` as a read in flight until it settles. */
  track: <T>(p: Promise<T>) => Promise<T>;
  /** The board's rows have just read: a return to the tab reads again only after STALE_MS. */
  stamp: () => void;
}

export function useBoardRefresh(matches: (run: RunSummary) => boolean): BoardRefresh {
  const [rev, setRev] = useState(0);
  const readAt = useRef(0);
  const inFlight = useRef(0);
  const pending = useRef(false);
  const match = useRef(matches);
  useEffect(() => {
    match.current = matches;
  }, [matches]);
  const settled = useRef<() => void>(() => undefined);
  const againRef = useRef<() => void>(() => undefined);

  useEffect(() => {
    let on = true;
    const again = () => {
      if (inFlight.current > 0) pending.current = true;
      else setRev((n) => n + 1);
    };
    againRef.current = again;
    settled.current = () => {
      if (inFlight.current === 0 && pending.current) {
        pending.current = false;
        setRev((n) => n + 1);
      }
    };
    const visible = () => document.visibilityState === 'visible';
    // Only a verified run of the board shown re-reads it: the status carries a run id, the board is in
    // the local run (one get by id). The status may come from another tab (hooks.ts): a hidden board
    // reads nothing then, and is marked stale so it reads once the player returns (onVisible).
    const offStatus = onAnyRunStatus((id, s) => {
      if (s.state !== 'verified') return;
      void getRun(id).then((run) => {
        if (!on || !run || !match.current(run)) return;
        if (visible()) again();
        else readAt.current = 0;
      });
    });
    const onVisible = () => visible() && Date.now() - readAt.current > STALE_MS && again();
    document.addEventListener('visibilitychange', onVisible);
    const timer = setInterval(() => visible() && again(), REFRESH_MS);
    return () => {
      on = false;
      settled.current = () => undefined;
      againRef.current = () => undefined;
      offStatus();
      document.removeEventListener('visibilitychange', onVisible);
      clearInterval(timer);
    };
  }, []);

  const again = useCallback(() => againRef.current(), []);
  const bump = useCallback(() => setRev((n) => n + 1), []);
  const track = useCallback(<T,>(p: Promise<T>): Promise<T> => {
    inFlight.current += 1;
    return p.finally(() => {
      inFlight.current -= 1;
      settled.current();
    });
  }, []);
  const stamp = useCallback(() => {
    readAt.current = Date.now();
  }, []);
  return { rev, again, bump, track, stamp };
}
