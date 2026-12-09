'use client';

import { useCallback, useEffect, useMemo, useState, type ReactElement } from 'react';
import type { Backend, BestRow, ProfileInitial, ProfilePage, RecentRow, Res, SeasonPodium, SeriesPoint } from '../../../account/backend';
import type { Board } from '../../../account/boards';
import { loadBackend, sessionMaybeHeld } from '../../../account/client';
import { HANDLE_RE, normaliseHandle } from '../../../account/handle';
import { Button, ButtonLink } from '../../components/Button';
import { useAccount, useSessionKnown } from '../../components/useAccount';
import { ERROR_TEXT } from '../../leaderboards/logic';
import { formatCm360 } from '../../settings/logic';
import { bestPlacement, firstBoard, heatmapCells, heatmapSince, profileSeasons, setupRows, type HeatCell, type Part } from '../logic';
import { Badges } from '../parts/Badges';
import { Bests } from '../parts/Bests';
import { Header } from '../parts/Header';
import { Heatmap } from '../parts/Heatmap';
import { ProfileGraph } from '../parts/ProfileGraph';
import { RecentRuns } from '../parts/RecentRuns';
import { Seasons } from '../parts/Seasons';
import { SetupCard } from '../parts/SetupCard';
import { Socials } from '../parts/Socials';

// A player's public profile, read from the account's public reads: anyone may open it, signed out.
// The bio and socials are the player's own text, rendered as text nodes only. Styles: `.pf-*` in ui.css.
// The page fails as a whole only when the profile cannot be read or the account is offline; a
// section whose own read failed says so in place, with a retry of that read alone.

type Key = 'bests' | 'activity' | 'recent';

