import Link from 'next/link';
import type { ReactElement } from 'react';
import type { BoardRow, Res } from '../../account/backend';
import { topPercent, type Board } from '../../account/boards';
import { PERIOD_LABEL, utcDay, type Period } from '../../account/periods';
import { Avatar } from '../components/Avatar';
import { Flag } from '../components/Flag';
import { compactScore } from '../history/logic';
import { formatCm360 } from '../settings/logic';
import { accCell, boardHref, pageCount, pinned } from './logic';

// A board's page as a table: rank, player, score, accuracy, cm/360 and the UTC day (pre-flight N19).
// Ranks 1 to 3 in the podium colours. A score opens its run when the log is stored. The signed-in
// player's row, when not on this page, is pinned under the rows with its rank and `top n%`.

export type Own = { row: BoardRow; total: number };
type Page = { rows: BoardRow[]; total: number };

interface Props {
  board: Board;
  period: Period;
  page: number;
  /** The last answer and what it was for: shown dimmed while another page loads. */
  rows: { key: string; res: Res<Page> } | null;
  rowsKey: string;
  /** null signed out; 'loading' until read. */
  own: Res<Own | null> | 'loading' | null;
  ownId: string | null;
  onRetry: () => void;
  onRetryOwn: () => void;
}

export function BoardTable({ board, period, page, rows, rowsKey, own, ownId, onRetry, onRetryOwn }: Props): ReactElement {
  const current = rows?.key === rowsKey ? rows.res : null;
  if (current !== null && !current.ok) return <Failed testId="lb-failed" label={current.error} onRetry={onRetry} panel />;
  // Nothing for this board yet: the last page read, dimmed, or a dash.
  const data = current !== null ? current.data : rows?.res.ok ? rows.res.data : null;
  if (data === null) return <span className="lb-dim lb-wait">–</span>;
  const stale = current === null;
  const pin = stale || own === null || own === 'loading' ? null : own;
  const pinRow = pin?.ok ? pinned(data.rows, pin.data) : null;
  const pages = pageCount(data.total);

  return (
    <section className={stale ? 'lb-board lb-stale' : 'lb-board'} aria-busy={stale}>
      {data.rows.length === 0 ? (
        <div className="lb-empty lb-panel" data-testid="lb-empty">
          <b>-</b>
          <span>{period === 'all' ? 'no runs' : `no runs ${PERIOD_LABEL[period]}`}</span>
        </div>
      ) : (
        <table className="lb-table" data-testid="lb-table">
          <thead>
            <tr>
              <th scope="col" className="lb-rank">
                #
              </th>
              <th scope="col" className="lb-player">
                player
              </th>
              <th scope="col" className="lb-num lb-score">
                score
                {board.drill === 'flicks' && <span className="lb-unit">bits/s</span>}
              </th>
              <th scope="col" className="lb-num lb-acc">
                acc
              </th>
              <th scope="col" className="lb-num lb-cm">
                cm/360
              </th>
              <th scope="col" className="lb-num lb-date">
                date
              </th>
            </tr>
          </thead>
          <tbody>
            {data.rows.map((r) => (
              <Row key={r.userId} row={r} board={board} me={r.userId === ownId} />
            ))}
          </tbody>
          {pinRow !== null && (
            <tfoot>
              <Row row={pinRow.row} board={board} me pinnedTotal={pinRow.total} />
            </tfoot>
          )}
        </table>
      )}
      {pin !== null && !pin.ok && <Failed testId="lb-own-failed" label={pin.error} onRetry={onRetryOwn} />}
      {data.total > 0 && (
        <div className="lb-foot">
          <span className="lb-dim">{data.total} players</span>
          <nav className="lb-pager" data-testid="lb-pager" aria-label="pages">
            <PageLink href={page > 1 ? boardHref(board, period, Math.min(page - 1, pages)) : null}>prev</PageLink>
            <span className="lb-page" data-testid="lb-page">
              {page} / {pages}
            </span>
            <PageLink href={page < pages ? boardHref(board, period, page + 1) : null}>next</PageLink>
          </nav>
        </div>
      )}
    </section>
  );
}

function Row({ row, board, me, pinnedTotal }: { row: BoardRow; board: Board; me: boolean; pinnedTotal?: number }): ReactElement {
  const podium = row.rank <= 3 ? ` lb-r${row.rank}` : '';
  const pin = pinnedTotal !== undefined;
  const score = compactScore(board.drill, row.score);
  return (
    <tr className={`lb-tr${podium}${me ? ' lb-me' : ''}${pin ? ' lb-pin' : ''}`} data-testid={pin ? 'lb-pinned' : 'lb-row'}>
      <td className="lb-rank" data-testid="lb-rank">
        {pin ? `#${row.rank}` : row.rank}
      </td>
      <td className="lb-player">
        <span className="lb-who">
          <Avatar handle={row.handle} url={row.avatarUrl} size={20} />
          <Flag code={row.country} />
          <Link href={`/u/${row.handle}`} className="lb-handle">
            {row.handle}
          </Link>
          {pin && <span className="lb-top">top {topPercent(row.rank, pinnedTotal)}%</span>}
        </span>
      </td>
      <td className="lb-num lb-score" data-testid="lb-score">
        {row.hasLog ? <Link href={`/run/${row.userId}/${row.runId}`}>{score}</Link> : score}
      </td>
      <td className="lb-num lb-acc">{accCell(board.drill, row.accuracy)}</td>
      <td className="lb-num lb-cm">{formatCm360(row.cm360)}</td>
      <td className="lb-num lb-date">{utcDay(row.at)}</td>
    </tr>
  );
}

function PageLink({ href, children }: { href: string | null; children: string }): ReactElement {
  return href === null ? (
    <span className="lb-off" aria-disabled="true">
      {children}
    </span>
  ) : (
    <Link href={href}>{children}</Link>
  );
}

function Failed({ testId, label, onRetry, panel = false }: { testId: string; label: string; onRetry: () => void; panel?: boolean }): ReactElement {
  return (
    <div className={panel ? 'lb-failed lb-panel' : 'lb-failed'} data-testid={testId}>
      <span>{label}</span>
      <button type="button" className="lb-retry" onClick={onRetry}>
        retry
      </button>
    </div>
  );
}
