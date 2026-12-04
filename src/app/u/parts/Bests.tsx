import Link from 'next/link';
import type { ReactElement } from 'react';
import type { BestRow } from '../../../account/backend';
import { BOARD_LENGTHS, topPercent } from '../../../account/boards';
import { utcDay } from '../../../account/periods';
import { compactScore } from '../../history/logic';
import { runLabel } from '../../play/result/stats';
import { bestsGrid } from '../logic';

/**
 * A board's best: the score (a link to its run when the log is stored), `#12` (1 to 3 in the podium
 * colour, as on the boards), `top 3%` and the day; `-` unranked.
 */
function Cell({ row, userId, testId }: { row: BestRow | null; userId: string; testId: string }): ReactElement {
  if (row === null) {
    return (
      <div className="pf-cell pf-none" data-testid={testId}>
        -
      </div>
    );
  }
  const score = compactScore(row.board.drill, row.score);
  return (
    <div className="pf-cell" data-testid={testId}>
      {row.hasLog ? (
        <Link className="pf-score" href={`/run/${userId}/${row.runId}`}>
          {score}
        </Link>
      ) : (
        <span className="pf-score">{score}</span>
      )}
      <span className="pf-rank">
        <b className={row.rank <= 3 ? 'pf-podium' : undefined}>#{row.rank}</b> <span className="pf-top">top {topPercent(row.rank, row.total)}%</span>
      </span>
      <span className="pf-day">{utcDay(row.at)}</span>
    </div>
  );
}

/** Verified bests by board: the four timed drills by length, then clusters at its count. */
export function Bests({ rows, userId }: { rows: readonly BestRow[]; userId: string }): ReactElement {
  const g = bestsGrid(rows);
  return (
    <section className="pf-bests" data-testid="profile-bests">
      <h2 className="pf-h">bests</h2>
      <div className="pf-grid">
        <div className="pf-line pf-colhead">
          <span />
          {BOARD_LENGTHS.map((ms) => (
            <span key={ms}>{runLabel('gridshot', ms)}</span>
          ))}
        </div>
        {g.rows.map((r) => (
          <div key={r.drill} className="pf-line">
            <span className="pf-drill">
              {r.drill}
              {r.drill === 'flicks' && <span className="pf-unit">bits/s</span>}
            </span>
            {r.cells.map((c, i) => (
              <Cell key={BOARD_LENGTHS[i]} row={c} userId={userId} testId={`best-${r.drill}-${BOARD_LENGTHS[i]}`} />
            ))}
          </div>
        ))}
        <div className="pf-line">
          <span className="pf-drill">
            clusters
            <span className="pf-unit">{runLabel('clusters', 0)}</span>
          </span>
          <Cell row={g.clusters} userId={userId} testId="best-clusters" />
        </div>
      </div>
    </section>
  );
}
