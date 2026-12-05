'use client';

import { useEffect, useMemo, useState } from 'react';
import { runLengthMs } from '../game/setup';
import { DRILL_IDS, type DrillId } from '../sim';
import { bestOf, listRuns, type RunSummary, type Settings } from '../store';
import { onLocal } from '../sync/hooks';
import { DrillCard } from './components/DrillCard';
import { ranksAt, useBestRows } from './components/useRanks';
import { updateSettings, useSettings } from './components/useSettings';
import { WeekStrip } from './components/WeekStrip';

const DURATIONS: readonly Settings['durationMs'][] = [15000, 30000, 60000];

type Bests = Partial<Record<DrillId, number | null>>;

export default function Home() {
  const s = useSettings();
  const durationMs = s?.durationMs;
  /** The local history, read once and shared by the cards' bests and the week strip; null until read. */
  const [history, setHistory] = useState<{ runs: RunSummary[]; at: number } | null>(null);
  /** Bumped when the sync engine has pulled rows in or a run is saved, so the history is read again. */
  const [reads, setReads] = useState(0);

  useEffect(() => onLocal((c) => (c.kind === 'pulled' || c.kind === 'run' || c.kind === 'playlist') && setReads((n) => n + 1)), []);

  useEffect(() => {
    let alive = true;
    listRuns()
      .then((runs) => alive && setHistory({ runs, at: Date.now() }))
      .catch(() => undefined); // the cards and the strip keep their dashes
    return () => {
      alive = false;
    };
  }, [reads]);

  const bests = useMemo((): Bests | null => {
    if (history === null || durationMs === undefined) return null;
    const out: Bests = {};
    // Clusters' best is at its own fixed length (its cap), whatever length is chosen here.
    for (const d of DRILL_IDS) out[d] = bestOf(history.runs, d, runLengthMs(d, durationMs));
    return out;
  }, [history, durationMs]);
  // Signed in and ranked only; filled in when read, never waited on.
  const rows = useBestRows();
  const ranks = rows && durationMs !== undefined ? ranksAt(rows, durationMs) : null;

  return (
    <main className="page">
      <h1 className="sr-only">home</h1>
      <WeekStrip history={history} rows={rows} />
      <div className="seg bar" role="group" aria-label="duration">
        {DURATIONS.map((d) => (
          <button
            key={d}
            type="button"
            className={d === durationMs ? 'on' : undefined}
            aria-pressed={d === durationMs}
            onClick={() => updateSettings((cur) => ({ ...cur, durationMs: d }))}
          >
            {d / 1000}
          </button>
        ))}
      </div>
      <div className="modes">
        {DRILL_IDS.map((d) => (
          <DrillCard key={d} drill={d} best={bests ? bests[d] : undefined} rank={ranks?.[d] ?? null} durationMs={durationMs} />
        ))}
      </div>
    </main>
  );
}
