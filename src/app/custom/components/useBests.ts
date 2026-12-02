'use client';

import { useEffect, useState } from 'react';
import { presetHash, type Preset } from '../../../preset';
import { bestPlaylistTotal } from '../../../store';

/** Best total per preset hash: undefined while loading, null when there is none. Read after mount. */
export function useBests(presets: readonly Preset[] | null): Record<string, number | null | undefined> {
  const [bests, setBests] = useState<Record<string, number | null | undefined>>({});
  const hashes = presets === null ? '' : presets.map(presetHash).join(',');
  useEffect(() => {
    let cancelled = false;
    for (const h of hashes === '' ? [] : new Set(hashes.split(','))) {
      bestPlaylistTotal(h)
        .then((v) => {
          if (!cancelled) setBests((cur) => ({ ...cur, [h]: v }));
        })
        .catch(() => undefined); // the dash stays
    }
    return () => {
      cancelled = true;
    };
  }, [hashes]);
  return bests;
}

export const formatBest = (v: number | null | undefined): string => (v === null || v === undefined ? '–' : v.toFixed(1));
