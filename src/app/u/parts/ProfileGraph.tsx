'use client';

import { useEffect, useState, type ReactElement } from 'react';
import type { Res, SeriesPoint } from '../../../account/backend';
import { BOARD_LENGTHS, type Board } from '../../../account/boards';
import { CLUSTERS_CAP_MS, DRILL_IDS, type DrillId } from '../../../sim';
import { drillName } from '../../copy';
import { lengthOptionLabel } from '../../history/logic';
import { ProgressGraph } from '../../history/ProgressGraph';
import { Failed } from './Failed';

const GRAPH_LABEL: Record<DrillId, string> = { gridshot: 'score', flicks: 'bits/s', precision: 'score', tracking: 'on target %', clusters: 'score', switchtrack: 'kills/s', switchflick: 'score' };
/** Under this many runs the lines say nothing: the dots only. */
const TREND_MIN = 5;

const keyOf = (b: Board) => `${b.drill}:${b.durationMs}`;
const lengthsOf = (drill: DrillId): readonly number[] => (drill === 'clusters' ? [CLUSTERS_CAP_MS] : BOARD_LENGTHS);

type Series = readonly SeriesPoint[] | 'failed';

/**
 * The player's verified scores over time on one board, along the days they were played, with drill
 * tabs and a length bar as on the history page. Each board's series is read once, when first shown;
 * a failed read offers `retry`.
 */
export function ProfileGraph({ initial, series }: { initial: Board; series: (b: Board) => Promise<Res<SeriesPoint[]>> }): ReactElement {
  const [board, setBoard] = useState<Board>(initial);
  const [loaded, setLoaded] = useState<ReadonlyMap<string, Series>>(() => new Map());
  const key = keyOf(board);

  useEffect(() => {
    if (loaded.has(key)) return;
    let alive = true;
    // `series` never rejects (the page wraps it); a rejection here would still read as failed.
    void series(board)
      .catch(() => ({ ok: false }) as const)
      .then((r) => {
        if (alive) setLoaded((m) => new Map(m).set(key, r.ok ? r.data : 'failed'));
      });
    return () => {
      alive = false;
    };
  }, [board, key, loaded, series]);

  const got = loaded.get(key);
  const points = got === undefined || got === 'failed' ? [] : got;
  const values = points.map((p) => p.score);
  const times = points.map((p) => Date.parse(p.at));
  return (
    <section className="pf-progress" data-testid="profile-progress">
      <div className="pf-graphbar">
        <h2 className="pf-h">progress</h2>
        <div className="tabs" role="tablist">
          {DRILL_IDS.map((d) => (
            <button
              key={d}
              type="button"
              role="tab"
              aria-selected={board.drill === d}
              className={board.drill === d ? 'on' : undefined}
              onClick={() => {
                const lengths = lengthsOf(d);
                setBoard({ drill: d, durationMs: lengths.includes(board.durationMs) ? board.durationMs : lengths[Math.min(1, lengths.length - 1)] });
              }}
            >
              {drillName(d)}
            </button>
          ))}
        </div>
        <div className="seg" role="group" aria-label="length">
          {lengthsOf(board.drill).map((ms) => (
            <button key={ms} type="button" className={ms === board.durationMs ? 'on' : undefined} aria-pressed={ms === board.durationMs} onClick={() => setBoard({ drill: board.drill, durationMs: ms })}>
              {lengthOptionLabel(board.drill, ms)}
            </button>
          ))}
        </div>
      </div>
      {got === 'failed' ? (
        <div className="pf-graph pf-graphfail">
          <Failed
            testId="progress-failed"
            onRetry={() =>
              setLoaded((m) => {
                const next = new Map(m);
                next.delete(key);
                return next;
              })
            }
          />
        </div>
      ) : (
        <div className="pf-graph">
          <ProgressGraph values={values} times={times} label={GRAPH_LABEL[board.drill]} minSpan={board.drill === 'tracking' ? 10 : 0} trend={values.length >= TREND_MIN} />
        </div>
      )}
    </section>
  );
}
