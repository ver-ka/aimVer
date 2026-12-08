'use client';

import Link from 'next/link';
import { useEffect, useState, type ReactElement } from 'react';
import type { Backend, PublicRun, Res } from '../../../../account/backend';
import { isBoard } from '../../../../account/boards';
import { loadBackend } from '../../../../account/client';
import { utcDay } from '../../../../account/periods';
import { UUID } from '../../../../account/summary';
import type { RunAnalysis } from '../../../../stats';
import { isCurrentRun } from '../../../../store';
import type { RunStatus } from '../../../../sync/hooks';
import { Button, ButtonLink } from '../../../components/Button';
import { drillName } from '../../../copy';
import { Avatar } from '../../../components/Avatar';
import { Flag } from '../../../components/Flag';
import { useAccount } from '../../../components/useAccount';
import { boardHref } from '../../../leaderboards/logic';
import { ResultNumbers, RunDetail, RunResultPanel } from '../../../play/result/RunDetail';
import { runShareUrl } from '../../../play/result/share';
import { runLabel } from '../../../play/result/stats';
import { formatCm360 } from '../../../settings/logic';
import { replayStored } from './replay';
import { DASH } from '../../../components/dash';

// Another player's (or one's own) board run, read-only, from the account's public reads: the stored
// summary's numbers, and the graph, hit map and stats replayed from its stored log when that replays
// to the same score. Nothing is saved, and nothing here starts a run. Styles: `.rn-*` in ui.css.

interface Shown {
  backend: Backend;
  run: PublicRun;
  avatarUrl: string | null;
  country: string | null;
  /** The run's place on its board (all time): verified (it is counted), its rank null while unknown or unread. */
  rank: RunStatus;
}

type View = { state: 'loading' } | { state: 'missing' } | { state: 'error'; error: 'offline' | 'failed' } | ({ state: 'ok' } & Shown);

/** The stored log: reading or replaying, none (or not this run's numbers), its analysis, or why it could not be read. */
type LogView = { state: 'loading' } | { state: 'none' } | { state: 'ok'; analysis: RunAnalysis } | { state: 'error'; error: 'offline' | 'failed' };

/** The two ways a read fails, as shown. */
const ERROR_TEXT = { offline: 'offline', failed: 'failed' } as const;

const FAILED = { ok: false, error: 'failed' } as const;

/** A read that never rejects: a thrown call is `failed`. */
function safe<T>(read: () => Promise<Res<T>>): Promise<Res<T>> {
  try {
    return read().catch(() => FAILED);
  } catch {
    return Promise.resolve(FAILED);
  }
}

async function load(user: string, id: string): Promise<View> {
  const backend = await loadBackend().catch(() => null);
  if (backend === null) return { state: 'error', error: 'offline' };
  const r = await safe(() => backend.run(user, id));
  if (!r.ok) return { state: 'error', error: r.error };
  // Only counted runs answer (held, hidden, banned and unverified ones do not), and each is on a board.
  const run = r.data;
  if (run === null || !isBoard(run.summary)) return { state: 'missing' };
  // The player's avatar and country come with the run (public_run); only the rank is read besides.
  const bests = await safe(() => backend.bests(user));
  // The bests could not be read: counted, its place unknown (`ranked`).
  let rank: RunStatus = { state: 'verified', rank: null, total: null };
  if (bests.ok) {
    // A run that is not the player's best on its board holds no place there: `-`.
    const row = bests.data.find((b) => b.runId === id && b.board.drill === run.summary.drill && b.board.durationMs === run.summary.durationMs);
    rank = row ? { state: 'verified', rank: row.rank, total: row.total } : { state: 'verified', rank: null, total: null, placed: false };
  }
  return { state: 'ok', backend, run, avatarUrl: run.avatarUrl, country: run.country, rank };
}

export function RunClient({ user, id }: { user: string; id: string }): ReactElement {
  // Only well-formed ids are looked up: anything else is no run.
  const valid = UUID.test(user) && UUID.test(id);
  const [view, setView] = useState<View>(valid ? { state: 'loading' } : { state: 'missing' });
  const [tries, setTries] = useState(0);

  useEffect(() => {
    if (!valid) return;
    let alive = true;
    void load(user, id).then(
      (v) => alive && setView(v),
      () => alive && setView({ state: 'error', error: 'failed' }),
    );
    return () => {
      alive = false;
    };
  }, [user, id, valid, tries]);

  return (
    <main className={view.state === 'ok' ? 'page rn' : 'page rn rn-gone'} data-testid="run">
      <Body
        view={view}
        retry={() => {
          setView({ state: 'loading' });
          setTries((n) => n + 1);
        }}
      />
    </main>
  );
}

