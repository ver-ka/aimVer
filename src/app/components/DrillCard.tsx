import type { StaticImageData } from 'next/image';
import { formatScoreFigure, runLengthMs, scoreUnit } from '../../game/setup';
import { DEFAULT_PARAMS, type DrillId } from '../../sim';
import { drillName } from '../copy';
import { CardClip } from '../home/CardClip';
import { TINTS, tintId } from '../home/TintFilters';
import { runLabel } from '../play/result/stats';
import { ButtonLink } from './Button';
import { DASH } from './dash';
import { PlayIcon } from './icons';

/**
 * A home card's own custom properties: its colour (`var(--accent)` for a drill's or the daily's, the
 * theme's accent; `var(--tool)` for a tool's), and its still (a CSS background, so it never holds up first
 * paint) with the filters that turn the still's marker into that colour, a dark theme's and a light one's
 * (TintFilters.tsx; ui.css picks by the mode); a card with no still sets none of these.
 */
export function cardStyle(colour: string, still?: StaticImageData): React.CSSProperties {
  const token = /^var\(--([a-z]+)\)$/.exec(colour)?.[1];
  const tint = TINTS.find((t) => t === token);
  const vars: Record<string, string> = { '--c': colour };
  if (still) {
    vars['--still'] = `url(${still.src})`;
    if (tint) {
      vars['--tint'] = `url(#${tintId(tint, false)})`;
      vars['--tint-light'] = `url(#${tintId(tint, true)})`;
    }
  }
  return vars as React.CSSProperties;
}

/**
 * `best` is undefined until the stored runs have loaded, null when there is none; under it, `best <unit>`.
 * Clusters, whose length is its kill count rather than the chosen seconds, shows the count beside its
 * name. `rank` is the signed-in player's place on the drill's board at the chosen `durationMs` (`#12`,
 * read as `rank 12 gridshot 30 s` by a screen reader), beside the best; none without one. `still` is the
 * drill's arena still, drawn faintly behind the card. `previewing`: the card plays its clip in place of
 * the still; it asks for that with `onPreview(drill)` when a pointer rests on it or focus comes inside,
 * and `onPreview(null)` when the pointer or focus leaves.
 */
export function DrillCard({
  drill,
  best,
  rank,
  durationMs,
  still,
  previewing,
  onPreview,
}: {
  drill: DrillId;
  best: number | null | undefined;
  rank?: number | null;
  durationMs?: number;
  still: StaticImageData;
  previewing: boolean;
  onPreview: (d: DrillId | null) => void;
}) {
  return (
    <div
      className="mode"
      style={cardStyle('var(--accent)', still)}
      data-drill={drill}
      data-testid="drill-card"
      // a touch lands as a tap (the play link), not a rest
      onPointerEnter={(e) => {
        if (e.pointerType !== 'touch') onPreview(drill);
      }}
      onPointerLeave={(e) => {
        if (e.pointerType !== 'touch') onPreview(null);
      }}
      onFocus={() => onPreview(drill)}
      onBlur={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget)) onPreview(null);
      }}
    >
      <CardClip drill={drill} playing={previewing} />
      <div className="head">
        <h3>{drillName(drill)}</h3>
        {drill === 'clusters' && <span className="tag" data-testid="card-count">{`${DEFAULT_PARAMS.clusters.total} kills`}</span>}
      </div>
      <div className="stat">
        <div className="best">
          <div className="n" data-testid={`best-${drill}`}>
            {typeof best === 'number' ? formatScoreFigure(drill, best) : DASH}
          </div>
          {typeof rank === 'number' && (
            <span className={rank <= 3 ? `tag rank rk-${rank}` : 'tag rank'}>
              <span aria-hidden="true" data-testid={`rank-${drill}`}>{`#${rank}`}</span>
              <span className="sr-only">{durationMs === undefined ? `rank ${rank} ${drill}` : `rank ${rank} ${drill} ${runLabel(drill, runLengthMs(drill, durationMs))}`}</span>
            </span>
          )}
        </div>
        <div className="u">{`best ${scoreUnit(drill)}`}</div>
      </div>
      <ButtonLink className="go" href={`/play/${drill}`} icon={<PlayIcon size={11} />}>
        play
      </ButtonLink>
    </div>
  );
}
