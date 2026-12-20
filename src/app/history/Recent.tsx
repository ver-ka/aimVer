'use client';

import { routineOf } from '../../preset/routines';
import { Fragment, useEffect, useState } from 'react';
import { formatScore, ratePlaylist, ratedSteps, readAs, scoresPoints } from '../../game/setup';
import { isSwitchDrill, type DrillId } from '../../sim';
import { analyzeRun, type RunAnalysis } from '../../stats';
import { bestKey, getLog, isCurrentPlaylist, isCurrentRun, isFunboxRun, isPlainRun, type PlaylistResult as PlaylistRecord, type RunSummary } from '../../store';
import { PlaylistResult, type StepRow } from '../play/result/PlaylistResult';
import { isBoard } from '../../account/boards';
import { getStatus } from '../../sync/db';
import type { RunStatus } from '../../sync/hooks';
import { useAccount } from '../components/useAccount';
import { ResultNumbers, RunDetail } from '../play/result/RunDetail';
import { runShareUrl, shareShown } from '../play/result/share';
import { keyOf, rowText, runTag, type Entry, type HistoryModel } from './logic';
import { drillName } from '../copy';
import { runLabel } from '../play/result/stats';
import { DASH } from '../components/dash';

// The recent list: a row per single-drill run or playlist, newest first; a row opens its result view
// under it. Styles: `.hs-*` in ui.css.

/** Analyses by run id for the page's life: a log is read and replayed at most once. */
export type AnalysisCache = Map<string, Promise<RunAnalysis | null>>;

function analysisFor(cache: AnalysisCache, id: string): Promise<RunAnalysis | null> {
  let p = cache.get(id);
  if (!p) {
    p = getLog(id)
      .then((log) => (log === null ? null : analyzeRun(log)))
      .catch(() => null);
    cache.set(id, p);
    // A null (log gone, or a failed read) is not kept: opening the row again tries again.
    void p.then((a) => {
      if (a === null && cache.get(id) === p) cache.delete(id);
    });
  }
  return p;
}

export const entryId = (e: Entry): string => (e.kind === 'run' ? e.run.id : e.result.id);

/** The best now among the series a run or playlist belongs to; null without one. */
function bestOf(values: readonly number[] | undefined): number | null {
  return values && values.length > 0 ? values.reduce((a, b) => (b > a ? b : a)) : null;
}

function RunOpen({ run, model, cache }: { run: RunSummary; model: HistoryModel; cache: AnalysisCache }) {
  // Under older rules the log would replay under today's rules: numbers only.
  const replayable = isCurrentRun(run);
  const [loaded, setLoaded] = useState<{ analysis: RunAnalysis | null } | null>(null);
  useEffect(() => {
    if (!replayable) return;
    let alive = true;
    void analysisFor(cache, run.id).then((analysis) => {
      if (alive) setLoaded({ analysis });
    });
    return () => {
      alive = false;
    };
  }, [cache, run.id, replayable]);
  // A counted run's saved status, read once on open; it shows only under the account it was saved for.
  const [saved, setSaved] = useState<{ userId: string; status: RunStatus } | null>(null);
  const account = useAccount();
  const me = account.state === 'in' || account.state === 'claim' || account.state === 'offline' ? account.user.id : null;
  const counts = isPlainRun(run) && replayable && isBoard(run);
  useEffect(() => {
    if (!counts) return;
    let alive = true;
    void getStatus<RunStatus>(run.id).then((row) => {
      if (alive) setSaved(row);
    });
    return () => {
      alive = false;
    };
  }, [run.id, counts]);
  const board = saved !== null && saved.userId === me && shareShown(saved.status) ? saved : null;
  if (replayable && loaded === null) return null;
  // A funbox run shows its twist's own best, as its result screen did; a daily run is in no series and shows none.
  const funbox = isFunboxRun(run);
  // a switching run of older rules is points, and the best is of today's kills: no comparison across them
  const best = isSwitchDrill(run.drill) && !isCurrentRun(run)
    ? null
    : isPlainRun(run)
    ? bestOf(model.byKey.get(keyOf(run.drill, run.durationMs))?.values)
    : funbox
      ? bestOf(model.funbox.get(bestKey(run.drill, run.durationMs, run.twist))?.values)
      : null;
  const played = funbox ? model.funboxPlayed.get(run.id) : model.played.get(run.id);
  const newBest = (played?.pb ?? false) && best === run.score;
  const tag = runTag(run);
  const detail = (
    <RunDetail
      analysis={loaded?.analysis ?? null}
      compact
      numbers={
        <ResultNumbers
          drill={readAs(run.drill, run.switchRules)}
          score={run.score}
          accuracy={run.accuracy}
          best={best}
          previous={played?.previous ?? null}
          newBest={newBest}
          share={
            board
              ? {
                  run: { drill: run.drill, durationMs: run.durationMs, score: run.score, handle: null },
                  url: runShareUrl(location.origin, board.userId, run.id),
                }
              : null
          }
        />
      }
    />
  );
  // A funbox or daily run is headed with what it was played as: the row may be too narrow to say it in full.
  if (tag === null) return detail;
  return (
    <>
      <p className="hs-detail-head" data-testid="hist-detail-head">
        {`${drillName(run.drill)} · ${runLabel(run.drill, run.durationMs, run.total)} · ${tag}`}
      </p>
      {detail}
    </>
  );
}

