'use client';

import { useEffect, useState } from 'react';
import { bestPlaylistTotals } from '../../../store';
import { DASH } from '../../components/dash';

/**
 * Best total per preset hash: undefined while loading, null when there is none. Read after mount, in
 * one read of the store, and again whenever the set of hashes changes (an edit, a new preset).
 */
export function useBests(presetHashes: readonly string[]): Record<string, number | null | undefined> {
  const [bests, setBests] = useState<Record<string, number | null | undefined>>({});
  const hashes = presetHashes.join(',');
  useEffect(() => {
    if (hashes === '') return;
    let cancelled = false;
    bestPlaylistTotals()
      .then((all) => {
        if (cancelled) return;
        const next: Record<string, number | null> = {};
        for (const h of hashes.split(',')) next[h] = all.get(h) ?? null;
        setBests(next);
      })
      .catch(() => undefined); // the dash stays
    return () => {
      cancelled = true;
    };
  }, [hashes]);
  return bests;
}

export const formatBest = (v: number | null | undefined): string => (v === null || v === undefined ? DASH : v.toFixed(1));
