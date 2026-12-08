'use client';

import { useLayoutEffect, useRef, useState, type ReactElement } from 'react';
import { fmtCm, type EstimatePoint } from '../../finder';
import { linear } from '../play/result/geometry';
import { Legend } from '../components/Legend';
import { DOT_R, estimateLegend, loneBand, sessionTicks } from './graph';

// The finder dashboard's graph: each plotted session's stored result over the sessions (numbered as in
// the history), cm/360 on a log scale. The 80% range as a band with a thin line through the estimates
// (a result alone in its band as a bar wider than its dot), found as a filled dot, flat as a hollow one,
// an edge as a chevron at the tested end pointing past it, and the settings' cm/360 as a dashed line.
// The x axis numbers only the sessions it plots: another setup's session keeps its place, as a gap.
// Its legend (top right) names the estimate, its likely range and your sens.
// The history graph's tokens.
// Styles: `.fd-graph`, `.fd-g*` in ui.css.

/** Room for the y numbers and the axis label above, the session numbers and their label below, the current value right. */
const PAD = { left: 56, right: 44, top: 26, bottom: 24 };
/** The first and last points sit this far inside the plot. */
const INSET = 12;
/** The y axis spans at least this ratio of cm/360, so a few close results do not fill it with noise. */
const MIN_RATIO = 1.3;
/**
 * Sets of cm/360 values the y axis may mark, densest first: the first whose marks in view sit at least
 * TICK_GAP px apart on the log scale is used.
 */
const Y_TICKS = [
  [5, 10, 15, 20, 25, 30, 35, 40, 45, 50, 60, 70, 80, 90, 100, 120, 150, 200, 300],
  [5, 10, 20, 30, 40, 50, 60, 80, 100, 150, 200, 300],
  [5, 10, 20, 40, 60, 100, 200, 300],
  [3, 10, 30, 100, 300],
];
const TICK_GAP = 22;

/** The y marks in view (between ln lo and ln hi), as spaced as TICK_GAP asks; `y` maps cm/360 to px. */
function yTicks(lnLo: number, lnHi: number, y: (cm: number) => number): number[] {
  let shown: number[] = [];
  for (const set of Y_TICKS) {
    shown = set.filter((t) => Math.log(t) >= lnLo && Math.log(t) <= lnHi);
    if (shown.every((t, i) => i === 0 || y(shown[i - 1]) - y(t) >= TICK_GAP)) break;
  }
  return shown;
}

