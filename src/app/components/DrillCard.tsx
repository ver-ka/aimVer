import Link from 'next/link';
import { formatScoreFigure, scoreUnit } from '../../game/setup';
import { DEFAULT_PARAMS, type DrillId } from '../../sim';

const COLOR: Record<DrillId, string> = { gridshot: 'var(--green)', flicks: 'var(--blue)', precision: 'var(--yellow)', tracking: 'var(--purple)', clusters: 'var(--cyan)' };

/**
 * `best` is undefined until the stored runs have loaded, null when there is none. Clusters, whose
 * length is its kill count rather than the chosen seconds, shows the count beside its name.
 */
export function DrillCard({ drill, best }: { drill: DrillId; best: number | null | undefined }) {
  return (
    <div className="mode" style={{ '--c': COLOR[drill] } as React.CSSProperties} data-testid="drill-card">
      <div className="head">
        <h4>{drill}</h4>
        {drill === 'clusters' && <span className="tag" data-testid="card-count">{`${DEFAULT_PARAMS.clusters.total} kills`}</span>}
      </div>
      <div className="n" data-testid={`best-${drill}`}>
        {typeof best === 'number' ? formatScoreFigure(drill, best) : '–'}
      </div>
      <div className="u">{scoreUnit(drill)}</div>
      <Link className="go" href={`/play/${drill}`}>
        start
      </Link>
    </div>
  );
}
