'use client';

import { useId, useLayoutEffect, useRef, useState } from 'react';
import type { RunAnalysis } from '../../../stats';
import { Legend } from '../../components/Legend';
import { areaPath, curvePath, graphModel, linear, runGraphLegend } from './geometry';

/** Room for the y numbers (up to four digits), the axis label above the plot and the x numbers below. */
const PAD = { left: 40, right: 10, top: 28, bottom: 24 };
/** Misses sit in a lane along the bottom, one mark per miss stacked upwards, at most this many. */
const MISS_STACK = 3;
const MISS_R = 2.5;
const MISS_STEP = 7;

/**
 * The run over time (see graphModel): kills per second, flick times or on-target percent as a
 * smooth monotone curve of the running average over the dim raw values (clusters: its score so far),
 * and the misses, named by a legend above the plot's right edge. Sized to its box in pixels so text and lines stay crisp; draws in
 * once from left to right (`.rv-reveal`, off under reduced motion).
 */
export function RunGraph({ analysis }: { analysis: RunAnalysis }) {
  const box = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState<{ w: number; h: number } | null>(null);
  const clipId = useId();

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

  const m = graphModel(analysis);
  return (
    <div ref={box} className="rv-graph" data-testid="result-graph">
      <Legend items={runGraphLegend(m, analysis.drill)} />
      {size && size.w > PAD.left + PAD.right && size.h > PAD.top + PAD.bottom && (
        <Plot m={m} w={size.w} h={size.h} clipId={clipId} />
      )}
    </div>
  );
}

function Plot({ m, w, h, clipId }: { m: ReturnType<typeof graphModel>; w: number; h: number; clipId: string }) {
  const x0 = PAD.left;
  const x1 = w - PAD.right;
  const y0 = h - PAD.bottom;
  const y1 = PAD.top;
  const sx = linear(0, m.endS, x0, x1);
  const sy = linear(0, m.yMax, y0, y1);
  const crisp = (v: number) => Math.round(v) + 0.5;
  const lastX = m.xTicks[m.xTicks.length - 1];
  return (
    <svg width={w} height={h} viewBox={`0 0 ${w} ${h}`} role="img" aria-label="Run graph" className="rv-svg">
      <defs>
        <clipPath id={clipId}>
          <rect className="rv-reveal" x={0} y={0} width={w} height={h} />
        </clipPath>
      </defs>
      <text x={0} y={y1 - 14} className="rv-tick rv-axis" data-testid="graph-label">
        {m.label}
      </text>
      {m.yTicks.map((t) => (
        <g key={`y${t}`}>
          <line x1={x0} x2={x1} y1={crisp(sy(t))} y2={crisp(sy(t))} className={t === 0 ? 'rv-base' : 'rv-grid'} />
          <text x={x0 - 8} y={sy(t)} dy="0.35em" textAnchor="end" className="rv-tick">
            {t}
          </text>
        </g>
      ))}
      {m.xTicks.map((t) => (
        <text
          key={`x${t}`}
          x={Math.min(sx(t), x1)}
          y={y0 + 16}
          textAnchor={t === lastX && t > 0 && sx(t) > x1 - 8 ? 'end' : 'middle'}
          className="rv-tick"
        >
          {t}
        </text>
      ))}
      <g clipPath={`url(#${clipId})`}>
        <path d={areaPath(m.main, sx, sy, y0)} className="rv-area" />
        {m.raw.length > 1 && <path d={curvePath(m.raw, sx, sy)} className="rv-raw" />}
        <path d={curvePath(m.main, sx, sy)} className="rv-line" />
        {m.dots && m.main.map((p, i) => <circle key={`d${i}`} cx={sx(p.x)} cy={sy(p.y)} r={2.5} className="rv-dot" />)}
        {m.misses.map((p, i) => {
          const cx = sx(p.x);
          let d = '';
          for (let k = 0; k < Math.min(p.n, MISS_STACK); k++) {
            const cy = y0 - 7 - k * MISS_STEP;
            d += `M${cx - MISS_R} ${cy - MISS_R}L${cx + MISS_R} ${cy + MISS_R}M${cx - MISS_R} ${cy + MISS_R}L${cx + MISS_R} ${cy - MISS_R}`;
          }
          return <path key={`m${i}`} d={d} className="rv-miss" data-testid="graph-miss" />;
        })}
      </g>
    </svg>
  );
}
