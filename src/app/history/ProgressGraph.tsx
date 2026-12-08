'use client';

import { useLayoutEffect, useRef, useState } from 'react';
import { curvePath, linear, type Pt } from '../play/result/geometry';
import { Legend, type LegendItem } from '../components/Legend';
import { utcDay } from '../../account/periods';
import { graphPoints, niceRange, runTicks, type GraphPoint } from './logic';

/** Room for the y numbers, the axis label above the plot and the run numbers below. */
const PAD = { left: 48, right: 10, top: 28, bottom: 24 };
/** The first and last dots sit this far inside the plot. */
const INSET = 6;

/**
 * Score over time for one drill and length (or a preset's totals): each run a dim dot at its run
 * number, the rolling average of 10 as the blue line, the running best as a thin yellow step line.
 * With `times` (ms, one per value, oldest first) the runs sit along their days instead, the axis
 * labelled by date, and the scores get some room above and below. The newest MAX_GRAPH_POINTS runs
 * only. Without `trend` (too few runs to say anything) the dots only. The y axis spans at least `minSpan`. Sized to its box in pixels so text and lines stay crisp.
 */
export function ProgressGraph(props: { values: readonly number[]; times?: readonly number[]; label: string; minSpan?: number; trend?: boolean }) {
  const trend = props.trend ?? true;
  const box = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState<{ w: number; h: number } | null>(null);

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
  }, []);

  const pts = graphPoints(props.values);
  return (
    <div ref={box} className="hs-graph" data-testid="hist-graph">
      <Legend items={legendItems(trend ? pts.length : Math.min(pts.length, 1))} testId="hist-legend" />
      {size && size.w > PAD.left + PAD.right + 2 * INSET && size.h > PAD.top + PAD.bottom && (
        <Plot pts={pts} times={props.times} label={props.label} minSpan={props.minSpan ?? 0} trend={trend} w={size.w} h={size.h} />
      )}
    </div>
  );
}

/** The names of what is drawn: the dots always, the two lines from a second run. */
function legendItems(runs: number): LegendItem[] {
  if (runs === 0) return [];
  const items: LegendItem[] = [{ name: 'Run', mark: 'dot' }];
  if (runs > 1) items.push({ name: 'Average of 10', mark: 'line' }, { name: 'Best', mark: 'step' });
  return items;
}

/** The running best as steps: level until the next run, then up. */
function stepPath(pts: readonly Pt[], sx: (v: number) => number, sy: (v: number) => number): string {
  if (pts.length === 0) return '';
  const r = (v: number) => Math.round(v * 100) / 100;
  let d = `M${r(sx(pts[0].x))} ${r(sy(pts[0].y))}`;
  for (let i = 1; i < pts.length; i++) {
    if (pts[i].y !== pts[i - 1].y) d += `H${r(sx(pts[i].x))}V${r(sy(pts[i].y))}`;
  }
  return `${d}H${r(sx(pts[pts.length - 1].x))}`;
}

/** A day on the time axis, `mm-dd` in UTC. */
const dayTick = (ms: number) => utcDay(ms).slice(5);

function Plot({ pts, times, label, minSpan, trend, w, h }: { pts: GraphPoint[]; times?: readonly number[]; label: string; minSpan: number; trend: boolean; w: number; h: number }) {
  const x0 = PAD.left + INSET;
  const x1 = w - PAD.right - INSET;
  const y0 = h - PAD.bottom;
  const y1 = PAD.top;
  const empty = pts.length === 0;
  let lo = Infinity;
  let hi = -Infinity;
  for (const p of pts) {
    lo = Math.min(lo, p.value, p.avg);
    hi = Math.max(hi, p.value, p.avg, p.best);
  }
  if (!empty && hi - lo < minSpan) {
    // A few close totals or percentages would otherwise fill the plot with noise.
    const mid = (lo + hi) / 2;
    lo = Math.max(0, mid - minSpan / 2);
    hi = lo + minSpan;
  }
  // Along dates: a run's x is its time, and the scores are kept off the plot's edges.
  const dated = times !== undefined && times.length > 0 && pts.every((p) => Number.isFinite(times[p.n - 1]));
  if (dated && !empty) {
    const room = hi > lo ? (hi - lo) * 0.12 : Math.max(Math.abs(hi) * 0.05, 1);
    lo = lo >= 0 ? Math.max(0, lo - room) : lo - room;
    hi += room;
  }
  const y = niceRange(lo, hi);
  const xOf = (p: GraphPoint) => (dated ? times![p.n - 1] : p.n);
  const first = empty ? 1 : xOf(pts[0]);
  const last = empty ? 1 : xOf(pts[pts.length - 1]);
  // One run, or all at one time: in the middle.
  const sx = first === last ? () => (x0 + x1) / 2 : linear(first, last, x0, x1);
  const sy = linear(y.min, y.max, y0, y1);
  const crisp = (v: number) => Math.round(v) + 0.5;
  const ticks = empty || dated ? [] : runTicks(first, last);
  const days = dated && !empty ? [...new Set(first === last ? [first] : [first, (first + last) / 2, last])] : [];
  return (
    <svg width={w} height={h} viewBox={`0 0 ${w} ${h}`} role="img" aria-label="Progress graph" className="rv-svg">
      <text x={0} y={y1 - 14} className="rv-tick rv-axis">
        {label}
      </text>
      {y.ticks.map((t, i) => (
        <g key={`y${t}`}>
          <line x1={PAD.left} x2={w - PAD.right} y1={crisp(sy(t))} y2={crisp(sy(t))} className={i === 0 ? 'rv-base' : 'rv-grid'} />
          {!empty && (
            <text x={PAD.left - 8} y={sy(t)} dy="0.35em" textAnchor="end" className="rv-tick">
              {t.toFixed(y.digits)}
            </text>
          )}
        </g>
      ))}
      {!dated && (
        <text x={PAD.left - 8} y={y0 + 16} textAnchor="end" className="rv-tick">
          run
        </text>
      )}
      {days.map((t, i) => (
        <text key={`d${t}`} x={sx(t)} y={y0 + 16} textAnchor={days.length === 1 ? 'middle' : i === 0 ? 'start' : i === days.length - 1 ? 'end' : 'middle'} className="rv-tick" data-testid="graph-day">
          {dayTick(t)}
        </text>
      ))}
      {ticks.map((t) => (
        <text key={`x${t}`} x={sx(t)} y={y0 + 16} textAnchor="middle" className="rv-tick">
          {t}
        </text>
      ))}
      {pts.map((p) => (
        <circle key={p.n} cx={sx(xOf(p))} cy={sy(p.value)} r={2} className="hs-dot" data-testid="hist-dot" />
      ))}
      {trend && pts.length > 1 && (
        <>
          <path d={stepPath(pts.map((p) => ({ x: xOf(p), y: p.best })), sx, sy)} className="hs-best" data-testid="hist-bestline" />
          <path d={curvePath(pts.map((p) => ({ x: xOf(p), y: p.avg })), sx, sy)} className="rv-line" data-testid="hist-avgline" />
        </>
      )}
    </svg>
  );
}
