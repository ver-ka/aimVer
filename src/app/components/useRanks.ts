'use client';

import { useEffect, useState } from 'react';
import type { BestRow } from '../../account/backend';
import { loadBackend } from '../../account/client';
import { runLengthMs } from '../../game/setup';
import { DRILL_IDS, type DrillId } from '../../sim';
import { onAnyRunStatus, onLocal } from '../../sync/hooks';
import { useAccount } from './useAccount';

// The signed-in player's all-time rank on each drill's board, for the home page's cards. Read in the
// background (the home page never waits on it), once per player as the page opens, and again when
// a run of this session is verified (pre-flight S14) or the sync engine has pulled rows in.

export type Ranks = Partial<Record<DrillId, number>>;

/** Each drill's rank on its board at this length (clusters at its own); a drill unranked there is left out. */
export function ranksAt(rows: readonly BestRow[], durationMs: number): Ranks {
  const ranks: Ranks = {};
  for (const d of DRILL_IDS) {
    const ms = runLengthMs(d, durationMs);
    const row = rows.find((r) => r.board.drill === d && r.board.durationMs === ms);
    if (row) ranks[d] = row.rank;
  }
  return ranks;
}

/** The signed-in player's ranks at this length; null signed out, without a handle, or before they load. */
export function useRanks(durationMs: number | undefined): Ranks | null {
  const account = useAccount();
  const userId = account.state === 'in' ? account.profile.id : null;
  const [read, setRead] = useState<{ userId: string; rows: BestRow[] } | null>(null);
  const [reads, setReads] = useState(0);

  useEffect(() => {
    if (userId === null) return;
    const again = () => setReads((n) => n + 1);
    const offLocal = onLocal((c) => c.kind === 'pulled' && again());
    const offStatus = onAnyRunStatus((_, s) => s.state === 'verified' && again());
    return () => {
      offLocal();
      offStatus();
    };
  }, [userId]);

  useEffect(() => {
    if (userId === null) return;
    let alive = true;
    // A failed read keeps what was shown: the badges are never more than a hint.
    void loadBackend()
      .then((b) => b?.bests(userId))
      .then((r) => {
        if (alive && r?.ok) setRead({ userId, rows: r.data });
      })
      .catch(() => undefined);
    return () => {
      alive = false;
    };
  }, [userId, reads]);

  if (userId === null || durationMs === undefined || read === null || read.userId !== userId) return null;
  return ranksAt(read.rows, durationMs);
}
