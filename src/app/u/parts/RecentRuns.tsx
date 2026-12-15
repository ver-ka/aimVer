import Link from 'next/link';
import type { ReactElement } from 'react';
import type { RecentRow } from '../../../account/backend';
import { easternDay } from '../../../time/eastern';
import { compactScore } from '../../history/logic';
import { runLabel } from '../../play/result/stats';
import { formatCm360 } from '../../settings/logic';
import type { Part } from '../logic';
import { Failed } from './Failed';
import { DASH } from '../../components/dash';
import { runHref } from '../../leaderboards/logic';
import { drillName } from '../../copy';

/** At most this many rows: the newest. */
const RECENT_ROWS = 10;

const pct = (v: number) => `${(v * 100).toFixed(1)}%`;

/**
 * The newest verified runs: score (flicks with its unit), drill and length, accuracy, then the day,
 * dim and last. cm/360 shows only where it differs from the setup card's (`setupCm`), the column
 * only when some run does. A score opens the run's result view when its log is stored; the owner's
 * held run reads `held` instead.
 */
export function RecentRuns({ part, userId, setupCm, onRetry }: { part: Part<RecentRow[]>; userId: string; setupCm: string | null; onRetry: () => void }): ReactElement {
  return (
    <section className="pf-recent" data-testid="profile-recent">
      <h2 className="pf-h">recent</h2>
      {part.state === 'loading' && <span className="pf-dim">{DASH}</span>}
      {part.state === 'failed' && <Failed onRetry={onRetry} testId="recent-failed" />}
      {part.state === 'ok' && (part.data.length === 0 ? <span className="pf-dim">{DASH}</span> : <Table rows={part.data.slice(0, RECENT_ROWS)} userId={userId} setupCm={setupCm} />)}
    </section>
  );
}

function Table({ rows, userId, setupCm }: { rows: readonly RecentRow[]; userId: string; setupCm: string | null }): ReactElement {
  const cmOf = (r: RecentRow) => {
    const cm = formatCm360(r.cm360);
    return cm === setupCm ? null : cm;
  };
  const withCm = rows.some((r) => cmOf(r) !== null);
  const held = rows.some((r) => r.held);
  return (
    <table className="pf-table">
      <thead>
        <tr>
          <th className="pf-tnum pf-tscore">score</th>
          <th className="pf-tunit">
            <span className="sr-only">unit</span>
          </th>
          <th className="pf-tdrill">drill</th>
          <th className="pf-tnum pf-tacc">acc</th>
          {withCm && <th className="pf-tnum pf-tcm">cm/360</th>}
          <th className="pf-tday">date</th>
          {held && (
            <th className="pf-tmark">
              <span className="sr-only">status</span>
            </th>
          )}
        </tr>
      </thead>
      <tbody>
        {rows.map((r) => {
          const figure = compactScore(r.board.drill, r.score);
          return (
            <tr key={r.runId} data-testid="recent-row">
              <td className="pf-tnum pf-tscore">
                {r.hasLog && !r.held ? (
                  <Link href={runHref(userId, r.runId)} data-testid="recent-open">
                    {figure}
                  </Link>
                ) : (
                  figure
                )}
              </td>
              <td className="pf-tunit">{r.board.drill === 'flicks' ? 'bits/s' : ''}</td>
              <td className="pf-tdrill">
                {drillName(r.board.drill)} <span className="pf-tlen">{runLabel(r.board.drill, r.board.durationMs)}</span>
              </td>
              <td className="pf-tnum pf-tacc">{r.board.drill === 'tracking' ? DASH : pct(r.accuracy)}</td>
              {withCm && <td className="pf-tnum pf-tcm">{cmOf(r) ?? ''}</td>}
              <td className="pf-tday">{easternDay(r.at)}</td>
              {held && <td className="pf-tmark">{r.held && <span className="pf-held">held</span>}</td>}
            </tr>
          );
        })}
      </tbody>
    </table>
  );
}
