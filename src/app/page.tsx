'use client';

import { useEffect, useState } from 'react';
import type { DrillId } from '../sim';
import { bestScore, type Settings } from '../store';
import { DrillCard } from './components/DrillCard';
import { updateSettings, useSettings } from './components/useSettings';

const DRILLS: readonly DrillId[] = ['gridshot', 'flicks', 'tracking'];
const DURATIONS: readonly Settings['durationMs'][] = [15000, 30000, 60000];

type Bests = Partial<Record<DrillId, number | null>>;

export default function Home() {
  const s = useSettings();
  const durationMs = s?.durationMs;
  const [loaded, setLoaded] = useState<{ durationMs: number; bests: Bests } | null>(null);

  useEffect(() => {
    if (durationMs === undefined) return;
    let cancelled = false;
    Promise.all(DRILLS.map((d) => bestScore(d, durationMs))).then((scores) => {
      if (cancelled) return;
      const bests: Bests = {};
      DRILLS.forEach((d, i) => (bests[d] = scores[i]));
      setLoaded({ durationMs, bests });
    }).catch(() => undefined); // the cards keep their dashes
    return () => {
      cancelled = true;
    };
  }, [durationMs]);

  const bests = loaded && loaded.durationMs === durationMs ? loaded.bests : null;

  return (
    <main className="page">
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
        {DRILLS.map((d) => (
          <DrillCard key={d} drill={d} best={bests ? bests[d] : undefined} />
        ))}
      </div>
    </main>
  );
}
