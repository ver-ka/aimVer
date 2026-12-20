'use client';

import Link from 'next/link';
import { useMemo, useState, type ReactElement } from 'react';
import { loadRoutineLevels, type PlaylistResult, type RunSummary } from '../../store';
import { ButtonLink } from '../components/Button';
import { PlayIcon } from '../components/icons';
import { routinesLineView } from './routinesView';
import { useDayClock } from './useDayClock';

// Home's one line for the routines: the suggested one at its level, or done today. The cards are on /routines.

export function RoutinesLine({ playlists, runs, now }: { playlists: readonly PlaylistResult[]; runs: readonly RunSummary[]; now: number }): ReactElement {
  const [picks] = useState(() => loadRoutineLevels());
  const clock = useDayClock(now);
  const view = useMemo(() => routinesLineView(playlists, runs, picks, clock), [playlists, runs, picks, clock]);
  return (
    <section className="home-sec" data-testid="routines-line">
      <div className="home-line">
        <span className="home-h">
          <Link href="/routines">routines</Link>
          {view.kind === 'done' ? ' · done today' : ` · suggested · ${view.name}${view.levels > 1 ? ` · level ${view.level}` : ''}`}
        </span>
        {view.kind === 'suggested' && (
          <ButtonLink className="go" href={view.href} icon={<PlayIcon size={11} />}>
            play
          </ButtonLink>
        )}
      </div>
    </section>
  );
}