/** Score with its unit as the playlist table prints it: points, bits/s, percent or kills. */
function scoreWithUnit(drill: DrillId, score: number): string {
  const s = formatScore(drill, score);
  return scoresPoints(drill) ? `${s} points` : s;
}

function PlaylistOpen({ result, total, model, cache }: { result: PlaylistRecord; total: number | null; model: HistoryModel; cache: AnalysisCache }) {
  const steps = Array.isArray(result.steps) ? result.steps : [];
  const replayable = isCurrentPlaylist(result);
  const [loaded, setLoaded] = useState<(RunAnalysis | null)[] | null>(null);
  useEffect(() => {
    if (!replayable) return;
    let alive = true;
    const ids = (Array.isArray(result.steps) ? result.steps : []).map((s) => s.runId);
    void Promise.all(ids.map((id) => analysisFor(cache, id))).then((all) => {
      if (alive) setLoaded(all);
    });
    return () => {
      alive = false;
    };
  }, [cache, result.steps, replayable]);
  if (replayable && loaded === null) return null;
  const rated = ratedSteps(result);
  const { ratings } = ratePlaylist(rated);
  const rows: StepRow[] = steps.map((s, i) => ({
    drill: s.drill,
    score: s.score,
    scoreText: scoreWithUnit(readAs(s.drill, result.switchRules), s.score),
    points: readAs(s.drill, result.switchRules) !== s.drill,
    accuracy: s.accuracy,
    rating: total === null && isSwitchDrill(s.drill) ? null : ratings[i],
    analysis: loaded?.[i] ?? null,
    warmup: rated[i]?.warmup === true,
    last: null,
  }));
  const best = bestOf((routineOf(result.presetId) !== null ? model.routineGroups : model.groups).find((g) => g.hash === result.presetHash)?.series.values);
  const played = model.played.get(result.id);
  const newBest = (played?.pb ?? false) && best === total;
  return <PlaylistResult rows={rows} total={total} best={best} previous={played?.previous ?? null} newBest={newBest} arrowKeys={false} />;
}

export function Recent(props: {
  model: HistoryModel;
  /** The history has been read: an empty list then says so. */
  loaded: boolean;
  shown: number;
  open: string | null;
  onToggle: (id: string) => void;
  onMore: () => void;
  cache: AnalysisCache;
}) {
  const { model, cache } = props;
  // Read once per render of the list, not per row.
  const [now] = useState(() => new Date());
  const rows = model.recent.slice(0, props.shown);
  return (
    <section className="hs-recent" data-testid="hist-recent">
      <div className="hs-row hs-rowhead" aria-hidden="true">
        <span className="hs-date">recent</span>
        <span className="hs-name" />
        <span className="hs-len">length</span>
        <span className="hs-score">score</span>
        <span className="hs-acc">acc</span>
        <span className="hs-cm">cm/360</span>
        <span className="hs-pbcell" />
      </div>
      <span className="hs-label hs-mobilelabel">recent</span>
      {rows.length === 0 &&
        (props.loaded ? (
          <div className="hs-none state-empty" data-testid="hist-empty">
            no runs
          </div>
        ) : (
          <div className="hs-none">{DASH}</div>
        ))}
      {rows.map((e) => {
        const id = entryId(e);
        const t = rowText(e, model.played, now);
        const isOpen = props.open === id;
        return (
          <Fragment key={id}>
            <button
              type="button"
              className={['hs-row', t.old ? 'hs-old' : '', e.kind === 'playlist' ? 'hs-pl' : ''].filter(Boolean).join(' ')}
              data-testid="hist-row"
              data-kind={e.kind}
              aria-expanded={isOpen}
              onClick={() => props.onToggle(id)}
            >
              <span className="hs-date">{t.date}</span>
              <span className="hs-name" {...(t.player ? { 'data-player': '' } : {})}>{t.name}</span>
              <span className="hs-len">
                {t.length}
                {t.tag !== null && (
                  <span className="hs-tag">
                    <span className="sr-only"> · </span>
                    {t.tag}
                  </span>
                )}
              </span>
              <span className="hs-score" data-testid="hist-row-score">
                {t.figure}
                {t.unit && <span className="rv-unit">{t.unit}</span>}
              </span>
              <span className="hs-acc">{t.acc}</span>
              <span className="hs-cm">{t.cm360}</span>
              <span className="hs-pbcell">{t.pb && <span className="hs-pb" data-testid="hist-pb" />}</span>
            </button>
            {isOpen && (
              <div className="hs-detail" data-testid="hist-detail">
                {e.kind === 'run' ? (
                  <RunOpen run={e.run} model={model} cache={cache} />
                ) : (
                  <PlaylistOpen result={e.result} total={e.total} model={model} cache={cache} />
                )}
              </div>
            )}
          </Fragment>
        );
      })}
      {model.recent.length > props.shown && (
        <button type="button" className="btn hs-more" data-testid="hist-more" onClick={props.onMore}>
          show more
        </button>
      )}
    </section>
  );
}
