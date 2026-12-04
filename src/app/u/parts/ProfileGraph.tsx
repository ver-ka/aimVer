'use client';

import { useEffect, useState, type ReactElement } from 'react';
import type { Res } from '../../../account/backend';
import { BOARD_LENGTHS, type Board } from '../../../account/boards';
import { CLUSTERS_CAP_MS, DRILL_IDS, type DrillId } from '../../../sim';
import { lengthOptionLabel } from '../../history/logic';
import { ProgressGraph } from '../../history/ProgressGraph';

const GRAPH_LABEL: Record<DrillId, string> = { gridshot: 'score', flicks: 'bits/s', precision: 'score', tracking: 'on target %', clusters: 'score' };

const keyOf = (b: Board) => `${b.drill}:${b.durationMs}`;
const lengthsOf = (drill: DrillId): readonly number[] => (drill === 'clusters' ? [CLUSTERS_CAP_MS] : BOARD_LENGTHS);

/**
 * The player's verified scores over time on one board, with drill tabs and a length bar as on the
 * history page. Each board's series is read once, when first shown.
 */
export function ProfileGraph({ initial, series }: { initial: Board; series: (b: Board) => Promise<Res<number[]>> }): ReactElement {
  const [board, setBoard] = useState<Board>(initial);
  const [loaded, setLoaded] = useState<ReadonlyMap<string, readonly number[]>>(() => new Map());
  const key = keyOf(board);

  useEffect(() => {
    if (loaded.has(key)) return;
    let alive = true;
    void series(board).then((r) => {
      // A failed read draws an empty graph, and is tried again when the board is picked again.
      if (alive && r.ok) setLoaded((m) => new Map(m).set(key, r.data));
    });
    return () => {
      alive = false;
    };
  }, [board, key, loaded, series]);

  const values = loaded.get(key) ?? [];
  return (
    <section className="pf-progress" data-testid="profile-progress">
      <div className="pf-hrow">
        <h2 className="pf-h">progress</h2>
      </div>
      <div className="pf-graphbar">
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
              {d}
            </button>
          ))}
        </div>
        <div className="bar" role="group" aria-label="length">
          {lengthsOf(board.drill).map((ms) => (
            <button key={ms} type="button" className={ms === board.durationMs ? 'on' : undefined} aria-pressed={ms === board.durationMs} onClick={() => setBoard({ drill: board.drill, durationMs: ms })}>
              {lengthOptionLabel(board.drill, ms)}
            </button>
          ))}
        </div>
      </div>
      <div className="pf-graph">
        <ProgressGraph values={values} label={GRAPH_LABEL[board.drill]} minSpan={board.drill === 'tracking' ? 10 : 0} />
      </div>
    </section>
  );
}
