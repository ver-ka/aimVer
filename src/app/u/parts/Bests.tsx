'use client';

import Link from 'next/link';
import { useId, useState, type ReactElement } from 'react';
import type { BestRow } from '../../../account/backend';
import { BOARD_LENGTHS, topLabel } from '../../../account/boards';
import { easternDay } from '../../../time/eastern';
import { compactScore } from '../../history/logic';
import { runLabel } from '../../play/result/stats';
import { bestsGrid, type Part } from '../logic';
import { drillName } from '../../copy';
import { boardName, runHref, tableUnit } from '../../leaderboards/logic';
import { DASH } from '../../components/dash';
import { Failed } from './Failed';

/**
 * A board's best: the score (a link to its run when the log is stored), `#12`, 1 to 3 in the
 * podium colour as on the boards, and `top 3%` on a board of 20 or more (50 or under). Hover or focus shows the rest in the card's readout.
 */
/** `span` and `headers`: clusters' cell, across the length columns and headed by its row alone. */
function Cell({ row, userId, testId, onShow, span, headers }: { row: BestRow | null; userId: string; testId: string; onShow: (r: BestRow | null) => void; span?: number; headers?: string }): ReactElement {
  if (row === null)
    return (
      <td className="pf-cell pf-none" colSpan={span} headers={headers} data-testid={testId}>
        {DASH}
      </td>
    );
  const score = compactScore(row.board.drill, row.score);
  const top = topLabel(row.rank, row.total);
  const show = () => onShow(row);
  return (
    <td className="pf-cell" colSpan={span} headers={headers} data-testid={testId} onPointerEnter={show} onFocus={show} onBlur={() => onShow(null)}>
      {row.hasLog ? (
        <Link className="pf-score" href={runHref(userId, row.runId)} aria-label={`${score} ${boardName(row.board)}`}>
          {score}
        </Link>
      ) : (
        // Focusable, so the readout opens from the keyboard as well.
        <span className="pf-score" tabIndex={0}>
          {score}
        </span>
      )}
      <b className={row.rank <= 3 ? `pf-rank rk-${row.rank}` : 'pf-rank'}>#{row.rank}</b>
      {top !== null && <span className="pf-pct">{top}</span>}
    </td>
  );
}

/** What the readout says of a best: its board, `top n%` (50 or under) and its day. */
function Readout({ row }: { row: BestRow | null }): ReactElement {
  const top = row === null ? null : topLabel(row.rank, row.total);
  return (
    <span className="pf-readout" data-testid="bests-readout" aria-live="polite">
      {row && (
        <>
          {boardName(row.board)}
          {top && <b>{top}</b>}
          <span>{easternDay(row.at)}</span>
        </>
      )}
    </span>
  );
}

/** Verified bests: a table of the timed drills by length, then clusters at its count; `-` with none. */
export function Bests({ part, userId, onRetry }: { part: Part<BestRow[]>; userId: string; onRetry: () => void }): ReactElement {
  const [on, setOn] = useState<BestRow | null>(null);
  return (
    <section className="pf-bests" data-testid="profile-bests">
      <div className="pf-hrow">
        <h2 className="pf-h">bests</h2>
        <Readout row={on} />
      </div>
      {part.state === 'loading' && <span className="pf-dim">{DASH}</span>}
      {part.state === 'failed' && <Failed onRetry={onRetry} testId="bests-failed" />}
      {part.state === 'ok' && part.data.length === 0 && (
        <span className="pf-dim" data-testid="bests-unranked">
          unranked
        </span>
      )}
      {part.state === 'ok' && part.data.length > 0 && <Grid rows={part.data} userId={userId} onShow={setOn} />}
    </section>
  );
}

function Grid({ rows, userId, onShow }: { rows: readonly BestRow[]; userId: string; onShow: (r: BestRow | null) => void }): ReactElement {
  const g = bestsGrid(rows);
  const clustersId = useId();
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
        {/* A drill the player has no best of yet takes no row. */}
        {g.rows
          .filter((r) => r.cells.some((c) => c !== null))
          .map((r) => (
            <tr key={r.drill}>
              <th scope="row">
                {drillName(r.drill)}
                {tableUnit(r.drill) !== '' && <span className="pf-unit">{tableUnit(r.drill)}</span>}
              </th>
              {r.cells.map((c, i) => (
                <Cell key={BOARD_LENGTHS[i]} row={c} userId={userId} testId={`best-${r.drill}-${BOARD_LENGTHS[i]}`} onShow={onShow} />
              ))}
            </tr>
          ))}
      </tbody>
      {/* Clusters is played to a count, not for seconds: its count under its name, its best across the lengths. */}
      {g.clusters !== null && (
        <tbody className="pf-bfixed">
          <tr>
            <th scope="row" id={clustersId}>
              {drillName('clusters')}
              <span className="pf-unit">{runLabel('clusters', 0)}</span>
            </th>
            <Cell row={g.clusters} userId={userId} testId="best-clusters" onShow={onShow} span={BOARD_LENGTHS.length} headers={clustersId} />
          </tr>
        </tbody>
      )}
    </table>
  );
}
