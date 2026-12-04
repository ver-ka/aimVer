'use client';

import Link from 'next/link';
import { useCallback, useEffect, useMemo, useState, type ReactElement } from 'react';
import type { Backend, BestRow, ProfilePage, RecentRow, Res } from '../../../account/backend';
import type { Board } from '../../../account/boards';
import { loadBackend } from '../../../account/client';
import { HANDLE_RE, normaliseHandle } from '../../../account/handle';
import { useAccount } from '../../components/useAccount';
import { formatCm360 } from '../../settings/logic';
import { bestPlacement, firstBoard, heatmapCells, heatmapSince, setupRows, type HeatCell, type Part } from '../logic';
import { Bests } from '../parts/Bests';
import { Header } from '../parts/Header';
import { Heatmap } from '../parts/Heatmap';
import { ProfileGraph } from '../parts/ProfileGraph';
import { RecentRuns } from '../parts/RecentRuns';
import { SetupCard } from '../parts/SetupCard';
import { Socials } from '../parts/Socials';

// A player's public profile, read from the account's public reads: anyone may open it, signed out.
// The bio and socials are the player's own text, rendered as text nodes only. Styles: `.pf-*` in ui.css.
// The page fails as a whole only when the profile cannot be read or the account is offline; a
// section whose own read failed says so in place, with a retry of that read alone.

type Key = 'bests' | 'activity' | 'recent';

interface Loaded {
  backend: Backend;
  page: ProfilePage;
  bests: Part<BestRow[]>;
  activity: Part<HeatCell[]>;
  recent: Part<RecentRow[]>;
}

type View = { state: 'loading' } | { state: 'missing' } | { state: 'error'; error: 'offline' | 'failed' } | ({ state: 'ok' } & Loaded);

const OFFLINE = { state: 'error', error: 'offline' } as const;
const FAILED = { ok: false, error: 'failed' } as const;

/** A read that never rejects: a thrown call is `failed`. */
function safe<T>(read: () => Promise<Res<T>>): Promise<Res<T>> {
  try {
    return read().catch(() => FAILED);
  } catch {
    return Promise.resolve(FAILED);
  }
}

/** One section's read, by key. */
function readPart(b: Backend, id: string, key: Key): Promise<Res<BestRow[] | HeatCell[] | RecentRow[]>> {
  switch (key) {
    case 'bests':
      return safe(() => b.bests(id));
    case 'recent':
      return safe(() => b.recent(id));
    case 'activity': {
      const today = new Date();
      return safe(() => b.activity(id, heatmapSince(today))).then((r) => (r.ok ? { ok: true, data: heatmapCells(r.data, today) } : r));
    }
  }
}

const partOf = <T,>(r: Res<T>): Part<T> => (r.ok ? { state: 'ok', data: r.data } : { state: 'failed' });

async function load(handle: string): Promise<View> {
  const backend = await loadBackend().catch(() => null);
  if (backend === null) return OFFLINE;
  const p = await safe(() => backend.profile(handle));
  if (!p.ok) return { state: 'error', error: p.error };
  if (p.data === null) return { state: 'missing' };
  const id = p.data.profile.id;
  const [bests, activity, recent] = await Promise.all((['bests', 'activity', 'recent'] as const).map((k) => readPart(backend, id, k)));
  if ([bests, activity, recent].some((r) => !r.ok && r.error === 'offline')) return OFFLINE;
  return {
    state: 'ok',
    backend,
    page: p.data,
    bests: partOf(bests) as Part<BestRow[]>,
    activity: partOf(activity) as Part<HeatCell[]>,
    recent: partOf(recent) as Part<RecentRow[]>,
  };
}

