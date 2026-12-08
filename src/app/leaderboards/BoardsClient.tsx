'use client';

import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { useEffect, useRef, useState, type CSSProperties, type ReactElement, type ReactNode } from 'react';
import type { Res } from '../../account/backend';
import { BOARD_LENGTHS, BOARDS, parseBoard, type Board } from '../../account/boards';
import { loadBackend } from '../../account/client';
import { PERIODS, parsePeriod, periodStart, type Period } from '../../account/periods';
import { CLUSTERS_CAP_MS, type DrillId } from '../../sim';
import { DEFAULT_SETTINGS } from '../../store/settings';
import { ButtonLink } from '../components/Button';
import { DRILL_COLOR } from '../components/DrillCard';
import { drillName } from '../copy';
import { useAccount } from '../components/useAccount';
import { useSettings } from '../components/useSettings';
import { runLabel } from '../play/result/stats';
import { getRun } from '../../store';
import { onAnyRunStatus } from '../../sync/hooks';
import { BoardTable, type Own, type RowsRead } from './BoardTable';
import { PERIOD_NAME, boardHref, pageOf } from './logic';
import { DASH } from '../components/dash';

// The leaderboards page's state and reads. The URL is the whole state: the switches and the pager are
// links. The board's page and the signed-in player's own row are read at once, each failing in its
// own place with its own retry. Styles: `.lb-*` in ui.css.

/** The own row's answer, with the key of what it read: an answer for another board is not shown as this one's. */
type OwnRead = { key: string; res: Res<Own | null> } | null;

const DRILLS: readonly DrillId[] = [...new Set(BOARDS.map((b) => b.drill))];
const FAILED = { ok: false, error: 'failed' } as const;
const OFFLINE = { ok: false, error: 'offline' } as const;
/** A shown board is read again on a verified run, on a return to the tab when older than this, and on a timer while visible. */
export const STALE_MS = 15_000;
export const REFRESH_MS = 60_000;
/** A failed read retries itself after these waits, then leaves the retry button. */
export const AUTO_RETRY_MS = [2_000, 5_000, 15_000] as const;

/** A public read that never rejects: no backend is `offline`, a thrown call `failed`. */
async function read<T>(call: (b: NonNullable<Awaited<ReturnType<typeof loadBackend>>>) => Promise<Res<T>>): Promise<Res<T>> {
  try {
    const b = await loadBackend();
    return b === null ? OFFLINE : await call(b);
  } catch {
    return FAILED;
  }
}

/** The board a drill tab opens: the current length when it has one, else the stored one. */
function drillBoard(drill: DrillId, current: Board, storedMs: number): Board {
  if (drill === 'clusters') return { drill, durationMs: CLUSTERS_CAP_MS };
  return { drill, durationMs: current.drill === 'clusters' ? storedMs : current.durationMs };
}

export function BoardsClient({ segments }: { segments: string[] | undefined }): ReactElement {
  const q = useSearchParams();
  const settings = useSettings();
  const storedMs = settings?.durationMs ?? DEFAULT_SETTINGS.durationMs;
  // A timed drill without a length in the URL opens at the stored length, known after mount.
  const needsLength = (segments?.length ?? 0) < 2 && segments?.[0] !== 'clusters';
  if (needsLength && settings === null) return <span className="lb-dim">{DASH}</span>;
  const board = parseBoard(segments, storedMs);
  if (board === null) return <NotFound />;
  return <Boards board={board} period={parsePeriod(q.get('period'))} page={pageOf(q.get('page'))} storedMs={storedMs} />;
}

function NotFound(): ReactElement {
  return (
    <div className="lb-lost" role="alert">
      <h1 className="state">not found</h1>
      <nav className="lb-links">
        <ButtonLink href="/leaderboards">leaderboard</ButtonLink>
        <ButtonLink href="/">home</ButtonLink>
      </nav>
    </div>
  );
}

