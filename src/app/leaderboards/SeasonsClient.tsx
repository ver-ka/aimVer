'use client';

import Link from 'next/link';
import { useEffect, useMemo, useState, type ReactElement } from 'react';
import type { Res, SeasonPodium } from '../../account/backend';
import { loadBackend } from '../../account/client';
import { Button } from '../components/Button';
import { DASH } from '../components/dash';
import { ERROR_TEXT } from './logic';
import { seasonsView } from './seasons';

// The past seasons page: each finished month newest first, each board's top three as links to their
// profiles (not prefetched, as the board's rows). The read has its own failure, with its own retry.
// Styles: `.ss-*` in ui.css.

type Read = { key: number; res: Res<SeasonPodium[]> } | null;

const FAILED = { ok: false, error: 'failed' } as const;
const OFFLINE = { ok: false, error: 'offline' } as const;

/** The read, which never rejects: no backend is `offline`, a thrown call `failed`. */
async function readSeasons(): Promise<Res<SeasonPodium[]>> {
  try {
    const b = await loadBackend();
    return b === null ? OFFLINE : await b.seasons();
  } catch {
    return FAILED;
  }
}

export function SeasonsClient(): ReactElement {
  const [tries, setTries] = useState(0);
  const [read, setRead] = useState<Read>(null);
  useEffect(() => {
    let alive = true;
    void readSeasons().then((res) => alive && setRead({ key: tries, res }));
    return () => {
      alive = false;
    };
  }, [tries]);
  // An answer of an earlier try is not this one's: the page shows loading until the new read answers.
  const res = read !== null && read.key === tries ? read.res : null;
  const seasons = useMemo(() => (res?.ok ? seasonsView(res.data) : []), [res]);
  return (
    <div className="ss">
      <div className="ss-top">
        <h1 className="lb-title">past seasons</h1>
        <nav className="lb-links">
          <Link href="/leaderboards">leaderboard</Link>
        </nav>
      </div>
      {res === null && <span className="lb-dim">{DASH}</span>}
      {res !== null && !res.ok && (
        <div className="lb-failed lb-panel" data-testid="seasons-failed">
          <span role="alert">{ERROR_TEXT[res.error]}</span>
          <Button onClick={() => setTries((n) => n + 1)}>retry</Button>
        </div>
      )}
      {res?.ok && seasons.length === 0 && (
        <div className="lb-empty lb-panel" data-testid="seasons-empty">
          <span className="state-empty">no seasons</span>
        </div>
      )}
      {seasons.map((s) => (
        <section key={s.month} className="ss-month" data-testid="season" data-month={s.month}>
          <h2 className="ss-h">{s.label}</h2>
          <div className="ss-boards">
            {s.boards.map((b) => (
              <div key={`${b.board.drill}|${b.board.durationMs}`} className="ss-board" data-testid="season-board">
                <span className="ss-label">{b.label}</span>
                <ol className="ss-places">
                  {b.places.map((p) => (
                    <li key={p.rank}>
                      <span className="ss-n">{p.rank}</span>
                      <Link href={`/u/${encodeURIComponent(p.handle)}`} className={`ss-place rk-${p.rank}`} prefetch={false} data-player="">
                        {p.handle}
                      </Link>
                    </li>
                  ))}
                </ol>
              </div>
            ))}
          </div>
        </section>
      ))}
    </div>
  );
}
