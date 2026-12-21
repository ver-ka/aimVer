import type { ReactElement } from 'react';
import { formatScoreFigure, runLengthMs, scoreUnit } from '../../game/setup';
import { DEFAULT_PARAMS, type DrillId } from '../../sim';
import { ButtonLink } from '../components/Button';
import { DASH } from '../components/dash';
import { PlayIcon } from '../components/icons';
import { drillName } from '../copy';
import { runLabel } from '../play/result/stats';
import { barHeights, skillOf } from './stage';

/**
 * Under the stage: its dim line, the best (a dash until read or when none) with the rank tag, the last
 * runs as small bars (decorative; two or more), then play and the key hints.
 */
export function StageStats({
  drill,
  durationMs,
  best,
  rank,
  scores,
}: {
  drill: DrillId;
  durationMs: number;
  best: number | null | undefined;
  rank?: number | null;
  scores: readonly number[];
}): ReactElement {
  const length = runLabel(drill, runLengthMs(drill, durationMs), DEFAULT_PARAMS.clusters.total);
  const heights = barHeights(scores);
  return (
    <div className="stage-stats">
      <p className="stage-line" data-testid="stage-line">{`${skillOf(drill)} · ${drillName(drill)} · ${length}`}</p>
      <div className="stage-best">
        <div className="stage-n">
          <span className="n" data-testid={`best-${drill}`}>
            {typeof best === 'number' ? formatScoreFigure(drill, best) : DASH}
          </span>
          {typeof rank === 'number' && (
            <span className={rank <= 3 ? `tag rank rk-${rank}` : 'tag rank'}>
              <span aria-hidden="true" data-testid={`rank-${drill}`}>{`#${rank}`}</span>
              <span className="sr-only">{`rank ${rank} ${drill} ${length}`}</span>
            </span>
          )}
        </div>
        <div className="u">{`best ${scoreUnit(drill)}`}</div>
      </div>
      {/* the row is always there (empty under two runs), so the play button never moves as the history arrives */}
      {scores.length >= 2 ? (
        <div className="last-runs" data-testid="last-runs" aria-hidden="true">
          {heights.map((h, i) => (
            <span key={i} data-testid="last-run" className={i === heights.length - 1 ? 'new' : undefined} style={{ height: `${h}%` }} />
          ))}
        </div>
      ) : (
        <div className="last-runs" aria-hidden="true" />
      )}
      <div className="stage-go">
        <ButtonLink className="go" href={`/play/${drill}`} icon={<PlayIcon size={11} />} data-testid="home-play">
          play
        </ButtonLink>
        <span className="stage-keys">
          <kbd>space</kbd> to start · <kbd>←</kbd> <kbd>→</kbd> drill
        </span>
      </div>
    </div>
  );
}
