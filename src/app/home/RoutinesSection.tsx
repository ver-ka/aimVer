'use client';

import { useState, type ReactElement } from 'react';
import type { RoutineId } from '../../preset';
import { loadRoutineLevels, saveRoutineLevel, type PlaylistResult, type RunSummary } from '../../store';
import { ButtonLink } from '../components/Button';
import { cardStyle } from '../components/DrillCard';
import { PlayIcon } from '../components/icons';
import { pickAt, routineResults } from '../routines/logic';
import { routinesView, type RoutineCardView } from './routinesView';
import { STILLS } from './stills';

// Home's routines: a card per routine at its level. The level switch and the hint only change the shown level (remembered
// as the player's pick); the play link starts the routine at it.

function RoutineCard({ view, onLevel }: { view: RoutineCardView; onLevel: (level: number) => void }): ReactElement {
  return (
    <div className="mode tool routine" style={cardStyle('var(--tool)', STILLS.custom)} data-testid="routine-card" data-routine={view.id}>
      <div className="head">
        <h3>{view.name}</h3>
        <span className="tag">aimVer</span>
      </div>
      <div className="tool-stats">
        <div className="tool-stat">
          <div className="n">{view.minutes}</div>
          <div className="u">min</div>
        </div>
        <div className="tool-stat">
          <div className="n" data-testid="routine-last">
            {view.last?.total ?? '–'}
          </div>
          <div className="u">{view.last ? `last ${view.last.ago}` : 'last'}</div>
        </div>
      </div>
      {view.levels > 1 && (
        <div className="seg" role="group" aria-label={`${view.name} level`}>
          {Array.from({ length: view.levels }, (_, i) => i + 1).map((l) => (
            <button key={l} type="button" className={l === view.level ? 'on' : undefined} aria-pressed={l === view.level} onClick={() => onLevel(l)}>
              {l}
            </button>
          ))}
        </div>
      )}
      {view.hint && (
        <button type="button" className="btn routine-hint" data-testid="routine-hint" onClick={() => onLevel(view.hint!.to)}>
          {view.hint.kind === 'up' ? `ready for level ${view.hint.to}` : `try level ${view.hint.to}`}
        </button>
      )}
      {view.mark && (
        <div className="tool-state" data-testid="routine-mark">
          {view.reason ? `${view.mark} · ${view.reason}` : view.mark}
        </div>
      )}
      <ButtonLink className="go" href={view.href} icon={<PlayIcon size={11} />}>
        play
      </ButtonLink>
    </div>
  );
}

export function RoutinesSection({ playlists, runs, now }: { playlists: readonly PlaylistResult[]; runs: readonly RunSummary[]; now: number }): ReactElement {
  const [picks, setPicks] = useState(() => loadRoutineLevels());
  const views = routinesView(playlists, runs, picks, now);
  const pick = (id: RoutineId, level: number): void => {
    // after every run of the routine, even one a fast clock stamped ahead, so the pick shows
    const at = pickAt(routineResults(playlists, id), Date.now());
    saveRoutineLevel(id, level, at);
    setPicks((p) => ({ ...p, [id]: { level, at } }));
  };
  return (
    <section className="home-sec" data-testid="routines">
      <div className="home-line">
        <h2 className="home-h">routines</h2>
      </div>
      <div className="tools">
        {views.map((v) => (
          <RoutineCard key={v.id} view={v} onLevel={(l) => pick(v.id, l)} />
        ))}
      </div>
    </section>
  );
}
