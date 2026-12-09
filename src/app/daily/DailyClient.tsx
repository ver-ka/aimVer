'use client';

import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties, type ReactElement } from 'react';
import type { DailyDay, DailyMe, Res } from '../../account/backend';
import type { Board } from '../../account/boards';
import { loadBackend } from '../../account/client';
import { dailyDate, dailyFor, epochOf, type DailyDef, type DailyToday } from '../../daily/def';
import { currentStreak } from '../../daily/streak';
import { TWIST_NAME } from '../../daily/twists';
import type { RunSummary } from '../../store';
import { Button, ButtonLink, IconButton, IconLink } from '../components/Button';
import { DASH } from '../components/dash';
import { DRILL_COLOR } from '../components/DrillCard';
import { ChevronIcon, PlayIcon } from '../components/icons';
import { useAccount } from '../components/useAccount';
import { drillName } from '../copy';
import { BoardTable, type Own, type RowsRead } from '../leaderboards/BoardTable';
import { ERROR_TEXT, pageOf } from '../leaderboards/logic';
import { AUTO_RETRY_MS, useBoardRefresh } from '../leaderboards/useBoardRefresh';
import { runLabel } from '../play/result/stats';
import { DAILY_CLAIM_PROMPT, DAILY_PROMPT } from '../home/daily';
import { useDayRollover } from './useDayRollover';
import { calendarMarks, calendarMonth, dailyHref, dateLabel, dayOf, monthDays, monthLabel, monthOfDay, shiftMonth } from './logic';

// The daily page: a day's board with the player's own row, their streak, a pager of past days and a
// month calendar of the dailies (the days played marked with their rank). The URL is the whole state
// (`?day=12&page=2`). Today's daily is read first: its number bounds the days and numbers the dates.
// The board and the own row (with the streak) are read at once, each failing in its own place with
// its own retry, and re-read in place as the boards are (useBoardRefresh). Styles: `.dl-*` in ui.css.

type TodayRead = { kind: 'reading' } | { kind: 'failed'; error: 'offline' | 'failed' } | { kind: 'none' } | { kind: 'ready'; today: DailyToday };
/** The own row's answer, with the key of what it read: an answer for another day is not shown as this one's. */
type MeRead = { key: string; res: Res<DailyMe> } | null;

const FAILED = { ok: false, error: 'failed' } as const;
const OFFLINE = { ok: false, error: 'offline' } as const;
const WEEKDAYS = ['m', 't', 'w', 't', 'f', 's', 's'];

/** A public read that never rejects: no backend is `offline`, a thrown call `failed`. */
async function read<T>(call: (b: NonNullable<Awaited<ReturnType<typeof loadBackend>>>) => Promise<Res<T>>): Promise<Res<T>> {
  try {
    const b = await loadBackend();
    return b === null ? OFFLINE : await call(b);
  } catch {
    return FAILED;
  }
}

export function DailyClient(): ReactElement {
  const q = useSearchParams();
  const [today, setToday] = useState<TodayRead>({ kind: 'reading' });
  const [tries, setTries] = useState(0);
  useEffect(() => {
    let alive = true;
    void read((b) => b.daily()).then((res) => {
      if (!alive) return;
      // A failed re-read (past midnight, below) keeps the day already shown.
      if (!res.ok) setToday((prev) => (prev.kind === 'ready' ? prev : { kind: 'failed', error: res.error === 'offline' ? 'offline' : 'failed' }));
      else setToday(res.data === null ? { kind: 'none' } : { kind: 'ready', today: res.data });
    });
    return () => {
      alive = false;
    };
  }, [tries]);
  // Left open past midnight: today is read again, so yesterday is no longer called today.
  const reread = useCallback(() => setTries((n) => n + 1), []);
  useDayRollover(today.kind === 'ready' ? today.today.date : null, reread);

  if (today.kind === 'reading')
    return (
      <div className="lb-skel">
        <span className="sr-only" role="status">
          loading
        </span>
      </div>
    );
  if (today.kind === 'failed')
    return (
      <div className="lb-failed lb-panel" data-testid="dl-today-failed">
        <span role="alert">{ERROR_TEXT[today.error]}</span>
        <Button
          onClick={() => {
            setToday({ kind: 'reading' });
            setTries((n) => n + 1);
          }}
        >
          retry
        </Button>
      </div>
    );
  if (today.kind === 'none') return <Lost heading="no daily yet" />;
  const day = dayOf(q.get('day'), today.today.number);
  const epoch = epochOf(today.today);
  const date = day === null || epoch === null ? null : dailyDate(day, epoch);
  const def = date === null || epoch === null ? null : dailyFor(date, epoch);
  if (def === null || epoch === null) return <Lost heading="not found" />;
  return <Daily today={today.today} epoch={epoch} def={def} page={pageOf(q.get('page'))} />;
}

function Lost({ heading }: { heading: string }): ReactElement {
  return (
    <div className="lb-lost" role="alert" data-testid="dl-lost">
      <h1 className="state">{heading}</h1>
      <nav className="lb-links">
        <ButtonLink href="/daily">daily</ButtonLink>
        <ButtonLink href="/">home</ButtonLink>
      </nav>
    </div>
  );
}

