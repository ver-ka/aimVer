'use client';

import Link from 'next/link';
import { useState, type ReactElement } from 'react';
import type { BestRow } from '../../../account/backend';
import { BOARD_LENGTHS } from '../../../account/boards';
import { utcDay } from '../../../account/periods';
import { compactScore } from '../../history/logic';
import { runLabel } from '../../play/result/stats';
import { boardLabel, bestsGrid, topLabel, type Part } from '../logic';
import { Failed } from './Failed';

/**
 * A board's best: the score (a link to its run when the log is stored) and `#12`, 1 to 3 in the
 * podium colour as on the boards. Hover or focus shows the rest in the card's readout.
 */
function Cell({ row, userId, testId, onShow }: { row: BestRow | null; userId: string; testId: string; onShow: (r: BestRow | null) => void }): ReactElement {
  if (row === null)
    return (
      <td className="pf-cell pf-none" data-testid={testId}>
        -
      </td>
    );
  const score = compactScore(row.board.drill, row.score);
  const show = () => onShow(row);
  return (
    <td className="pf-cell" data-testid={testId} onPointerEnter={show} onFocus={show} onBlur={() => onShow(null)}>
      {row.hasLog ? (
        <Link className="pf-score" href={`/run/${userId}/${row.runId}`}>
          {score}
        </Link>
      ) : (
        // Focusable, so the readout opens from the keyboard as well.
        <span className="pf-score" tabIndex={0}>
          {score}
        </span>
      )}
      <b className={row.rank <= 3 ? 'pf-rank pf-podium' : 'pf-rank'}>#{row.rank}</b>
    </td>
  );
}

/** What the readout says of a best: its board, `top n%` (50 or under) and its day. */
function Readout({ row }: { row: BestRow | null }): ReactElement {
  const top = row === null ? null : topLabel(row.rank, row.total);
  return (
    <span className="pf-readout" data-testid="bests-readout">
      {row && (
        <>
          {boardLabel(row.board)}
          {top && <b>{top}</b>}
          <span>{utcDay(row.at)}</span>
        </>
      )}
    </span>
  );
}

/** Verified bests: a table of the four timed drills by length, then clusters at its count; `-` with none. */
export function Bests({ part, userId, onRetry }: { part: Part<BestRow[]>; userId: string; onRetry: () => void }): ReactElement {
  const [on, setOn] = useState<BestRow | null>(null);
  return (
    <section className="pf-bests" data-testid="profile-bests">
      <div className="pf-hrow">
        <h2 className="pf-h">bests</h2>
        <Readout row={on} />
      </div>
      {part.state === 'loading' && <span className="pf-dim">–</span>}
      {part.state === 'failed' && <Failed onRetry={onRetry} testId="bests-failed" />}
      {part.state === 'ok' && part.data.length === 0 && <span className="pf-dim">-</span>}
      {part.state === 'ok' && part.data.length > 0 && <Grid rows={part.data} userId={userId} onShow={setOn} />}
    </section>
  );
}

function Grid({ rows, userId, onShow }: { rows: readonly BestRow[]; userId: string; onShow: (r: BestRow | null) => void }): ReactElement {
  const g = bestsGrid(rows);
  return (
    <table className="pf-btable" onPointerLeave={() => onShow(null)}>
      <thead>
        <tr>
          <td />
          {BOARD_LENGTHS.map((ms) => (
            <th key={ms} scope="col">
              {runLabel('gridshot', ms)}
            </th>
          ))}
        </tr>
      </thead>
      <tbody>
        {g.rows.map((r) => (
          <tr key={r.drill}>
            <th scope="row">
              {r.drill}
              {r.drill === 'flicks' && <span className="pf-unit">bits/s</span>}
            </th>
            {r.cells.map((c, i) => (
              <Cell key={BOARD_LENGTHS[i]} row={c} userId={userId} testId={`best-${r.drill}-${BOARD_LENGTHS[i]}`} onShow={onShow} />
            ))}
          </tr>
        ))}
      </tbody>
      {/* Clusters is played to a count, not for seconds: its best sits under its own heading. */}
      <tbody className="pf-bfixed">
        <tr>
          <td />
          <th scope="col">{runLabel('clusters', 0)}</th>
          <td />
          <td />
        </tr>
        <tr>
          <th scope="row">clusters</th>
          <Cell row={g.clusters} userId={userId} testId="best-clusters" onShow={onShow} />
          <td />
          <td />
        </tr>
      </tbody>
    </table>
  );
}
