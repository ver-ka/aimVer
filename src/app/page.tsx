'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import { runLengthMs } from '../game/setup';
import { routineOf } from '../preset';
import { DRILL_IDS, type DrillId } from '../sim';
import { bestOf, dailyBestOf, listFinderSessions, listPlaylists, listRuns, type FinderSession, type PlaylistResult, type RunSummary, type Settings } from '../store';
import { onLocal } from '../sync/hooks';
import { DrillCard } from './components/DrillCard';
import { HomeIdle } from './home/HomeIdle';
import { ranksAt, useBestRows } from './components/useRanks';
import { updateSettings, useSettings } from './components/useSettings';
import { WeekStrip } from './components/WeekStrip';
import { usePresets } from './custom/components/usePresets';
import { listedPresets } from './custom/logic';
import { ConvertCard } from './home/ConvertCard';
import { convertCardView } from './home/convert';
import { CustomCard } from './home/CustomCard';
import { finderCardView } from './home/finder';
import { FunboxCard } from './home/FunboxCard';
import { FinderCard } from './home/FinderCard';
import { RoomsCard } from './home/RoomsCard';
import { RoutinesLine } from './home/RoutinesLine';
import { SKILLS } from './home/skills';
import { STILLS } from './home/stills';
import { useShowDelay } from './home/useShowDelay';
import { DailyCard } from './home/DailyCard';
import { TintFilters } from './home/TintFilters';
import { dailyCardView } from './home/daily';
import { useDayRollover } from './daily/useDayRollover';
import { useAccount } from './components/useAccount';
import { loadBackend } from '../account/client';
import type { DailyMe } from '../account/backend';
import type { DailyToday } from '../daily/def';

const DURATIONS: readonly Settings['durationMs'][] = [15000, 30000, 60000];

type Bests = Partial<Record<DrillId, number | null>>;

export default function Home() {
  const s = useSettings();
  const durationMs = s?.durationMs;
  /** The local history, read once and shared by the cards' bests and the week strip; null until read. */
  const [history, setHistory] = useState<{ runs: RunSummary[]; at: number } | null>(null);
  /** Bumped when the sync engine has pulled rows in or a run is saved, so the history is read again. */
  const [reads, setReads] = useState(0);
  /** The tools cards' reads: playlists played and the finder's sessions; null until read. */
  const [playlistList, setPlaylistList] = useState<{ list: PlaylistResult[]; at: number } | null>(null);
  const playlists = useMemo(() => (playlistList ? playlistList.list.filter((p) => routineOf(p.presetId) === null).length : null), [playlistList]);
  const [finder, setFinder] = useState<FinderSession[] | null>(null);
  const presets = usePresets();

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
      .catch(() => undefined); // the cards and the strip keep their dashes
    listPlaylists()
      .then((list) => alive && setPlaylistList({ list, at: Date.now() }))
      .catch(() => undefined);
    listFinderSessions()
      .then((list) => alive && setFinder(list))
      .catch(() => undefined);
    return () => {
      alive = false;
    };
  }, [reads]);

  const bests = useMemo((): Bests | null => {
    if (history === null || durationMs === undefined) return null;
    const out: Bests = {};
    // Clusters' best is at its own fixed length (its cap), whatever length is chosen here.
    for (const d of DRILL_IDS) out[d] = bestOf(history.runs, d, runLengthMs(d, durationMs));
    return out;
  }, [history, durationMs]);
  // Signed in and ranked only; filled in when read, never waited on.
  const rows = useBestRows();
  const ranks = rows && durationMs !== undefined ? ranksAt(rows, durationMs) : null;
  const convertView = useMemo(() => (s ? convertCardView(s) : null), [s]);
  const finderView = useMemo(() => (finder && s ? finderCardView(finder, s) : null), [finder, s]);
  // The one card playing its clip, a drill card or the daily: a pointer resting on it (150 ms) or focus inside it.
  const preview = useShowDelay<DrillId | 'daily'>();

  return (
    <main className="page">
      <HomeIdle />
      <TintFilters />
      <h1 className="sr-only">home</h1>
      <WeekStrip history={history} rows={rows} />
      {dailyView !== null && (
        <section className="home-sec">
          <div className="home-line">
            <h2 className="home-h">daily</h2>
          </div>
          <DailyCard view={dailyView} previewing={preview.shown === 'daily'} onPreview={(on) => preview.show(on ? 'daily' : null)} />
        </section>
      )}
      {history !== null && playlistList !== null && <RoutinesLine playlists={playlistList.list} runs={history.runs} now={playlistList.at} />}
      {SKILLS.map((skill, i) => (
        <section key={skill.label} className="home-sec">
          <div className="home-line">
            <h2 className="home-h">{skill.label}</h2>
            {/* The length bar sits on the first skill's line, over all of them. */}
            {i === 0 && (
              <div className="seg" role="group" aria-label="duration">
                {DURATIONS.map((d) => (
                  <button
                    key={d}
                    type="button"
                    className={d === durationMs ? 'on' : undefined}
                    aria-pressed={d === durationMs}
                    onClick={() => updateSettings((cur) => ({ ...cur, durationMs: d }))}
                  >
                    {d / 1000}
                  </button>
                ))}
              </div>
            )}
          </div>
          <div className="modes">
            {skill.drills.map((d) => (
              <DrillCard
                key={d}
                drill={d}
                best={bests ? bests[d] : undefined}
                rank={ranks?.[d] ?? null}
                durationMs={durationMs}
                still={STILLS[d]}
                previewing={preview.shown === d}
                onPreview={preview.show}
              />
            ))}
          </div>
        </section>
      ))}
      <section className="home-sec">
        <div className="home-line">
          <h2 className="home-h">tools</h2>
        </div>
        <div className="tools">
          <FinderCard view={finderView} />
          <CustomCard presets={presets ? listedPresets(presets).length : null} playlists={playlists} />
          <FunboxCard />
          <RoomsCard />
          <ConvertCard view={convertView} />
        </div>
      </section>
    </main>
  );
}