function Daily({ today, epoch, def, page }: { today: DailyToday; epoch: string; def: DailyDef; page: number }): ReactElement {
  const account = useAccount();
  const ownId = account.state === 'in' ? account.profile.id : null;
  const day = def.number;
  const isToday = day === today.number;
  const board: Board = useMemo(() => ({ drill: def.drill, durationMs: def.durationMs }), [def.drill, def.durationMs]);
  // `tries` reads both again; `ownTries` the own row alone.
  const [tries, setTries] = useState(0);
  const [ownTries, setOwnTries] = useState(0);
  const [rows, setRows] = useState<RowsRead>(null);
  const [me, setMe] = useState<MeRead>(null);
  const rowsKey = `${day}|${page}|${tries}`;
  const meKey = ownId === null ? null : `${day}|${ownId}|${tries}|${ownTries}`;

  // The re-reads in place: a verified daily run of the day shown, a return to the tab, a timer.
  const matches = useCallback((run: RunSummary) => run.daily === day, [day]);
  const { rev, bump, track, stamp } = useBoardRefresh(matches);
  const autoTries = useRef({ key: '', n: 0 });

  useEffect(() => {
    let alive = true;
    void track(read((b) => b.dailyBoard(day, page))).then((res) => {
      if (!alive) return;
      if (res.ok) stamp();
      // A failed re-read keeps the rows already shown.
      setRows((prev) => (!res.ok && prev?.key === rowsKey && prev.res.ok ? prev : { key: rowsKey, board, period: 'today', page, res }));
    });
    return () => {
      alive = false;
    };
  }, [day, page, board, rowsKey, rev, track, stamp]);

  useEffect(() => {
    if (meKey === null || ownId === null) return;
    let alive = true;
    void track(read((b) => b.dailyMe(day, ownId))).then((res) => {
      if (alive) setMe((prev) => (!res.ok && prev?.key === meKey && prev.res.ok ? prev : { key: meKey, res }));
    });
    return () => {
      alive = false;
    };
  }, [day, ownId, meKey, rev, track]);

  // A failed read of what is shown retries on its own a few times, then waits for the retry button.
  const failed = rows !== null && rows.key === rowsKey && !rows.res.ok;
  useEffect(() => {
    if (!failed) return;
    const t0 = autoTries.current.key === rowsKey ? autoTries.current : (autoTries.current = { key: rowsKey, n: 0 });
    const wait = AUTO_RETRY_MS[t0.n];
    if (wait === undefined) return;
    const t = setTimeout(() => {
      t0.n += 1;
      bump();
    }, wait);
    return () => clearTimeout(t);
  }, [failed, rowsKey, rows, bump]);

  const meRes = meKey !== null && me?.key === meKey ? me.res : null;
  const own: Res<Own | null> | 'loading' | null = meKey === null ? null : meRes === null ? 'loading' : meRes.ok ? { ok: true, data: meRes.data.own } : meRes;

  return (
    <div className="dl-in" style={{ '--c': DRILL_COLOR[def.drill] } as CSSProperties}>
      <header className="dl-head">
        <div className="dl-titles">
          <h1 className="dl-title">daily #{day}</h1>
          <ul className="dl-tags" data-testid="dl-tags">
            <li>{drillName(def.drill)}</li>
            <li>{runLabel(def.drill, def.durationMs)}</li>
            <li>{TWIST_NAME[def.twist]}</li>
          </ul>
        </div>
        <div className="dl-acts">
          <nav className="dl-pager" aria-label="days" data-testid="dl-pager">
            {day > 1 ? (
              <IconLink href={dailyHref(day - 1, today.number)} className="dl-prev" label="previous day" icon={<ChevronIcon dir="left" />} scroll={false} />
            ) : (
              <span className="dl-gap" />
            )}
            <span className="dl-date" data-testid="dl-date">
              {isToday ? 'today' : dateLabel(def.date)}
            </span>
            {!isToday ? (
              <IconLink href={dailyHref(day + 1, today.number)} className="dl-next" label="next day" icon={<ChevronIcon dir="right" />} scroll={false} />
            ) : (
              <span className="dl-gap" />
            )}
          </nav>
          {isToday && (
            <ButtonLink href="/play/daily" kind="primary" icon={<PlayIcon />} data-testid="dl-play">
              play
            </ButtonLink>
          )}
        </div>
      </header>
      <div className="dl-body">
        <div className="dl-board">
          <BoardTable
            rows={rows}
            rowsKey={rowsKey}
            own={own}
            ownId={ownId}
            onRetry={() => setTries((n) => n + 1)}
            onRetryOwn={() => setOwnTries((n) => n + 1)}
            pageHref={(n) => dailyHref(day, today.number, n)}
            runLinks={false}
          />
        </div>
        <aside className="dl-side">
          <Streak state={account.state} me={meRes} today={today.number} />
          <Calendar epoch={epoch} today={today} shown={day} ownId={ownId} />
        </aside>
      </div>
    </div>
  );
}