function Boards({ board, period, page, storedMs }: { board: Board; period: Period; page: number; storedMs: number }): ReactElement {
  const account = useAccount();
  const ownId = account.state === 'in' ? account.profile.id : null;
  // `tries` reads both again; `ownTries` the own row alone.
  const [tries, setTries] = useState(0);
  const [ownTries, setOwnTries] = useState(0);
  const [rows, setRows] = useState<RowsRead>(null);
  const [own, setOwn] = useState<OwnRead>(null);

  const at = `${board.drill}|${board.durationMs}|${period}`;
  const rowsKey = `${at}|${page}|${tries}`;
  const ownKey = ownId === null ? null : `${at}|${ownId}|${tries}|${ownTries}`;

  // `rev` re-reads in place: it is not part of either key, so the rows shown stay until the answer comes.
  const [rev, setRev] = useState(0);
  const readAt = useRef(0);
  // At most one re-read in flight: a trigger during one is remembered and runs once after it.
  const inFlight = useRef(0);
  const pending = useRef(false);
  const shown = useRef(board);
  useEffect(() => {
    shown.current = board;
  }, [board]);
  const settled = useRef<() => void>(() => undefined);
  const autoTries = useRef({ key: '', n: 0 });

  useEffect(() => {
    let on = true;
    const again = () => {
      if (inFlight.current > 0) pending.current = true;
      else setRev((n) => n + 1);
    };
    settled.current = () => {
      if (inFlight.current === 0 && pending.current) {
        pending.current = false;
        setRev((n) => n + 1);
      }
    };
    const visible = () => document.visibilityState === 'visible';
    // Only a verified run of the board shown re-reads it: the status carries a run id, the board is in
    // the local run (one get by id). The status may come from another tab (hooks.ts): a hidden board
    // reads nothing then, and is marked stale so it reads once the player returns (onVisible).
    const offStatus = onAnyRunStatus((id, s) => {
      if (s.state !== 'verified') return;
      void getRun(id).then((run) => {
        const b = shown.current;
        if (!on || !run || run.drill !== b.drill || (b.drill !== 'clusters' && run.durationMs !== b.durationMs)) return;
        if (visible()) again();
        else readAt.current = 0;
      });
    });
    const onVisible = () => visible() && Date.now() - readAt.current > STALE_MS && again();
    document.addEventListener('visibilitychange', onVisible);
    const timer = setInterval(() => visible() && again(), REFRESH_MS);
    return () => {
      on = false;
      settled.current = () => undefined;
      offStatus();
      document.removeEventListener('visibilitychange', onVisible);
      clearInterval(timer);
    };
  }, []);

  const { drill, durationMs } = board;
  useEffect(() => {
    let alive = true;
    const since = periodStart(period, new Date());
    const of: Board = { drill, durationMs };
    inFlight.current += 1;
    void read((b) => b.board(of, since, page)).then((res) => {
      inFlight.current -= 1;
      settled.current();
      if (!alive) return;
      if (res.ok) readAt.current = Date.now();
      // A failed re-read keeps the rows already shown.
      setRows((prev) => (!res.ok && prev?.key === rowsKey && prev.res.ok ? prev : { key: rowsKey, board: of, period, page, res }));
    });
    return () => {
      alive = false;
    };
  }, [drill, durationMs, period, page, rowsKey, rev]);

  useEffect(() => {
    if (ownKey === null || ownId === null) return;
    let alive = true;
    const since = periodStart(period, new Date());
    inFlight.current += 1;
    void read((b) => b.boardRank({ drill, durationMs }, since, ownId)).then((res) => {
      inFlight.current -= 1;
      settled.current();
      if (alive) setOwn((prev) => (!res.ok && prev?.key === ownKey && prev.res.ok ? prev : { key: ownKey, res }));
    });
    return () => {
      alive = false;
    };
  }, [drill, durationMs, period, ownId, ownKey, rev]);

  // A failed read of what is shown retries on its own a few times, then waits for the retry button.
  const failed = rows !== null && rows.key === rowsKey && !rows.res.ok;
  useEffect(() => {
    if (!failed) return;
    const tries = autoTries.current.key === rowsKey ? autoTries.current : (autoTries.current = { key: rowsKey, n: 0 });
    const wait = AUTO_RETRY_MS[tries.n];
    if (wait === undefined) return;
    const t = setTimeout(() => {
      tries.n += 1;
      setRev((n) => n + 1);
    }, wait);
    return () => clearTimeout(t);
  }, [failed, rowsKey, rows]);

  return (
    // The board wears its drill's colour (the home card's): its title, its switches and the own row.
    <div className="lb-in" style={{ '--c': DRILL_COLOR[board.drill] } as CSSProperties}>
      <div className="lb-controls">
        <div className="lb-row">
          <h1 className="lb-title">
            {drillName(board.drill)} <span>{runLabel(board.drill, board.durationMs)}</span>
          </h1>
          <div className="lb-when">
            <Switch testId="lb-periods" label="period" area="lb-periods">
              {PERIODS.map((p) => (
                <SwitchLink key={p} href={boardHref(board, p)} on={p === period}>
                  {PERIOD_NAME[p]}
                </SwitchLink>
              ))}
            </Switch>
            <Link href="/leaderboards/seasons" className="lb-seasons" data-testid="lb-seasons" prefetch={false}>
              past seasons
            </Link>
          </div>
        </div>
        <div className="lb-row">
          <Switch testId="lb-drills" label="drill" area="lb-drills">
            {DRILLS.map((d) => (
              <SwitchLink key={d} href={boardHref(drillBoard(d, board, storedMs), period)} on={d === board.drill}>
                {drillName(d)}
              </SwitchLink>
            ))}
          </Switch>
          <Switch testId="lb-lengths" label="length" area="lb-lengths">
            {board.drill === 'clusters' ? (
              <SwitchLink href={boardHref(board, period)} on>
                {runLabel('clusters', CLUSTERS_CAP_MS)}
              </SwitchLink>
            ) : (
              BOARD_LENGTHS.map((ms) => (
                <SwitchLink key={ms} href={boardHref({ drill: board.drill, durationMs: ms }, period)} on={ms === board.durationMs}>
                  {runLabel(board.drill, ms)}
                </SwitchLink>
              ))
            )}
          </Switch>
        </div>
      </div>
      <BoardTable
        rows={rows}
        rowsKey={rowsKey}
        own={ownKey === null ? null : own?.key === ownKey ? own.res : 'loading'}
        ownId={ownId}
        onRetry={() => setTries((n) => n + 1)}
        onRetryOwn={() => setOwnTries((n) => n + 1)}
      />
    </div>
  );
}

function Switch({ testId, label, area, children }: { testId: string; label: string; area: string; children: ReactNode }): ReactElement {
  return (
    <div role="group" className={`seg lb-switch ${area}`} data-testid={testId} aria-label={label}>
      {children}
    </div>
  );
}

function SwitchLink({ href, on, children }: { href: string; on: boolean; children: ReactNode }): ReactElement {
  return (
    <Link href={href} className={on ? 'on' : undefined} aria-current={on ? 'page' : undefined} scroll={false}>
      {children}
    </Link>
  );
}
