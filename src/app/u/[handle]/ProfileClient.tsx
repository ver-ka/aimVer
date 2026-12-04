'use client';

import { useCallback, useEffect, useState, type ReactElement } from 'react';
import type { Backend, BestRow, ProfilePage, RecentRow } from '../../../account/backend';
import type { Board } from '../../../account/boards';
import { loadBackend } from '../../../account/client';
import { useAccount } from '../../components/useAccount';
import { heatmapCells, heatmapSince, setupRows, type HeatCell } from '../logic';
import { Bests } from '../parts/Bests';
import { Header } from '../parts/Header';
import { Heatmap } from '../parts/Heatmap';
import { ProfileGraph } from '../parts/ProfileGraph';
import { RecentRuns } from '../parts/RecentRuns';
import { SetupCard } from '../parts/SetupCard';
import { Socials } from '../parts/Socials';

// A player's public profile, read from the account's public reads: anyone may open it, signed out.
// The bio and socials are the player's own text, rendered as text nodes only. Styles: `.pf-*` in ui.css.

interface Loaded {
  backend: Backend;
  page: ProfilePage;
  bests: BestRow[];
  cells: HeatCell[];
  recent: RecentRow[];
}

type View = { state: 'loading' } | { state: 'missing' } | { state: 'error'; error: 'offline' | 'failed' } | ({ state: 'ok' } & Loaded);

const OFFLINE = { state: 'error', error: 'offline' } as const;

async function load(handle: string): Promise<View> {
  const backend = await loadBackend().catch(() => null);
  if (backend === null) return OFFLINE;
  const p = await backend.profile(handle);
  if (!p.ok) return { state: 'error', error: p.error };
  if (p.data === null) return { state: 'missing' };
  const id = p.data.profile.id;
  const today = new Date();
  const [bests, activity, recent] = await Promise.all([backend.bests(id), backend.activity(id, heatmapSince(today)), backend.recent(id)]);
  if (!bests.ok) return { state: 'error', error: bests.error };
  if (!activity.ok) return { state: 'error', error: activity.error };
  if (!recent.ok) return { state: 'error', error: recent.error };
  return { state: 'ok', backend, page: p.data, bests: bests.data, cells: heatmapCells(activity.data, today), recent: recent.data };
}

/** The graph opens on the board last played, else the best-ranked one, else gridshot 30 s. */
function firstBoard(bests: readonly BestRow[], recent: readonly RecentRow[]): Board {
  if (recent.length > 0) return recent[0].board;
  const top = [...bests].sort((a, b) => a.rank - b.rank)[0];
  return top ? top.board : { drill: 'gridshot', durationMs: 30000 };
}

export function ProfileClient({ handle }: { handle: string }): ReactElement {
  const [view, setView] = useState<View>({ state: 'loading' });
  const [tries, setTries] = useState(0);
  const account = useAccount();

  useEffect(() => {
    let alive = true;
    void load(handle).then(
      (v) => alive && setView(v),
      () => alive && setView({ state: 'error', error: 'failed' }),
    );
    return () => {
      alive = false;
    };
  }, [handle, tries]);

  return (
    <main className="page pf" data-testid="profile">
      <Body
        view={view}
        ownId={account.state === 'in' ? account.profile.id : null}
        retry={() => {
          setView({ state: 'loading' });
          setTries((n) => n + 1);
        }}
      />
    </main>
  );
}

function Body({ view, ownId, retry }: { view: View; ownId: string | null; retry: () => void }): ReactElement {
  switch (view.state) {
    case 'loading':
      return <span className="pf-dim">–</span>;
    case 'missing':
      return <h1 className="pf-state">not found</h1>;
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
      return <Profile data={view} own={ownId === view.page.profile.id} />;
  }
}

function Profile({ data, own }: { data: Loaded; own: boolean }): ReactElement {
  const { backend, page, bests, cells, recent } = data;
  const p = page.profile;
  const rows = setupRows(p.setup, p.finder);
  const series = useCallback((b: Board) => backend.series(p.id, b), [backend, p.id]);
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
      <Header page={page} own={own} about={about} />
      <div className={rows.length > 0 ? 'pf-mid' : 'pf-mid pf-solo'}>
        <Bests rows={bests} userId={p.id} />
        <SetupCard rows={rows} />
      </div>
      <Heatmap cells={cells} />
      {/* With no verified run there is nothing to draw. */}
      {bests.length > 0 && <ProfileGraph initial={firstBoard(bests, recent)} series={series} />}
      <RecentRuns rows={recent} userId={p.id} />
    </>
  );
}