/** The streak alive today and the best one, signed in with a handle; else the prompt to sign in. */
function Streak({ state, me, today }: { state: string; me: Res<DailyMe> | null; today: number }): ReactElement {
  if (state !== 'in' && state !== 'loading')
    return (
      <section className="dl-card dl-signin" data-testid="dl-streak">
        <Link href="/account" className="dl-prompt" data-testid="dl-prompt">
          {state === 'claim' ? DAILY_CLAIM_PROMPT : DAILY_PROMPT}
        </Link>
      </section>
    );
  const streak = me?.ok ? me.data.streak : null;
  return (
    <section className="dl-card dl-streak" data-testid="dl-streak" aria-label="streak">
      <div className="dl-stat">
        <b data-testid="dl-streak-now">{streak ? currentStreak(streak, today) : DASH}</b>
        <span>streak</span>
      </div>
      <div className="dl-stat">
        <b data-testid="dl-streak-best">{streak ? streak.best : DASH}</b>
        <span>best streak</span>
      </div>
    </section>
  );
}

/**
 * A month of dailies, monday first: each day that has one links its board, the one shown selected and
 * today ringed; the days the player played carry their rank (`#3`), or a dot when off the board (held).
 * It opens on the shown day's month; its pager walks from day 1's month to today's.
 */
function Calendar({ epoch, today, shown, ownId }: { epoch: string; today: DailyToday; shown: number; ownId: string | null }): ReactElement {
  // The month picked here, while the same day is shown; another day shown opens on its own month.
  const [pick, setPick] = useState<{ shown: number; month: string } | null>(null);
  const month = pick !== null && pick.shown === shown ? pick.month : monthOfDay(shown, epoch);
  const setMonth = (m: string) => setPick({ shown, month: m });
  const grid = useMemo(() => calendarMonth(month, epoch, today.number), [month, epoch, today.number]);
  const span = useMemo(() => monthDays(month, epoch, today.number), [month, epoch, today.number]);
  const [days, setDays] = useState<{ key: string; res: Res<DailyDay[]> } | null>(null);
  const daysKey = ownId === null || span === null ? null : `${ownId}|${span.from}|${span.to}`;
  useEffect(() => {
    if (daysKey === null || ownId === null || span === null) return;
    let alive = true;
    void read((b) => b.dailyDays(span.from, span.to, ownId)).then((res) => {
      if (alive) setDays({ key: daysKey, res });
    });
    return () => {
      alive = false;
    };
  }, [daysKey, ownId, span]);
  const marks = useMemo(() => (days !== null && days.key === daysKey && days.res.ok ? calendarMarks(days.res.data) : new Map()), [days, daysKey]);
  const prev = shiftMonth(month, -1, epoch, today.number);
  const next = shiftMonth(month, 1, epoch, today.number);

  return (
    <section className="dl-card dl-cal" data-testid="dl-calendar" aria-label="past dailies">
      <div className="dl-cal-head">
        <h2 className="dl-cal-h" data-testid="dl-month">
          {monthLabel(month)}
        </h2>
        <div className="dl-cal-nav">
          <IconButton label="previous month" icon={<ChevronIcon dir="left" />} disabled={prev === null} onClick={() => prev && setMonth(prev)} />
          <IconButton label="next month" icon={<ChevronIcon dir="right" />} disabled={next === null} onClick={() => next && setMonth(next)} className="dl-cal-next" />
        </div>
      </div>
      <div className="dl-grid">
        <div className="dl-week dl-wd" aria-hidden="true">
          {WEEKDAYS.map((w, i) => (
            <span key={i}>{w}</span>
          ))}
        </div>
        {grid.weeks.map((week, i) => (
          <div className="dl-week" key={i}>
            {week.map((c, j) => {
              if (c === null || c.day === null)
                return <span key={j} className={c === null ? 'dl-cell dl-out' : 'dl-cell dl-none'} />;
              const mark = marks.get(c.day);
              const label = [`daily #${c.day}`, dateLabel(c.date), ...(c.day === today.number ? ['today'] : []), ...(mark ? [mark.label] : [])].join(' · ');
              const cls = ['dl-cell', 'dl-day', c.day === shown && 'on', c.day === today.number && 'dl-today', mark && 'dl-played', mark?.podium && `rk-${mark.podium}`].filter(Boolean).join(' ');
              return (
                <span key={j}>
                  <Link
                    href={dailyHref(c.day, today.number)}
                    className={cls}
                    aria-current={c.day === shown ? 'page' : undefined}
                    data-day={c.day}
                    data-testid="dl-day"
                    prefetch={false}
                    scroll={false}
                  >
                    <span className="sr-only">{label}</span>
                    <span className="dl-n" aria-hidden="true">
                      {c.day}
                    </span>
                    <span className="dl-mark" aria-hidden="true" data-testid={mark ? 'dl-mark' : undefined}>
                      {mark ? (mark.text ?? <i className="dl-dot" />) : null}
                    </span>
                  </Link>
                </span>
              );
            })}
          </div>
        ))}
      </div>
    </section>
  );
}
