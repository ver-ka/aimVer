import Link from 'next/link';
import type { ReactElement } from 'react';
import type { RecentRow } from '../../../account/backend';
import { utcDay } from '../../../account/periods';
import { formatCm360 } from '../../settings/logic';
import { compactScore } from '../../history/logic';
import { runLabel } from '../../play/result/stats';

/** At most this many rows: the newest. */
const RECENT_ROWS = 10;

const pct = (v: number) => `${(v * 100).toFixed(1)}%`;

/**
 * The newest verified runs: day, drill, length, score (flicks with its unit), accuracy and cm/360. A score opens the run's
 * result view when its log is stored; the owner's held run reads `held` instead.
 */
export function RecentRuns({ rows, userId }: { rows: readonly RecentRow[]; userId: string }): ReactElement {
  const shown = rows.slice(0, RECENT_ROWS);
  return (
    <section className="pf-recent" data-testid="profile-recent">
      <h2 className="pf-h">recent</h2>
      {shown.length === 0 ? (
        <span className="pf-dim">-</span>
      ) : (
        <table className="pf-table">
          <thead>
            <tr>
              <th className="pf-tday">date</th>
              <th className="pf-tdrill">drill</th>
              <th className="pf-tnum pf-tscore">score</th>
              <th className="pf-tunit" />
              <th className="pf-tnum pf-tacc">acc</th>
              <th className="pf-tnum">cm/360</th>
              <th className="pf-tmark" />
            </tr>
          </thead>
          <tbody>
            {shown.map((r) => {
              const figure = compactScore(r.board.drill, r.score);
              return (
                <tr key={r.runId} data-testid="recent-row">
                  <td className="pf-tday">{utcDay(r.at)}</td>
                  <td className="pf-tdrill">
                    {r.board.drill} <span className="pf-tlen">{runLabel(r.board.drill, r.board.durationMs)}</span>
                  </td>
                  <td className="pf-tnum pf-tscore">
                    {r.hasLog && !r.held ? (
                      <Link href={`/run/${userId}/${r.runId}`} data-testid="recent-open">
                        {figure}
                      </Link>
                    ) : (
                      figure
                    )}
                  </td>
                  <td className="pf-tunit">{r.board.drill === 'flicks' ? 'bits/s' : ''}</td>
                  <td className="pf-tnum pf-tacc">{r.board.drill === 'tracking' ? '-' : pct(r.accuracy)}</td>
                  <td className="pf-tnum">{formatCm360(r.cm360)}</td>
                  <td className="pf-tmark">{r.held && <span className="pf-held">held</span>}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      )}
    </section>
  );
}
