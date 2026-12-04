'use client';

import { useEffect, useState } from 'react';
import { runLengthMs } from '../game/setup';
import { DRILL_IDS, type DrillId } from '../sim';
import { bestScore, type Settings } from '../store';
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
  const [loaded, setLoaded] = useState<{ durationMs: number; bests: Bests } | null>(null);
  /** Bumped when the sync engine has pulled rows in, so the bests are read again. */
  const [pulls, setPulls] = useState(0);

  useEffect(() => onLocal((c) => c.kind === 'pulled' && setPulls((n) => n + 1)), []);

  useEffect(() => {
    if (durationMs === undefined) return;
    let cancelled = false;
    // Clusters' best is at its own fixed length (its cap), whatever length is chosen here.
    Promise.all(DRILL_IDS.map((d) => bestScore(d, runLengthMs(d, durationMs)))).then((scores) => {
      if (cancelled) return;
      const bests: Bests = {};
      DRILL_IDS.forEach((d, i) => (bests[d] = scores[i]));
      setLoaded({ durationMs, bests });
    }).catch(() => undefined); // the cards keep their dashes
    return () => {
      cancelled = true;
    };
  }, [durationMs, pulls]);

  const bests = loaded && loaded.durationMs === durationMs ? loaded.bests : null;
  // Signed in and ranked only; filled in when read, never waited on.
  const rows = useBestRows();
  const ranks = rows && durationMs !== undefined ? ranksAt(rows, durationMs) : null;

  return (
    <main className="page">
      <WeekStrip rows={rows} />
      <div className="bar" role="group" aria-label="duration">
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
