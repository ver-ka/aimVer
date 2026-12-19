'use client';

import { RoutinesSection } from '../home/RoutinesSection';
import { useRoutineReads } from './useRoutineReads';

// The routines page: the routine cards, on this device. Nothing renders until the reads land.
export default function RoutinesPage() {
  const reads = useRoutineReads();
  return (
    <main className="page">
      <h1 className="sr-only">routines</h1>
      {reads !== null && <RoutinesSection playlists={reads.playlists} runs={reads.runs} now={reads.at} />}
    </main>
  );
}