/** Null under two points: one dot says nothing the hero does not. */
export function EstimateGraph(p: { points: readonly EstimatePoint[]; current: number }): ReactElement | null {
  const box = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState<{ w: number; h: number } | null>(null);
  const shown = p.points.length >= 2;

  useLayoutEffect(() => {
    const el = box.current;
    if (!el) return;
    const ro = new ResizeObserver(() => {
      const w = Math.round(el.clientWidth);
      const h = Math.round(el.clientHeight);
      setSize((s) => (s && s.w === w && s.h === h ? s : { w, h }));
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, [shown]);

  if (!shown) return null;
  return (
    <div ref={box} className="fd-graph" data-testid="finder-graph">
      <Legend items={estimateLegend(p.points, p.current)} testId="finder-legend" />
      {size && size.w > PAD.left + PAD.right + 2 * INSET && size.h > PAD.top + PAD.bottom && <Plot points={p.points} current={p.current} w={size.w} h={size.h} />}
    </div>
  );
}

/** Where a point is drawn: an edge at the tested end it lies past, else its estimate. */
function markCm(p: EstimatePoint): number {
  if (p.state !== 'edge') return p.cm360;
  return p.edge === 'slower' ? p.testedMax : p.testedMin;
}

/** Runs of neighbouring results with a range (an edge breaks the band). */
function bandRuns(points: readonly EstimatePoint[]): EstimatePoint[][] {
  const runs: EstimatePoint[][] = [];
  let run: EstimatePoint[] = [];
  for (const p of points) {
    if (p.state === 'edge') {
      if (run.length > 0) runs.push(run);
      run = [];
    } else run.push(p);
  }
  if (run.length > 0) runs.push(run);
  return runs;
}

function Plot({ points, current, w, h }: { points: readonly EstimatePoint[]; current: number; w: number; h: number }) {
  const x0 = PAD.left + INSET;
  const x1 = w - PAD.right - INSET;
  const y0 = h - PAD.bottom;
  const y1 = PAD.top;
  const hasCurrent = Number.isFinite(current) && current > 0;

  let lo = Infinity;
  let hi = -Infinity;
  const take = (v: number) => {
    if (!(Number.isFinite(v) && v > 0)) return;
    lo = Math.min(lo, v);
    hi = Math.max(hi, v);
  };
  for (const p of points) {
    take(markCm(p));
    if (p.state !== 'edge') {
      take(p.low);
      take(p.high);
    }
  }
  if (hasCurrent) take(current);
  let lnLo = Math.log(lo);
  let lnHi = Math.log(hi);
  if (lnHi - lnLo < Math.log(MIN_RATIO)) {
    const mid = (lnLo + lnHi) / 2;
    lnLo = mid - Math.log(MIN_RATIO) / 2;
    lnHi = mid + Math.log(MIN_RATIO) / 2;
  }
  // Room above and below, so a chevron or a band's end never sits on the plot's edge.
  const room = (lnHi - lnLo) * 0.08;
  lnLo -= room;
  lnHi += room;
  const sy = linear(lnLo, lnHi, y0, y1);
  const y = (cm: number) => sy(Math.log(cm));
  const ticks = yTicks(lnLo, lnHi, y);
  const first = points[0].n;
  const last = points[points.length - 1].n;
  const sx = linear(first, last, x0, x1);
  const crisp = (v: number) => Math.round(v) + 0.5;
  const r = (v: number) => Math.round(v * 100) / 100;

  return (
    <svg width={w} height={h} viewBox={`0 0 ${w} ${h}`} role="img" aria-label="Estimate graph" className="rv-svg">
      <text x={0} y={y1 - 14} className="rv-tick rv-axis">
        cm/360
      </text>
      {ticks.map((t) => (
        <g key={`y${t}`}>
          <line x1={PAD.left} x2={w - PAD.right} y1={crisp(y(t))} y2={crisp(y(t))} className="rv-grid" />
          <text x={PAD.left - 8} y={y(t)} dy="0.35em" textAnchor="end" className="rv-tick">
            {t}
          </text>
        </g>
      ))}
      <line x1={PAD.left} x2={w - PAD.right} y1={crisp(y0)} y2={crisp(y0)} className="rv-base" />
      <text x={0} y={y0 + 16} className="rv-tick">
        Session
      </text>
      {sessionTicks(
        points.map((p) => p.n),
        sx,
      ).map((t) => (
        <text key={`x${t}`} x={sx(t)} y={y0 + 16} textAnchor="middle" className="rv-tick" data-testid="finder-graph-session">
          {t}
        </text>
      ))}
      {bandRuns(points).map((run) =>
        run.length === 1 ? (
          <LoneBand key={`b${run[0].n}`} {...loneBand(r(sx(run[0].n)), r(y(run[0].high)), r(y(run[0].low)))} />
        ) : (
          <path
            key={`b${run[0].n}`}
            d={`M${run.map((p) => `${r(sx(p.n))} ${r(y(p.high))}`).join('L')}L${[...run]
              .reverse()
              .map((p) => `${r(sx(p.n))} ${r(y(p.low))}`)
              .join('L')}Z`}
            className="fd-gband"
          />
        ),
      )}
      {bandRuns(points)
        .filter((run) => run.length > 1)
        .map((run) => (
          <path key={`l${run[0].n}`} d={`M${run.map((p) => `${r(sx(p.n))} ${r(y(p.cm360))}`).join('L')}`} className="fd-gline" />
        ))}
      {hasCurrent && (
        <g data-testid="finder-graph-current">
          <line x1={PAD.left} x2={w - PAD.right} y1={crisp(y(current))} y2={crisp(y(current))} className="fd-gcur" />
          <text x={w - PAD.right + 6} y={y(current)} dy="0.35em" className="rv-tick fd-gcurtext">
            {fmtCm(current)}
          </text>
        </g>
      )}
      {points.map((p) => {
        const cx = r(sx(p.n));
        const cy = r(y(markCm(p)));
        if (p.state === 'edge') {
          // Up past the slower end (more cm/360), down past the faster end.
          const k = p.edge === 'slower' ? -1 : 1;
          return <path key={p.n} d={`M${cx - 5} ${cy - 3 * k}L${cx} ${cy + 3 * k}L${cx + 5} ${cy - 3 * k}`} className="fd-gedge" data-testid="finder-point" data-state="edge" />;
        }
        return <circle key={p.n} cx={cx} cy={cy} r={DOT_R} className={p.state === 'found' ? 'fd-gfound' : 'fd-gflat'} data-testid="finder-point" data-state={p.state} />;
      })}
    </svg>
  );
}

function LoneBand(b: { x: number; y: number; width: number; height: number }) {
  return <rect x={b.x} y={b.y} width={b.width} height={b.height} rx={3} className="fd-gband" data-testid="finder-graph-loneband" />;
}
