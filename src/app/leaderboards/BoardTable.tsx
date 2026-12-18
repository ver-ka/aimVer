import Link from 'next/link';
import { useId, type ReactElement } from 'react';
import type { BoardRow, Res } from '../../account/backend';
import { badgeDef, badgeTitle, type BadgeId } from '../../account/badges';
import type { Board } from '../../account/boards';
import { type Period } from '../../account/periods';
import { easternDay } from '../../time/eastern';
import type { SupporterTier } from '../../account/supporter';
import { Avatar } from '../components/Avatar';
import { Flag } from '../components/Flag';
import { Button, IconLink } from '../components/Button';
import { ChevronIcon } from '../components/icons';
import { nameClass, nameColourStyle } from '../components/nameColour';
import { tipHandlers, useTipClosers } from '../components/tips';
import { compactScore } from '../history/logic';
import { formatCm360 } from '../settings/logic';
import { BadgeIcon } from '../u/parts/BadgeIcon';
import { ERROR_TEXT, accCell, boardHref, ownTop, pageCount, pinned, runHref, tableUnit } from './logic';

// A board's page as a table: rank, player, score, accuracy, cm/360 and the Eastern day (pre-flight N19).
// Ranks 1 to 3 in the podium colours. A score opens its run when the log is stored. The signed-in
// player's row, in place or pinned under the rows, carries `top n%` on the all-time board (20 players
// or more, 50 or under, as on the profile). A row's links are not prefetched: a page of 100 rows would ask the server
// for a profile and a run per row in view.

export type Own = { row: BoardRow; total: number };
/** Empty rows drawn while the first page loads. */
const SKELETON_ROWS = 12;
type Page = { rows: BoardRow[]; total: number };
/**
 * The last board page read and what it was read for. While another loads, it stays on screen dimmed
 * and inert, drawn as the board it was read for, never as the one loading.
 */
export type RowsRead = { key: string; board: Board; period: Period; page: number; res: Res<Page> } | null;

interface Props {
  rows: RowsRead;
  /** What the page shows now: a read of another key is stale. */
  rowsKey: string;
  /** null signed out; 'loading' until read. */
  own: Res<Own | null> | 'loading' | null;
  ownId: string | null;
  onRetry: () => void;
  onRetryOwn: () => void;
  /** The pager's link to a page: the board's own (boardHref) unless given. */
  pageHref?: (page: number) => string;
  /** False: no score opens a run page (a daily run keeps no log and has none). */
  runLinks?: boolean;
}

export function BoardTable({ rows, rowsKey, own, ownId, onRetry, onRetryOwn, pageHref, runLinks = true }: Props): ReactElement {
  // a press elsewhere closes a row badge's tip; a resize places the one showing
  useTipClosers('.lb-badge', TIP);
  // Until the first page arrives: the table's place in its shape, its header line's height and empty rows.
  if (rows === null || (rows.key !== rowsKey && !rows.res.ok))
    return (
      <div className="lb-skel">
        <span className="sr-only" role="status">
          loading
        </span>
        {Array.from({ length: SKELETON_ROWS }, (_, i) => (
          <i key={i} aria-hidden="true" />
        ))}
      </div>
    );
  const { board, period, page, res } = rows;
  if (!res.ok) return <Failed testId="lb-failed" label={ERROR_TEXT[res.error]} onRetry={onRetry} panel />;
  const data = res.data;
  const stale = rows.key !== rowsKey;
  const pin = stale || own === null || own === 'loading' ? null : own;
  const pinRow = pin?.ok ? pinned(data.rows, pin.data) : null;
  const pages = pageCount(data.total);
  const empty = data.rows.length === 0;
  const hrefOf = pageHref ?? ((n: number) => boardHref(board, period, n));

  return (
    <section className={stale ? 'lb-board lb-stale' : 'lb-board'} aria-busy={stale} inert={stale}>
      {empty && (
        <div className="lb-empty lb-panel" data-testid="lb-empty">
          <span className="state-empty">no scores</span>
        </div>
      )}
      {/* Past the last page the own row still shows, under the empty page. */}
      {(!empty || pinRow !== null) && (
        <table className={empty ? 'lb-table lb-pinonly' : 'lb-table'} data-testid="lb-table">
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
                {tableUnit(board.drill) !== '' && <span className="lb-unit">{tableUnit(board.drill)}</span>}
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
              <Row key={r.userId} row={r} board={board} me={r.userId === ownId} top={r.userId === ownId ? ownTop(period, r.rank, data.total) : null} runLink={runLinks} />
            ))}
          </tbody>
          {pinRow !== null && (
            <tfoot>
              <Row row={pinRow.row} board={board} me pin top={ownTop(period, pinRow.row.rank, pinRow.total)} runLink={runLinks} />
            </tfoot>
          )}
        </table>
      )}
      {pin !== null && !pin.ok && <Failed testId="lb-own-failed" label={ERROR_TEXT[pin.error]} onRetry={onRetryOwn} />}
      {data.total > 0 && (
        <div className="lb-foot">
          <span className="lb-dim" role="status">
            {data.total} players
          </span>
          <nav className="lb-pager" data-testid="lb-pager" aria-label="pages">
            {/* prev, the page and next keep their places whether or not prev and next show */}
            {page > 1 && (
              <IconLink href={hrefOf(Math.min(page - 1, pages))} className="lb-prev" label="previous page" icon={<ChevronIcon dir="left" />} />
            )}
            <span className="lb-page" data-testid="lb-page">
              {page} / {pages}
            </span>
            {page < pages && (
              <IconLink href={hrefOf(page + 1)} className="lb-next" label="next page" icon={<ChevronIcon dir="right" />} />
            )}
          </nav>
        </div>
      )}
    </section>
  );
}