export function ProfileClient({ handle }: { handle: string }): ReactElement {
  // Only a well-formed handle is looked up: anything else is no player.
  const name = normaliseHandle(handle);
  const valid = HANDLE_RE.test(name);
  const [view, setView] = useState<View>(valid ? { state: 'loading' } : { state: 'missing' });
  const [tries, setTries] = useState(0);
  const account = useAccount();

  // Signing in or out (or as another player) can change what the reads answer (a held run): read
  // again when the account's id changes after it was first known.
  const accountId = account.state === 'loading' ? undefined : 'user' in account ? account.user.id : null;
  const [seenId, setSeenId] = useState<string | null | undefined>(undefined);
  if (accountId !== undefined && accountId !== seenId) {
    setSeenId(accountId);
    if (seenId !== undefined) setTries((n) => n + 1);
  }

  useEffect(() => {
    if (!valid) return;
    let alive = true;
    void load(name).then(
      (v) => alive && setView(v),
      () => alive && setView({ state: 'error', error: 'failed' }),
    );
    return () => {
      alive = false;
    };
  }, [name, valid, tries]);

  /** Reads one section of the page shown again; an `offline` answer takes the whole page offline. */
  const retryPart = useCallback((key: Key, of: Loaded) => {
    const id = of.page.profile.id;
    const same = (v: View): v is { state: 'ok' } & Loaded => v.state === 'ok' && v.page.profile.id === id;
    setView((v) => (same(v) ? { ...v, [key]: { state: 'loading' } } : v));
    void readPart(of.backend, id, key).then((r) =>
      setView((v) => {
        if (!same(v)) return v;
        if (!r.ok && r.error === 'offline') return OFFLINE;
        return { ...v, [key]: partOf(r) };
      }),
    );
  }, []);

  return (
    <main className={view.state === 'ok' || view.state === 'loading' ? 'page pf' : 'page pf pf-gone'} data-testid="profile">
      <Body
        view={view}
        ownId={account.state === 'in' ? account.profile.id : null}
        retry={() => {
          setView({ state: 'loading' });
          setTries((n) => n + 1);
        }}
        retryPart={retryPart}
      />
    </main>
  );
}

function Body({ view, ownId, retry, retryPart }: { view: View; ownId: string | null; retry: () => void; retryPart: (k: Key, of: Loaded) => void }): ReactElement {
  switch (view.state) {
    case 'loading':
      // The page's cards, empty, at the heights of a ranked player's with no bio or socials. What the
      // profile holds is unknown until it arrives: a bio and socials make the head taller, a setup
      // card arrives beside bests, and an unranked player has no progress card.
      return (
        <>
          <span className="pf-sr" role="status">
            loading
          </span>
          <div className="pf-skel pf-skel-head" aria-hidden="true" />
          <div className="pf-skel pf-skel-bests" aria-hidden="true" />
          <div className="pf-skel pf-skel-activity" aria-hidden="true" />
          <div className="pf-skel pf-skel-progress" aria-hidden="true" />
          <div className="pf-skel pf-skel-recent" aria-hidden="true" />
        </>
      );
    case 'missing':
      return (
        <div className="pf-lost">
          <h1 className="pf-state">not found</h1>
          <nav className="pf-links">
            <Link href="/leaderboards">boards</Link>
            <Link href="/">home</Link>
          </nav>
        </div>
      );
    case 'error':
      return (
        <div className="pf-err">
          <h1 className="pf-state">{view.error}</h1>
          <button type="button" className="btn" onClick={retry}>
            retry
          </button>
        </div>
      );
    case 'ok':
      return <Profile key={view.page.profile.id} data={view} own={ownId === view.page.profile.id} retryPart={retryPart} />;
  }
}

function Profile({ data, own, retryPart }: { data: Loaded; own: boolean; retryPart: (k: Key, of: Loaded) => void }): ReactElement {
  const { backend, page, bests, activity, recent } = data;
  const p = page.profile;
  const rows = setupRows(p.setup, p.finder);
  const series = useCallback((b: Board) => safe(() => backend.series(p.id, b)), [backend, p.id]);
  // From the player's id and the file's known extension alone; once per read.
  const customUrl = useMemo(() => (p.bannerFile === null ? null : backend.bannerUrl(p.id, p.bannerFile)), [backend, p.id, p.bannerFile]);
  const ranked = bests.state === 'ok' ? bests.data : [];
  const about =
    p.bio !== '' || Object.keys(p.socials).length > 0 ? (
      <div className="pf-about">
        {p.bio !== '' && (
          <p className="pf-bio" data-testid="profile-bio">
            {p.bio}
          </p>
        )}
        <Socials socials={p.socials} />
      </div>
    ) : null;
  return (
    <>
      <Header page={page} own={own} placement={bestPlacement(ranked)} about={about} customUrl={customUrl} />
      <div className={rows.length > 0 ? 'pf-mid' : 'pf-mid pf-solo'}>
        <Bests part={bests} userId={p.id} onRetry={() => retryPart('bests', data)} />
        <SetupCard rows={rows} />
      </div>
      <Heatmap part={activity} onRetry={() => retryPart('activity', data)} />
      {/* With no verified best (or none read) there is nothing to draw. */}
      {ranked.length > 0 && <ProfileGraph initial={firstBoard(ranked, recent.state === 'ok' ? recent.data : [])} series={series} />}
      <RecentRuns part={recent} userId={p.id} setupCm={p.setup ? formatCm360(p.setup.cm360) : null} onRetry={() => retryPart('recent', data)} />
    </>
  );
}
