'use client';

import { useEffect, useState } from 'react';
import { listPlaylists, listRuns, type PlaylistResult, type RunSummary } from '../../store';
import { onLocal } from '../../sync/hooks';

export interface RoutineReads {
  playlists: PlaylistResult[];
  runs: RunSummary[];
  at: number;
}

/** The routine cards' reads: playlists and runs, read once and again when rows are pulled or a run or playlist is saved; null until read. */
export function useRoutineReads(): RoutineReads | null {
  const [reads, setReads] = useState(0);
  const [value, setValue] = useState<RoutineReads | null>(null);
  useEffect(() => onLocal((c) => (c.kind === 'pulled' || c.kind === 'run' || c.kind === 'playlist') && setReads((n) => n + 1)), []);
  useEffect(() => {
    let alive = true;
    Promise.all([listPlaylists(), listRuns()])
      .then(([playlists, runs]) => alive && setValue({ playlists, runs, at: Date.now() }))
      .catch(() => alive && setValue({ playlists: [], runs: [], at: Date.now() })); // a failed read shows the cards with nothing played
    return () => {
      alive = false;
    };
  }, [reads]);
  return value;
}
