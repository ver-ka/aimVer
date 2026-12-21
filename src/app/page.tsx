'use client';

import { useRouter } from 'next/navigation';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { runLengthMs } from '../game/setup';
import type { DrillId } from '../sim';
import { DEFAULT_SETTINGS, bestOf, dailyBestOf, listPlaylists, listRuns, recentScores, type PlaylistResult, type RunSummary } from '../store';
import { onLocal } from '../sync/hooks';
import { HomeIdle } from './home/HomeIdle';
import { ranksAt, useBestRows } from './components/useRanks';
import { updateSettings, useSettings } from './components/useSettings';
import { WeekStrip } from './components/WeekStrip';
import { RoutinesLine } from './home/RoutinesLine';
import { DrillBar } from './home/DrillBar';
import { loadHomeDrill, saveHomeDrill } from './home/homeDrill';
import { nextDrill } from './home/stage';
import { Stage } from './home/StagePicture';
import { StageStats } from './home/StageStats';
import { useHomeKeys } from './home/useHomeKeys';
import { DailyLine } from './home/DailyLine';
import { TintFilters } from './home/TintFilters';
import { dailyCardView } from './home/daily';
import { useDayRollover } from './daily/useDayRollover';
import { useAccount } from './components/useAccount';
import { loadBackend } from '../account/client';
import type { DailyMe } from '../account/backend';
import type { DailyToday } from '../daily/def';

export default function Home() {
  const s = useSettings();
  const durationMs = s?.durationMs;
  // the chosen drill: gridshot on the server and first paint, the remembered one once the client has read it
  const [drill, setDrill] = useState<DrillId>('gridshot');
  // eslint-disable-next-line react-hooks/set-state-in-effect -- the client's own read, after hydration
  useEffect(() => setDrill(loadHomeDrill()), []);
  const chooseDrill = useCallback((d: DrillId) => {
    setDrill(d);
    saveHomeDrill(d);
  }, []);
  const router = useRouter();
  const stageRef = useRef<HTMLAnchorElement>(null);
  useHomeKeys({
    onPrev: () => chooseDrill(nextDrill(drill, -1)),
    onNext: () => chooseDrill(nextDrill(drill, 1)),
    onStart: () => router.push(`/play/${drill}`),
    stageRef,
  });
  /** The local history, read once and shared by the cards' bests and the week strip; null until read. */
  const [history, setHistory] = useState<{ runs: RunSummary[]; at: number } | null>(null);
  /** Bumped when the sync engine has pulled rows in or a run is saved, so the history is read again. */
  const [reads, setReads] = useState(0);
  /** The playlists played, for the routines line; null until read. */
  const [playlistList, setPlaylistList] = useState<{ list: PlaylistResult[]; at: number } | null>(null);

  useEffect(() => onLocal((c) => (c.kind === 'pulled' || c.kind === 'run' || c.kind === 'playlist') && setReads((n) => n + 1)), []);

  // Today's daily, then the player's row and streak on it (signed in with a handle): read again when a daily run is saved.
  const account = useAccount();
  const ownId = account.state === 'in' ? account.profile.id : null;
  const [dailyReads, setDailyReads] = useState(0);
  const [today, setToday] = useState<DailyToday | null | 'loading' | 'failed'>('loading');
  const [me, setMe] = useState<{ key: string; me: DailyMe } | null>(null);
  useEffect(() => onLocal((c) => c.kind === 'run' && c.summary.daily !== undefined && setDailyReads((n) => n + 1)), []);
  useEffect(() => {
    let alive = true;
    void loadBackend()
      .then((b) => (b ? b.daily() : null))
      .catch(() => null)
      // a failed re-read (past midnight, below) keeps the day already shown
      .then((r) => alive && setToday((prev) => (r !== null && r.ok ? r.data : prev !== null && typeof prev === 'object' ? prev : 'failed')));
    return () => {
      alive = false;
    };
  }, [dailyReads]);
  // Left open past midnight: today's daily is read again, so the card does not keep yesterday's.
  const rereadDaily = useCallback(() => setDailyReads((n) => n + 1), []);
  useDayRollover(today !== null && typeof today === 'object' ? today.date : null, rereadDaily);
  const day = today !== null && typeof today === 'object' ? today.number : null;
  const meKey = ownId === null || day === null ? null : `${ownId}|${day}|${dailyReads}`;
  useEffect(() => {
    if (meKey === null || ownId === null || day === null) return;
    let alive = true;
    void loadBackend()
      .then((b) => b?.dailyMe(day, ownId))
      .catch(() => undefined)
      .then((r) => alive && r?.ok && setMe({ key: meKey, me: r.data }));
    return () => {
      alive = false;
    };
  }, [meKey, ownId, day]);
  const dailyView = useMemo(() => {
    const localBest = day !== null && history !== null ? dailyBestOf(history.runs, day) : null;
    // the key's own answer, else the last one read for this player and day (a re-read in flight)
    const mine = me !== null && meKey !== null && me.key.startsWith(`${ownId}|${day}|`) ? me.me : null;
    return dailyCardView(today, mine, localBest, account.state === 'in' || account.state === 'loading', account.state === 'claim');
  }, [today, me, meKey, ownId, day, history, account.state]);

  useEffect(() => {
    let alive = true;
    listRuns()
      .then((runs) => alive && setHistory({ runs, at: Date.now() }))
      .catch(() => undefined); // the best, the last runs and the strip keep their dashes
    listPlaylists()
      .then((list) => alive && setPlaylistList({ list, at: Date.now() }))
      .catch(() => undefined);
    return () => {
      alive = false;
    };
  }, [reads]);

  const shownMs = durationMs ?? DEFAULT_SETTINGS.durationMs;
  const lengthMs = runLengthMs(drill, shownMs);
  // Clusters' best is at its own fixed length (its cap), whatever length is chosen here.
  const best = history === null ? undefined : bestOf(history.runs, drill, lengthMs);
  const scores = useMemo(() => (history === null ? [] : recentScores(history.runs, drill, lengthMs)), [history, drill, lengthMs]);
  // Signed in and ranked only; filled in when read, never waited on.
  const rows = useBestRows();
  const ranks = rows && durationMs !== undefined ? ranksAt(rows, durationMs) : null;

  return (
    <main className="page">
      <HomeIdle />
      <TintFilters />
      <h1 className="sr-only">home</h1>
      <DrillBar drill={drill} durationMs={durationMs} onDrill={chooseDrill} onDuration={(d) => updateSettings((cur) => ({ ...cur, durationMs: d }))} />
      <Stage ref={stageRef} drill={drill} durationMs={shownMs} />
      <StageStats drill={drill} durationMs={shownMs} best={best} rank={ranks?.[drill] ?? null} scores={scores} />
      <section className="home-bottom" data-testid="home-bottom">
        {dailyView !== null && <DailyLine view={dailyView} />}
        {history !== null && playlistList !== null && <RoutinesLine playlists={playlistList.list} runs={history.runs} now={playlistList.at} />}
        <WeekStrip history={history} rows={rows} />
      </section>
    </main>
  );
}
