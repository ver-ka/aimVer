'use client';

import { useEffect, useRef, useState, type ReactNode } from 'react';
import { Button, ButtonLink } from '../../components/Button';
import { BackIcon } from '../../components/icons';
import { formatScore, formatScoreFigure } from '../../../game/setup';
import type { DrillId } from '../../../sim';
import type { RunStatus } from '../../../sync/hooks';
import type { RunAnalysis } from '../../../stats';
import { hasHitMap } from './geometry';
import { HitMap } from './HitMap';
import { RunGraph } from './RunGraph';
import { ShareMenu } from './ShareMenu';
import type { ShareRun } from './share';
import { bestDiff, boardText, formatDiff, scoreParts, secondaryStats } from './stats';
import { DASH } from '../../components/dash';

// The result views' parts, shared by the single-drill and the playlist result: the big numbers, the
// run graph, the hit map and the secondary row. Styles: `.rv-*` in ui.css.

const COUNT_MS = 400;

function reducedMotion(): boolean {
  return typeof window !== 'undefined' && typeof window.matchMedia === 'function' && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
}

/**
 * A big number counting up from 0 once on mount (not under reduced motion). The element with the
 * test id always holds the final text (`format(value)` then `unit`) and sets the width; while
 * counting it is hidden under the counter, which is written straight to the DOM per frame. On a new
 * best it settles in yellow when the count ends.
 */
export function CountUp(props: { value: number; format: (v: number) => string; unit?: string; newBest: boolean; testId: string }) {
  const { value, format, unit = '', newBest, testId } = props;
  const counter = useRef<HTMLSpanElement>(null);
  const [counting, setCounting] = useState(() => !reducedMotion() && value !== 0);

  useEffect(() => {
    if (!counting) return;
    let id = 0;
    const t0 = performance.now();
    const step = (now: number) => {
      const p = Math.min(1, (now - t0) / COUNT_MS);
      const eased = 1 - (1 - p) ** 3;
      if (counter.current) counter.current.textContent = format(value * eased);
      if (p < 1) id = requestAnimationFrame(step);
      else setCounting(false);
    };
    id = requestAnimationFrame(step);
    return () => cancelAnimationFrame(id);
  }, [counting, format, value]);

  return (
    <span className="rv-score">
      <b data-testid={testId} className={newBest && !counting ? 'rv-final rv-pb' : 'rv-final'} style={counting ? { visibility: 'hidden' } : undefined}>
        {format(value)}
        {unit && <span className="rv-unit">{unit}</span>}
      </b>
      {counting && (
        <span className="rv-counter" aria-hidden="true">
          <span ref={counter}>{format(0)}</span>
          {unit && <span className="rv-unit">{unit}</span>}
        </span>
      )}
    </span>
  );
}