interface Loaded {
  /** Null while the page shows the server's first paint (`initial`) and its own reads are on their way. */
  backend: Backend | null;
  page: ProfilePage;
  bests: Part<BestRow[]>;
  activity: Part<HeatCell[]>;
  recent: Part<RecentRow[]>;
  /** The server's custom banner URL, for the first paint. */
  customUrl?: string | null;
  /** The graph's series read ahead of its opening, for the board it will likely open on. */
  ahead?: Ahead;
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

/** What a load tells of the seasons' read when it answers: it is shown then, and is no part of the wave the rest of the page waits on. */
type OnSeasons = (part: Part<SeasonPodium[]>) => void;

/**
 * Starts the seasons' read, with the page's other reads (one wave). A failed or offline answer is only
 * a section left out: it never takes the page offline, and has no retry.
 */
function seasonsRead(backend: Backend, onSeasons: OnSeasons): void {
  void safe(() => backend.seasons()).then((r) => onSeasons(r.ok ? { state: 'ok', data: r.data } : { state: 'failed' }));
}

const partOf = <T,>(r: Res<T>): Part<T> => (r.ok ? { state: 'ok', data: r.data } : { state: 'failed' });

/** A series read started ahead, answered for its own board; a failed answer is not kept, so a retry reads again. */
type Ahead = (b: Board) => Promise<Res<SeriesPoint[]>> | null;

function readAhead(backend: Backend, id: string, board: Board): Ahead {
  let read: Promise<Res<SeriesPoint[]>> | null = safe(() => backend.series(id, board)).then((r) => {
    if (!r.ok) read = null;
    return r;
  });
  return (b) => (read !== null && b.drill === board.drill && b.durationMs === board.durationMs ? read : null);
}

async function load(handle: string, onSeasons: OnSeasons): Promise<View> {
  const backend = await loadBackend().catch(() => null);
  if (backend === null) return OFFLINE;
  // The seasons need no player's id: read from the start, beside the profile, and shown when they answer.
  seasonsRead(backend, onSeasons);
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

/**
 * The reads over the server's first paint, all at once: activity and recent, and the series of the
 * board the graph will likely open on (it opens on the board last played, known only once recent
 * answers: the best placed one until then). The server's profile and bests are kept, except on the
 * owner's own page (`own`), which reads them again with the rest: the server's may be a minute old,
 * and the owner may just have changed them. A read again that fails keeps what the server painted.
 */
async function loadOver(initial: ProfileInitial, own: boolean, onSeasons: OnSeasons): Promise<View> {
  const backend = await loadBackend().catch(() => null);
  if (backend === null) return OFFLINE;
  const { id, handle } = initial.page.profile;
  const ahead = initial.bests.length > 0 ? readAhead(backend, id, firstBoard(initial.bests, [])) : undefined;
  seasonsRead(backend, onSeasons);
  const [p, bests, activity, recent] = await Promise.all([
    own ? safe(() => backend.profile(handle)) : null,
    own ? safe(() => backend.bests(id)) : null,
    readPart(backend, id, 'activity'),
    readPart(backend, id, 'recent'),
  ]);
  if ([p, bests, activity, recent].some((r) => r !== null && !r.ok && r.error === 'offline')) return OFFLINE;
  // The handle gone, or now another player's: read as a page with no first paint is.
  if (p?.ok && p.data?.profile.id !== id) return load(handle, onSeasons);
  return {
    state: 'ok',
    backend,
    page: p?.ok && p.data !== null ? p.data : initial.page,
    bests: { state: 'ok', data: bests?.ok ? bests.data : initial.bests },
    activity: partOf(activity) as Part<HeatCell[]>,
    recent: partOf(recent) as Part<RecentRow[]>,
    ahead,
  };
}

/** Whether the page shows the server's first paint, its own reads not answered yet. */
const painted = (v: View): v is { state: 'ok' } & Loaded => v.state === 'ok' && v.backend === null;

/** The server's first paint: the profile and its bests at once, the rest loading until the page's own reads answer. */
function firstPaint(initial: ProfileInitial): View {
  return { state: 'ok', backend: null, page: initial.page, bests: { state: 'ok', data: initial.bests }, activity: { state: 'loading' }, recent: { state: 'loading' }, customUrl: initial.customUrl };
}

export function ProfileClient({ handle, initial = null }: { handle: string; initial?: ProfileInitial | null }): ReactElement {
  // Only a well-formed handle is looked up: anything else is no player.
  const name = normaliseHandle(handle);
  const valid = HANDLE_RE.test(name);
  /** The server's read of this player, painted first. */
  const shown = valid && initial !== null && initial.page.profile.handle === name ? initial : null;
  const [view, setView] = useState<View>(() => (!valid ? { state: 'missing' } : shown !== null ? firstPaint(shown) : { state: 'loading' }));
  const [tries, setTries] = useState(0);
  const [seasons, setSeasons] = useState<Part<SeasonPodium[]>>({ state: 'loading' });
  const account = useAccount();

  // Signing in or out (or as another player) can change what the reads answer (a held run): read
  // again when the account's id changes after it was first known.
  const accountId = account.state === 'loading' ? undefined : 'user' in account ? account.user.id : null;
  const [seenId, setSeenId] = useState<string | null | undefined>(undefined);
  if (accountId !== undefined && accountId !== seenId) {
    setSeenId(accountId);
    if (seenId !== undefined) setTries((n) => n + 1);
  }

  // Over the server's first paint, whether this is the owner's own page, decided once, from the session
  // (read from storage, with no network read: the account's profile comes later). The reads wait for it,
  // so they are made once; the backend's reads wait on the same session read anyway. With no session
  // stored (signed out for sure) it is known at once: no one's own page.
  const session = useSessionKnown();
  const [own, setOwn] = useState<boolean | undefined>(() => (shown !== null && !sessionMaybeHeld() ? false : undefined));
  if (shown !== null && own === undefined && session !== undefined) setOwn(session !== null && session.id === shown.page.profile.id);
  /** What the next load reads: over the first paint once its owner is known, else everything. */
  const plan = tries > 0 || shown === null ? 'all' : own === undefined ? 'wait' : own ? 'own' : 'over';

  useEffect(() => {
    if (!valid || plan === 'wait') return;
    let alive = true;
    const onSeasons: OnSeasons = (part) => alive && setSeasons(part);
    // Over the server's first paint, a load that fails keeps the head and bests it painted: only the
    // sections it had not read yet (activity and recent) are failed, each with its retry.
    const settle = (v: View) =>
      setView((cur) => (v.state === 'error' && painted(cur) ? { ...cur, activity: { state: 'failed' }, recent: { state: 'failed' } } : v));
    // The first load keeps the server's profile and bests, except on the owner's page; a retry or a change of account reads everything again.
    void (plan === 'all' || shown === null ? load(name, onSeasons) : loadOver(shown, plan === 'own', onSeasons)).then(
      (v) => alive && settle(v),
      () => alive && settle({ state: 'error', error: 'failed' }),
    );
    return () => {
      alive = false;
    };
  }, [name, valid, tries, shown, plan]);

  /** Reads one section of the page shown again; an `offline` answer takes the whole page offline. */
  const retryPart = useCallback((key: Key, of: Loaded) => {
    const id = of.page.profile.id;
    const same = (v: View): v is { state: 'ok' } & Loaded => v.state === 'ok' && v.page.profile.id === id;
    setView((v) => (same(v) ? { ...v, [key]: { state: 'loading' } } : v));
    void (async () => {
      // On the first paint the page's own backend may not be loaded yet.
      const backend = of.backend ?? (await loadBackend().catch(() => null));
      const r: Res<unknown> = backend === null ? { ok: false, error: 'offline' } : await readPart(backend, id, key);
      setView((v) => {
        if (!same(v)) return v;
        // Offline takes the whole page, except over the first paint, which keeps what it shows.
        if (!r.ok && r.error === 'offline') return painted(v) ? { ...v, [key]: { state: 'failed' } } : OFFLINE;
        return { ...v, backend: v.backend ?? backend, [key]: partOf(r) };
      });
    })();
  }, []);

  return (
    <main className={view.state === 'ok' || view.state === 'loading' ? 'page pf' : 'page pf pf-gone'} data-testid="profile">
      <Body
        view={view}
        seasons={seasons}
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

function Body({ view, seasons, ownId, retry, retryPart }: { view: View; seasons: Part<SeasonPodium[]>; ownId: string | null; retry: () => void; retryPart: (k: Key, of: Loaded) => void }): ReactElement {
  switch (view.state) {
    case 'loading':
      // The page's cards, empty, at the heights of a ranked player's with no bio or socials. What the
      // profile holds is unknown until it arrives: a bio and socials make the head taller, a setup
      // card arrives beside bests, and an unranked player has no progress card.
      return (
        <>
          <span className="sr-only" role="status">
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
        <div className="pf-lost" role="alert">
          <h1 className="state">not found</h1>
          <nav className="pf-links">
            <ButtonLink href="/leaderboards">leaderboard</ButtonLink>
            <ButtonLink href="/">home</ButtonLink>
          </nav>
        </div>
      );
    case 'error':
      return (
        <div className="pf-err" role="alert">
          <h1 className="state">{ERROR_TEXT[view.error]}</h1>
          <Button onClick={retry}>retry</Button>
        </div>
      );
    case 'ok':
      return <Profile key={view.page.profile.id} data={view} seasons={seasons} own={ownId === view.page.profile.id} retryPart={retryPart} />;
  }
}

function Profile({ data, seasons, own, retryPart }: { data: Loaded; seasons: Part<SeasonPodium[]>; own: boolean; retryPart: (k: Key, of: Loaded) => void }): ReactElement {
  const { backend, page, bests, activity, recent, ahead } = data;
  const p = page.profile;
  const rows = setupRows(p.setup, p.finder);
  // While the first paint shows, the graph's read waits for the page's backend; a board read ahead is not read again.
  const series = useCallback(
    (b: Board) =>
      ahead?.(b) ??
      safe(async () => {
        const reads = backend ?? (await loadBackend().catch(() => null));
        return reads ? reads.series(p.id, b) : FAILED;
      }),
    [backend, p.id, ahead],
  );
  // From the player's id and the file's known extension alone; once per read (the server's, on the first paint).
  const customUrl = useMemo(
    () => (p.bannerFile === null ? null : backend !== null ? backend.bannerUrl(p.id, p.bannerFile) : (data.customUrl ?? null)),
    [backend, p.id, p.bannerFile, data.customUrl],
  );
  const ranked = bests.state === 'ok' ? bests.data : [];
  // A failed read (or none yet) adds nothing: no section and no retry.
  const seasonLines = useMemo(() => (seasons.state === 'ok' ? profileSeasons(seasons.data, p.id) : []), [seasons, p.id]);
  const about =
    p.bio !== '' || Object.keys(p.socials).length > 0 ? (
      <div className="pf-about">
        {p.bio !== '' && (
          <p className="pf-bio" data-testid="profile-bio" data-player="">
            {p.bio}
          </p>
        )}
        <Socials socials={p.socials} />
      </div>
    ) : null;
  return (
    <>
      <Header page={page} own={own} placement={bestPlacement(ranked)} about={about} customUrl={customUrl} />
      {/* With the profile's own read (ProfilePage): drawn in the first paint, so nothing below it moves. */}
      <Badges badges={page.badges} />
      <div className={rows.length > 0 ? 'pf-mid' : 'pf-mid pf-solo'}>
        <Bests part={bests} userId={p.id} onRetry={() => retryPart('bests', data)} />
        <SetupCard rows={rows} />
      </div>
      <Heatmap part={activity} onRetry={() => retryPart('activity', data)} />
      {/* With no verified best (or none read) there is nothing to draw; on the first paint it opens once recent has settled, on the right board (a retry of recent later keeps it). */}
      {ranked.length > 0 && (recent.state !== 'loading' || backend !== null) && <ProfileGraph initial={firstBoard(ranked, recent.state === 'ok' ? recent.data : [])} series={series} />}
      <RecentRuns part={recent} userId={p.id} setupCm={p.setup ? formatCm360(p.setup.cm360) : null} onRetry={() => retryPart('recent', data)} />
      {/* Last, so a section that arrives with its read moves nothing already shown. */}
      <Seasons lines={seasonLines} />
    </>
  );
}
