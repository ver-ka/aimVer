import Link from 'next/link';
import { formatScoreFigure, scoreUnit } from '../../game/setup';
import type { DrillId } from '../../sim';

const COLOR: Record<DrillId, string> = { gridshot: 'var(--green)', flicks: 'var(--blue)', precision: 'var(--yellow)', tracking: 'var(--purple)', clusters: 'var(--cyan)' };

/** `best` is undefined until the stored runs have loaded, null when there is none. */
export function DrillCard({ drill, best }: { drill: DrillId; best: number | null | undefined }) {
  return (
    <div className="mode" style={{ '--c': COLOR[drill] } as React.CSSProperties} data-testid="drill-card">
      <h4>{drill}</h4>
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
