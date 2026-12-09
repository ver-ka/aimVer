'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import { loadBackend } from '../../../account/client';
import type { DailyToday } from '../../../daily/def';
import { useAccount } from '../../components/useAccount';
import PlayClient, { type DailyPlay } from '../[drill]/PlayClient';
import { fill, StartOverlay } from '../ui';

// The daily, played: today's definition read once from the backend (GET /api/daily), then the play
// page's own flow on it (PlayClient's `daily`). A day that ends while the page is open is read again
// when a start finds it over, and the overlay says a new daily is up.

type Read = { kind: 'reading' } | { kind: 'none' } | { kind: 'failed' } | { kind: 'ready'; today: DailyToday };

/** The account's own row of daily `day`, as read for `userId`. */
interface Mine {
  userId: string;
  day: number;
  score: number | null;
}

const noop = () => {};
/** A re-read that answers the day that ended is tried again once, after this. */
export const SAME_DAY_RETRY_MS = 2_000;

export default function DailyPlayClient() {
  const [read, setRead] = useState<Read>({ kind: 'reading' });
  /**
   * Bumped to read the daily again (retry, or a new day), with the daily that ended while shown when a
   * new day is asked for: a read that still answers it is tried once more, then fails.
   */
  const [reads, setReads] = useState<{ n: number; ended: number | null; tries: number }>({ n: 0, ended: null, tries: 0 });
  /** The daily now shown replaced one that ended while the page was open. */
  const [fresh, setFresh] = useState(false);

  useEffect(() => {
    let alive = true;
    let again: ReturnType<typeof setTimeout> | undefined;
    void loadBackend()
      .then((b) => (b ? b.daily() : null))
      .catch(() => null)
      .then((r) => {
        if (!alive) return;
        if (r !== null && r.ok && r.data !== null && r.data.number === reads.ended) {
          // The server still answers the day that ended (an edge's clock a few seconds behind): once more
          // shortly, then `failed` with its retry, so a start never does nothing.
          if (reads.tries < 1) {
            again = setTimeout(() => setReads((x) => ({ ...x, n: x.n + 1, tries: x.tries + 1 })), SAME_DAY_RETRY_MS);
            return;
          }
          setFresh(false);
          setRead({ kind: 'failed' });
          return;
        }
        if (r === null || !r.ok) setRead({ kind: 'failed' });
        else setRead(r.data === null ? { kind: 'none' } : { kind: 'ready', today: r.data });
      });
    return () => {
      alive = false;
      clearTimeout(again);
    };
  }, [reads]);

  const retry = useCallback(() => {
    setRead({ kind: 'reading' });
    setReads((x) => ({ n: x.n + 1, ended: null, tries: 0 }));
  }, []);

  const shownNumber = read.kind === 'ready' ? read.today.number : null;
  const onNewDay = useCallback(() => {
    setFresh(true);
    setReads((x) => ({ n: x.n + 1, ended: shownNumber, tries: 0 }));
  }, [shownNumber]);

  // The account's own score on today's board: the overlay's best when signed in with a handle.
  const account = useAccount();
  const userId = account.state === 'in' ? account.profile.id : null;
  const day = read.kind === 'ready' ? read.today.number : null;
  const [mine, setMine] = useState<Mine | null>(null);
  const [meReads, setMeReads] = useState(0);
  useEffect(() => {
    if (userId === null || day === null) return;
    let alive = true;
    void loadBackend()
      .then((b) => b?.dailyMe(day, userId))
      .then((r) => {
        if (alive && r?.ok) setMine({ userId, day, score: r.data.own?.row.score ?? null });
      })
      .catch(() => undefined);
    return () => {
      alive = false;
    };
  }, [userId, day, meReads]);
  const onCounted = useCallback(() => setMeReads((n) => n + 1), []);
  const best = mine !== null && mine.userId === userId && mine.day === day ? mine.score : null;

  const today = read.kind === 'ready' ? read.today : null;
  const daily = useMemo<DailyPlay | null>(() => (today ? { today, best, fresh, onNewDay, onCounted } : null), [today, best, fresh, onNewDay, onCounted]);

  if (daily === null) {
    const status = read.kind === 'none' ? { text: 'no daily yet' } : read.kind === 'failed' ? { text: 'failed', retry } : undefined;
    return (
      <div style={{ ...fill, background: 'var(--stage-ground)' }}>
        <StartOverlay heading="daily" ready={false} onStart={noop} best={null} status={status} />
      </div>
    );
  }
  // A new daily is a new run page: its drill, length and twist may all differ.
  return <PlayClient key={daily.today.number} drill={daily.today.drill} daily={daily} />;
}