function Body({ view, retry }: { view: View; retry: () => void }): ReactElement {
  switch (view.state) {
    case 'loading':
      return <span className="rn-dim">{DASH}</span>;
    case 'missing':
      return (
        <div className="rn-lost" role="alert">
          <h1 className="state">not found</h1>
          <nav className="rn-links">
            <ButtonLink href="/leaderboards">leaderboard</ButtonLink>
            <ButtonLink href="/">home</ButtonLink>
          </nav>
        </div>
      );
    case 'error':
      return (
        <div className="rn-lost" role="alert">
          <h1 className="state">{ERROR_TEXT[view.error]}</h1>
          <Button onClick={retry}>retry</Button>
        </div>
      );
    case 'ok':
      return <RunView key={view.run.summary.id} shown={view} />;
  }
}

function RunView({ shown }: { shown: Shown }): ReactElement {
  const { backend, run } = shown;
  const s = run.summary;
  const account = useAccount();
  const own = (account.state === 'in' || account.state === 'claim' || account.state === 'offline') && account.user.id === run.userId;
  const replayable = run.logPath !== null && isCurrentRun(s);
  const [log, setLog] = useState<LogView>(replayable ? { state: 'loading' } : { state: 'none' });
  const [tries, setTries] = useState(0);

  useEffect(() => {
    const path = run.logPath;
    if (path === null || !replayable) return;
    const abort = new AbortController();
    void (async (): Promise<LogView> => {
      const bytes = await safe(() => backend.log(path));
      if (!bytes.ok) return { state: 'error', error: bytes.error };
      if (bytes.data === null) return { state: 'none' };
      // Left before the log came in: no worker is made (replayStored answers null at once).
      const analysis = await replayStored(bytes.data, abort.signal);
      if (analysis === null) return { state: 'error', error: 'failed' };
      // A log that replays to other numbers is not this run's: the numbers alone.
      return analysis.result.score === s.score ? { state: 'ok', analysis } : { state: 'none' };
    })().then((v) => {
      if (!abort.signal.aborted) setLog(v);
    });
    return () => abort.abort();
  }, [backend, run.logPath, replayable, s.score, tries]);

  const pending =
    log.state === 'loading' ? (
      <span className="rn-wait" data-testid="run-wait" role="status">
        -
      </span>
    ) : log.state === 'error' ? (
      <span className="rn-log" role="alert">
        <span data-testid="run-log">{ERROR_TEXT[log.error]}</span>
        {/* Reading again can help only when the service could not be reached; a log that fails to replay fails again. */}
        {log.error === 'offline' && (
          <Button
            onClick={() => {
              setLog({ state: 'loading' });
              setTries((n) => n + 1);
            }}
          >
            retry
          </Button>
        )}
      </span>
    ) : null;
  const length = runLabel(s.drill, s.durationMs, s.total);

  return (
    <RunResultPanel
      heading={drillName(s.drill)}
      note={length}
      back={{ href: boardHref({ drill: s.drill, durationMs: s.durationMs }, 'all'), label: 'board', name: `board ${drillName(s.drill)} ${length}` }}
      aside={
        <span className="rn-who" data-testid="run-player">
          <Avatar handle={run.handle} url={shown.avatarUrl} size={24} />
          <Flag code={shown.country} />
          <Link href={`/u/${encodeURIComponent(run.handle)}`} className="rn-handle" data-player>
            {run.handle}
          </Link>
          <span className="rn-meta" data-testid="run-day">
            {utcDay(s.at)}
          </span>
          <span className="rn-meta" data-testid="run-cm360">
            {formatCm360(s.cm360)} cm/360
          </span>
        </span>
      }
    >
      <RunDetail
        analysis={log.state === 'ok' ? log.analysis : null}
        pending={pending}
        numbers={
          <ResultNumbers
            drill={s.drill}
            score={s.score}
            accuracy={s.accuracy}
            best={null}
            previous={null}
            newBest={false}
            showBest={false}
            board={shown.rank}
            share={{
              run: { drill: s.drill, durationMs: s.durationMs, score: s.score, handle: own ? null : run.handle },
              url: runShareUrl(location.origin, run.userId, s.id),
            }}
          />
        }
      />
    </RunResultPanel>
  );
}