/** `best` or `new best`, the best (test id `result-best`) and the signed difference (`result-diff`). */
export function BestLine(props: { best: string; newBest: boolean; diff: { text: string; sign: 1 | -1 | 0 } | null }) {
  const { diff } = props;
  return (
    <div className="rv-best">
      <span className={props.newBest ? 'rv-label rv-pblabel' : 'rv-label'}>{props.newBest ? 'new best' : 'best'}</span>
      <span className="rv-bestrow">
        <b data-testid="result-best">{props.best}</b>
        {diff && (
          <span data-testid="result-diff" className={diff.sign > 0 ? 'rv-diff rv-up' : diff.sign < 0 ? 'rv-diff rv-down' : 'rv-diff'}>
            {diff.text}
          </span>
        )}
      </span>
    </div>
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
  /** A ranked run's board status: its line shows the rank, `ranked`, `held`, `unranked`, `checking` or `waiting` (boardText). Absent: no line. */
  board?: RunStatus | null;
  /** The best line; false where the best is not the viewer's to compare (another player's run). Default true. */
  showBest?: boolean;
  /**
   * The run and its page's URL on a verified run: the share menu after the board's rank, or alone with
   * no board line. `message` replaces the run's own (a daily's line). Absent or null: none.
   */
  share?: { run: ShareRun; url: string; message?: string } | null;
  /** The S key opens the share menu (the play result). */
  shareKey?: boolean;
}

/** Score (and accuracy, but for tracking: switchtrack's is held on a target / held), then the best with this run's difference to the previous best. */
export function ResultNumbers(props: ResultNumbersProps) {
  const { drill } = props;
  const diff = bestDiff(props.previous, props.score);
  const { unit } = scoreParts(drill, props.score);
  return (
    <div className="rv-nums">
      <div className="rv-big">
        <span className="rv-label">{drill === 'tracking' ? 'on target' : 'score'}</span>
        <CountUp value={props.score} format={FIGURE[drill]} unit={unit} newBest={props.newBest} testId="result-score" />
      </div>
      {drill !== 'tracking' && (
        <div className="rv-big rv-acc">
          <span className="rv-label">accuracy</span>
          <b data-testid="result-accuracy">{`${(props.accuracy * 100).toFixed(1)}%`}</b>
        </div>
      )}
      {props.showBest !== false && (
        <BestLine best={props.best === null ? DASH : formatScore(drill, props.best)} newBest={props.newBest} diff={diff === null ? null : formatDiff(drill, diff)} />
      )}
      {props.board && (
        <div className="rv-best">
          <span className="rv-label">board</span>
          <b data-testid="result-board" className={podium(props.board)}>
            {boardText(props.board)}
          </b>
          {props.share && <ShareMenu run={props.share.run} url={props.share.url} message={props.share.message} openKey={props.shareKey} />}
        </div>
      )}
      {props.share && !props.board && (
        <div className="rv-best">
          <ShareMenu run={props.share.run} url={props.share.url} message={props.share.message} openKey={props.shareKey} />
        </div>
      )}
    </div>
  );
}

/** The podium's colour (ui.css `.rv-rank.rk-n`) for a verified rank of 1 to 3. */
function podium(s: RunStatus): string | undefined {
  return s.state === 'verified' && s.rank !== null && s.rank <= 3 ? `rv-rank rk-${s.rank}` : undefined;
}

/** Stable formatters per drill, so the count-up's effect does not restart on a re-render. */
const FIGURE: Record<DrillId, (v: number) => string> = {
  gridshot: (v) => formatScoreFigure('gridshot', v),
  flicks: (v) => formatScoreFigure('flicks', v),
  precision: (v) => formatScoreFigure('precision', v),
  tracking: (v) => formatScoreFigure('tracking', v),
  clusters: (v) => formatScoreFigure('clusters', v),
  switchtrack: (v) => formatScoreFigure('switchtrack', v),
  switchflick: (v) => formatScoreFigure('switchflick', v),
};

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

/**
 * The left column (`numbers`), graph and (clicking drills: hasHitMap) hit map side by side, the secondary row
 * below. `compact` is the shorter row the playlist result uses under its table. `pending` stands
 * where the graph goes while there is no analysis (a stored log still loading, or its failure).
 */
export function RunDetail(props: { analysis: RunAnalysis | null; numbers: ReactNode; compact?: boolean; pending?: ReactNode }) {
  const { analysis } = props;
  const map = analysis !== null && hasHitMap(analysis.drill);
  const cls = ['rv-main', map ? '' : 'rv-nomap', props.compact ? 'rv-compact' : ''].filter(Boolean).join(' ');
  return (
    <div className="rv-body">
      <div className={cls}>
        {props.numbers}
        {analysis ? <RunGraph analysis={analysis} /> : props.pending}
        {map && <HitMap analysis={analysis} />}
      </div>
      {analysis && <RunStats analysis={analysis} />}
    </div>
  );
}

/**
 * The result view's frame: heading and a dim note (length), with `aside` beside them; the page's
 * content; then Restart, the one primary button (only with `onRestart`), and a link home, or to `back` when given (`name`,
 * when given, is its accessible name: `board gridshot 30 s`).
 */
export function RunResultPanel(props: {
  heading: string;
  /** The heading is a player's text (a custom preset's name): marked data-player. */
  player?: boolean;
  note: string;
  aside?: ReactNode;
  onRestart?: () => void;
  back?: { href: string; label: string; name?: string };
  children: ReactNode;
}) {
  const back = props.back ?? { href: '/', label: 'home' };
  return (
    <div data-testid="result" className="rv">
      <div className="rv-wrap">
        <header className="rv-head">
          <h1 data-player={props.player ? '' : undefined}>{props.heading}</h1>
          <span className="rv-len">{props.note}</span>
          {props.aside}
        </header>
        {props.children}
        <div className="rv-ctl">
          {props.onRestart && (
            <Button kind="primary" onClick={props.onRestart}>
              restart
            </Button>
          )}
          <ButtonLink href={back.href} icon={<BackIcon size={16} />} aria-label={back.name}>
            {back.label}
          </ButtonLink>
        </div>
      </div>
    </div>
  );
}