function Row({ row, board, me, pin = false, top, runLink }: { row: BoardRow; board: Board; me: boolean; pin?: boolean; top: string | null; runLink: boolean }): ReactElement {
  const id = useId();
  const podium = row.rank <= 3 ? ` lb-r${row.rank}` : '';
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
          <Link
            href={`/u/${encodeURIComponent(row.handle)}`}
            className={`lb-handle ${nameClass(row.nameColour)}`.trim()}
            style={nameColourStyle(row.nameColour)}
            id={`${id}h`}
            prefetch={false}
            data-player=""
          >
            {row.handle}
          </Link>
          {row.badge !== null && <RowBadge id={row.badge} tier={row.badgeTier} />}
          {top !== null && <span className="lb-top">{top}</span>}
        </span>
      </td>
      <td className="lb-num lb-score" data-testid="lb-score">
        {row.hasLog && runLink ? (
          // Named by its score and player (`8750 lazy_fox`), from the cells themselves.
          <Link href={runHref(row.userId, row.runId)} id={`${id}s`} aria-labelledby={`${id}s ${id}h`} prefetch={false}>
            {score}
          </Link>
        ) : (
          score
        )}
      </td>
      <td className="lb-num lb-acc">{accCell(board.drill, row.accuracy)}</td>
      <td className="lb-num lb-cm">{formatCm360(row.cm360)}</td>
      <td className="lb-num lb-date">{easternDay(row.at)}</td>
    </tr>
  );
}

const TIP = { tip: '.lb-tip' };
const TIP_HANDLERS = tipHandlers(TIP);

/**
 * The one badge a row shows beside its handle (the player's pick while earned, none otherwise; the
 * board read carries it): its small ring in its colour, named `<name> badge` (so `#1` or `top 10` is
 * never heard as the row's own rank). Out of the tab order (a page would hold 100 more stops): hover, a
 * tap or a click shows its tip above it, as on the profile: its name and what it is for (hidden from
 * screen readers, which read the name in the row). The supporter badge is drawn at its tier, its tip's
 * name with the tier's months (`supporter · 6+ months`).
 */
function RowBadge({ id, tier }: { id: BadgeId; tier: SupporterTier | null }): ReactElement {
  const { name, about } = badgeDef(id);
  return (
    <span className="lb-badge" role="img" aria-label={`${name} badge`} tabIndex={-1} data-testid="lb-badge" data-badge={id} {...TIP_HANDLERS}>
      <BadgeIcon id={id} size="small" tier={tier} />
      <span className="lb-tip" aria-hidden="true">
        <span className="lb-tip-name">{badgeTitle(id, tier)}</span>
        <span className="lb-tip-about">{about}</span>
      </span>
    </span>
  );
}

function Failed({ testId, label, onRetry, panel = false }: { testId: string; label: string; onRetry: () => void; panel?: boolean }): ReactElement {
  return (
    <div className={panel ? 'lb-failed lb-panel' : 'lb-failed'} data-testid={testId}>
      <span role="alert">{label}</span>
      <Button onClick={onRetry}>retry</Button>
    </div>
  );
}
