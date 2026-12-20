'use client';

import { useEffect, useRef, useState, type ReactNode } from 'react';
import { drillName } from '../../copy';
import { formatRating } from '../../../game/setup';
import type { DrillId } from '../../../sim';
import type { RunAnalysis } from '../../../stats';
import { sparkPath } from './geometry';
import { BestLine, CountUp, RunDetail } from './RunDetail';
import { bestDiff, formatSignedDiff, scoreParts } from './stats';
import { DASH } from '../../components/dash';
import { lastCellText } from '../../routines/logic';

// The playlist result: the total and best, a row per step (with a sparkline of its graph), and the
// selected step's detail below. Styles: `.pr-*` and `.rv-*` in ui.css.

export interface StepRow {
  drill: DrillId;
  score: number;
  /** The score as the table shows it, with its unit. */
  scoreText: string;
  accuracy: number;
  /** Null: not rated (a switching step of before the new rules). */
  rating: number | null;
  /** The score is an old-rules switch flicking one: shown as points. */
  points?: boolean;
  /** Null if the step's analysis failed: its detail then shows the numbers alone. */
  analysis: RunAnalysis | null;
  /** A warm-up step: dimmed, labelled `warm-up`, with no rating, no last and no change. */
  warmup: boolean;
  /** The same step of the preset's previous result (score figure as shown); null with none, or for a warm-up. */
  last: { score: number; scoreText: string; accuracy: number } | null;
}

/** The `last` column shows only when some row has a last time to compare with; warm-up rows are labelled without it. */
export const showLastColumn = (rows: readonly { last: unknown }[]): boolean => rows.some((r) => r.last !== null);

const SPARK_W = 80;
const SPARK_H = 20;

function Sparkline({ analysis }: { analysis: RunAnalysis | null }) {
  return (
    <svg width={SPARK_W} height={SPARK_H} viewBox={`0 0 ${SPARK_W} ${SPARK_H}`} className="pr-spark" preserveAspectRatio="none" aria-hidden="true" data-testid="result-spark">
      {analysis && <path d={sparkPath(analysis, SPARK_W, SPARK_H)} vectorEffect="non-scaling-stroke" />}
    </svg>
  );
}

/** The `last` cell: last time's score and accuracy, coloured by the change (up when this run scored more); `warm-up` on a warm-up row. */
function LastCell({ row }: { row: StepRow }) {
  if (row.warmup) return <span className="pr-last">warm-up</span>;
  if (row.last === null) return <span className="pr-last">{DASH}</span>;
  const change = row.score > row.last.score ? ' rv-up' : row.score < row.last.score ? ' rv-down' : '';
  return (
    <span className={`pr-last${change}`} data-testid="result-last">
      {lastCellText(row.drill, row.last)}
    </span>
  );
}

/** The selected step's own numbers, left of its graph. */
function StepNumbers({ row }: { row: StepRow }) {
  const { figure, unit } = scoreParts(row.points ? 'gridshot' : row.drill, row.score);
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
          <span className="rv-label">accuracy</span>
          <b data-testid="step-accuracy">{`${(row.accuracy * 100).toFixed(1)}%`}</b>
        </div>
      )}
      {!row.warmup && (
        <div className="rv-big rv-acc">
          <span className="rv-label">rating</span>
          <b data-testid="step-rating">{row.rating === null ? DASH : formatRating(row.rating)}</b>
        </div>
      )}
    </div>
  );
}

export function PlaylistResult(props: {
  rows: StepRow[];
  /** Null: not rated. */
  total: number | null;
  best: number | null;
  previous: number | null;
  newBest: boolean;
  /** Up and down select steps from anywhere on the page (default). Off where the page must scroll with them. */
  arrowKeys?: boolean;
  /** Below the steps (a routine's level line and copy); none by default. */
  footer?: ReactNode;
}) {
  const { rows } = props;
  const [selected, setSelected] = useState(0);
  const buttons = useRef<(HTMLButtonElement | null)[]>([]);
  const diff = props.total === null ? null : bestDiff(props.previous, props.total);
  const row = rows[Math.min(selected, rows.length - 1)];
  const lastColumn = showLastColumn(rows);

  // Up and down select the previous or next step from anywhere on the page (Tab restarts, so the
  // rows cannot be tabbed to). Focus follows only if it was on a row.
  const count = rows.length;
  const current = useRef(0);
  useEffect(() => {
    current.current = selected;
  }, [selected]);
  const arrowKeys = props.arrowKeys ?? true;
  useEffect(() => {
    if (!arrowKeys) return;
    const onKey = (ev: KeyboardEvent) => {
      if (ev.code !== 'ArrowUp' && ev.code !== 'ArrowDown') return;
      ev.preventDefault();
      const j = Math.max(0, Math.min(count - 1, current.current + (ev.code === 'ArrowDown' ? 1 : -1)));
      const focused = buttons.current.some((b) => b !== null && b === document.activeElement);
      setSelected(j);
      if (focused) buttons.current[j]?.focus();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [count, arrowKeys]);

  return (
    <>
      <div className="pr-top">
        <div className="rv-nums">
          <div className="rv-big">
            <span className="rv-label">total</span>
            {props.total === null ? <b data-testid="result-total">{DASH}</b> : <CountUp value={props.total} format={formatRating} newBest={props.newBest} testId="result-total" />}
          </div>
          <BestLine
            best={props.best === null ? DASH : formatRating(props.best)}
            newBest={props.newBest}
            diff={diff === null ? null : formatSignedDiff(diff, formatRating)}
          />
        </div>
        <div className={lastColumn ? 'pr-table pr-haslast' : 'pr-table'} data-testid="result-steps">
          {lastColumn && (
            <div className="pr-row pr-head" aria-hidden="true">
              <span />
              <span />
              <span className="pr-spark" />
              <span />
              <span className="pr-last">last</span>
              <span />
            </div>
          )}
          {rows.map((r, i) => (
            <button
              key={i}
              ref={(el) => {
                buttons.current[i] = el;
              }}
              type="button"
              className={r.warmup ? 'pr-row pr-warm' : 'pr-row'}
              data-testid="result-row"
              data-warmup={r.warmup ? '' : undefined}
              aria-pressed={i === selected}
              onClick={() => setSelected(i)}
            >
              <span className="pr-idx">{i + 1}</span>
              <span className="pr-drill">{drillName(r.drill)}</span>
              <Sparkline analysis={r.analysis} />
              <span className="pr-score">{r.scoreText}</span>
              {lastColumn && <LastCell row={r} />}
              <span className="pr-rating" data-testid="result-rating">
                {r.warmup ? (lastColumn ? '' : 'warm-up') : r.rating === null ? DASH : formatRating(r.rating)}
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
      {props.footer !== undefined && (
        <div className="pr-foot" data-testid="result-foot">
          {props.footer}
        </div>
      )}
    </>
  );
}
