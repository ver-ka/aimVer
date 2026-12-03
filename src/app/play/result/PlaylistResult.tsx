'use client';

import { useRef, useState } from 'react';
import { formatRating } from '../../../game/setup';
import type { DrillId } from '../../../sim';
import type { RunAnalysis } from '../../../stats';
import { sparkPath } from './geometry';
import { BestLine, CountUp, RunDetail } from './RunDetail';
import { bestDiff, formatSignedDiff, scoreParts } from './stats';

// The playlist result: the total and best, a row per step (with a sparkline of its graph), and the
// selected step's detail below. Styles: `.pr-*` and `.rv-*` in ui.css.

export interface StepRow {
  drill: DrillId;
  score: number;
  /** The score as the table shows it, with its unit. */
  scoreText: string;
  accuracy: number;
  rating: number;
  /** Null if the step's analysis failed: its detail then shows the numbers alone. */
  analysis: RunAnalysis | null;
}

const SPARK_W = 80;
const SPARK_H = 20;

function Sparkline({ analysis }: { analysis: RunAnalysis | null }) {
  return (
    <svg width={SPARK_W} height={SPARK_H} viewBox={`0 0 ${SPARK_W} ${SPARK_H}`} className="pr-spark" preserveAspectRatio="none" aria-hidden="true" data-testid="result-spark">
      {analysis && <path d={sparkPath(analysis, SPARK_W, SPARK_H)} vectorEffect="non-scaling-stroke" />}
    </svg>
  );
}

/** The selected step's own numbers, left of its graph. */
function StepNumbers({ row }: { row: StepRow }) {
  const { figure, unit } = scoreParts(row.drill, row.score);
  return (
    <div className="rv-nums pr-stepnums">
      <div className="rv-big">
        <span className="rv-label">{row.drill === 'tracking' ? 'on target' : 'score'}</span>
        <b data-testid="step-score">
          {figure}
          {unit && <span className="rv-unit">{unit}</span>}
        </b>
      </div>
      {row.drill !== 'tracking' && (
        <div className="rv-big rv-acc">
          <span className="rv-label">acc</span>
          <b data-testid="step-accuracy">{`${(row.accuracy * 100).toFixed(1)}%`}</b>
        </div>
      )}
      <div className="rv-big rv-acc">
        <span className="rv-label">rating</span>
        <b data-testid="step-rating">{formatRating(row.rating)}</b>
      </div>
    </div>
  );
}

export function PlaylistResult(props: { rows: StepRow[]; total: number; best: number | null; previous: number | null; newBest: boolean }) {
  const { rows } = props;
  const [selected, setSelected] = useState(0);
  const buttons = useRef<(HTMLButtonElement | null)[]>([]);
  const diff = bestDiff(props.previous, props.total);
  const row = rows[Math.min(selected, rows.length - 1)];

  const move = (i: number, by: number) => {
    const j = Math.max(0, Math.min(rows.length - 1, i + by));
    setSelected(j);
    buttons.current[j]?.focus();
  };

  return (
    <>
      <div className="pr-top">
        <div className="rv-nums">
          <div className="rv-big">
            <span className="rv-label">total</span>
            <CountUp value={props.total} format={formatRating} newBest={props.newBest} testId="result-total" />
          </div>
          <BestLine
            best={props.best === null ? '-' : formatRating(props.best)}
            newBest={props.newBest}
            diff={diff === null ? null : formatSignedDiff(diff, formatRating)}
          />
        </div>
        <div className="pr-table" data-testid="result-steps">
          {rows.map((r, i) => (
            <button
              key={i}
              ref={(el) => {
                buttons.current[i] = el;
              }}
              type="button"
              className="pr-row"
              data-testid="result-row"
              aria-pressed={i === selected}
              onClick={() => setSelected(i)}
              onKeyDown={(ev) => {
                if (ev.key === 'ArrowDown' || ev.key === 'ArrowUp') {
                  ev.preventDefault();
                  move(i, ev.key === 'ArrowDown' ? 1 : -1);
                }
              }}
            >
              <span className="pr-idx">{i + 1}</span>
              <span className="pr-drill">{r.drill}</span>
              <Sparkline analysis={r.analysis} />
              <span className="pr-score">{r.scoreText}</span>
              <span className="pr-rating" data-testid="result-rating">
                {formatRating(r.rating)}
              </span>
            </button>
          ))}
        </div>
      </div>
      {row && (
        <div className="pr-detail" data-testid="result-step">
          <RunDetail key={selected} analysis={row.analysis} numbers={<StepNumbers row={row} />} compact />
        </div>
      )}
    </>
  );
}
