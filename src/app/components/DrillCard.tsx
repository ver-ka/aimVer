import Link from 'next/link';
import { formatScore } from '../../game/setup';
import type { DrillId } from '../../sim';

const UNIT: Record<DrillId, string> = { gridshot: 'score', flicks: 'bits/s', precision: 'score', tracking: '% on target' };
const COLOR: Record<DrillId, string> = { gridshot: 'var(--green)', flicks: 'var(--blue)', precision: 'var(--yellow)', tracking: 'var(--purple)' };

/** The number alone: formatScore appends the unit, which is shown on its own line. */
function figure(drill: DrillId, best: number): string {
  return formatScore(drill, best).replace(/ bits\/s$|%$/, '');
}

/** `best` is undefined until the stored runs have loaded, null when there is none. */
export function DrillCard({ drill, best }: { drill: DrillId; best: number | null | undefined }) {
  return (
    <div className="mode" style={{ '--c': COLOR[drill] } as React.CSSProperties} data-testid="drill-card">
      <h4>{drill}</h4>
      <div className="n" data-testid={`best-${drill}`}>
        {typeof best === 'number' ? figure(drill, best) : '–'}
      </div>
      <div className="u">{UNIT[drill]}</div>
      <Link className="go" href={`/play/${drill}`}>
        start
      </Link>
    </div>
  );
}
