'use client';

import Link from 'next/link';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { formatScore, formatScoreFigure } from '../../../game/setup';
import type { DrillId } from '../../../sim';
import type { RunAnalysis } from '../../../stats';
import { HitMap } from './HitMap';
import { RunGraph } from './RunGraph';
import { bestDiff, formatDiff, lengthLabel, scoreParts, secondaryStats } from './stats';

// The single-drill result view, in parts the playlist result can reuse: the big numbers, the run
// graph, the hit map and the secondary row. Styles: `.rv-*` in ui.css.

const COUNT_MS = 400;

function reducedMotion(): boolean {
  return typeof window !== 'undefined' && typeof window.matchMedia === 'function' && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
}

/**
 * The score, counting up from 0 once on mount (not under reduced motion). The element with the test
 * id always holds the final text and sets the width; while counting it is hidden under the
 * counter, which is written straight to the DOM per frame.
 */
function Score({ drill, score, newBest, testId }: { drill: DrillId; score: number; newBest: boolean; testId: string }) {
  const { figure, unit } = scoreParts(drill, score);
  const counter = useRef<HTMLSpanElement>(null);
  const [counting, setCounting] = useState(() => !reducedMotion() && score !== 0);

  useEffect(() => {
    if (!counting) return;
    let id = 0;
    const t0 = performance.now();
    const step = (now: number) => {
      const p = Math.min(1, (now - t0) / COUNT_MS);
      const eased = 1 - (1 - p) ** 3;
      if (counter.current) counter.current.textContent = formatScoreFigure(drill, score * eased);
      if (p < 1) id = requestAnimationFrame(step);
      else setCounting(false);
    };
    id = requestAnimationFrame(step);
    return () => cancelAnimationFrame(id);
  }, [counting, drill, score]);

  return (
    <span className="rv-score">
      <b data-testid={testId} className={newBest && !counting ? 'rv-final rv-pb' : 'rv-final'} style={counting ? { visibility: 'hidden' } : undefined}>
        {figure}
        {unit && <span className="rv-unit">{unit}</span>}
      </b>
      {counting && (
        <span className="rv-counter" aria-hidden="true">
          <span ref={counter}>{formatScoreFigure(drill, 0)}</span>
          {unit && <span className="rv-unit">{unit}</span>}
        </span>
      )}
    </span>
  );
}

export interface ResultNumbersProps {
  drill: DrillId;
  score: number;
  accuracy: number;
  /** The best to show: null while unknown or when there is none. */
  best: number | null;
  /** The best before this run, for the difference; null without one. */
  previous: number | null;
  newBest: boolean;
}

/** Score (and acc for clicking drills), then the best with this run's difference to the previous best. */
export function ResultNumbers(props: ResultNumbersProps) {
  const { drill } = props;
  const diff = bestDiff(props.previous, props.score);
  const d = diff === null ? null : formatDiff(drill, diff);
  return (
    <div className="rv-nums">
      <div className="rv-big">
        <span className="rv-label">{drill === 'tracking' ? 'on target' : 'score'}</span>
        <Score drill={drill} score={props.score} newBest={props.newBest} testId="result-score" />
      </div>
      {drill !== 'tracking' && (
        <div className="rv-big rv-acc">
          <span className="rv-label">acc</span>
          <b data-testid="result-accuracy">{`${(props.accuracy * 100).toFixed(1)}%`}</b>
        </div>
      )}
      <div className="rv-best">
        <span className={props.newBest ? 'rv-label rv-pblabel' : 'rv-label'}>{props.newBest ? 'new best' : 'best'}</span>
        <span className="rv-bestrow">
          <b data-testid="result-best">{props.best === null ? '-' : formatScore(drill, props.best)}</b>
          {d && (
            <span data-testid="result-diff" className={d.sign > 0 ? 'rv-diff rv-up' : d.sign < 0 ? 'rv-diff rv-down' : 'rv-diff'}>
              {d.text}
            </span>
          )}
        </span>
      </div>
    </div>
  );
}

/** The drill's secondary numbers, label over number. */
export function RunStats({ analysis }: { analysis: RunAnalysis }) {
  return (
    <div className="rv-stats">
      {secondaryStats(analysis).map((c) => (
        <div key={c.key} className="rv-stat">
          <span className="rv-label">{c.label}</span>
          <b data-testid={`result-stat-${c.key}`}>
            {c.value}
            {c.unit === '%' || c.unit === '°' ? c.unit : c.unit && <span className="rv-unit">{` ${c.unit}`}</span>}
          </b>
        </div>
      ))}
    </div>
  );
}

/** Numbers, graph and (clicking drills) hit map side by side, the secondary row below. */
export function RunDetail(props: ResultNumbersProps & { analysis: RunAnalysis | null }) {
  const { analysis } = props;
  const map = analysis !== null && analysis.drill !== 'tracking';
  return (
    <div className="rv-body">
      <div className={map ? 'rv-main' : 'rv-main rv-nomap'}>
        <ResultNumbers {...props} />
        {analysis && <RunGraph analysis={analysis} />}
        {map && <HitMap analysis={analysis} />}
      </div>
      {analysis && <RunStats analysis={analysis} />}
    </div>
  );
}

/** The result view's frame over the arena: drill and length, the page's content, restart and home. */
export function RunResultPanel(props: { heading: string; durationMs: number; onRestart: () => void; children: ReactNode }) {
  return (
    <div data-testid="result" className="rv">
      <div className="rv-wrap">
        <header className="rv-head">
          <h1>{props.heading}</h1>
          <span className="rv-len">{lengthLabel(props.durationMs)}</span>
        </header>
        {props.children}
        <div className="rv-ctl">
          <button type="button" onClick={props.onRestart} className="rv-restart">
            restart
          </button>
          <Link href="/" className="rv-home">
            home
          </Link>
        </div>
      </div>
    </div>
  );
}
