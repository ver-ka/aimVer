'use client';

import { useId, useLayoutEffect, useRef, useState } from 'react';
import type { RunAnalysis } from '../../../stats';
import { areaPath, graphModel, linePath, linear } from './geometry';

const PAD = { left: 30, right: 10, top: 10, bottom: 24 };
/** Point markers only while they stay apart. */
const MAX_DOTS = 20;
/** Misses sit in a lane along the bottom, one mark per miss stacked upwards, at most this many. */
const MISS_STACK = 3;
const MISS_R = 2.5;
const MISS_STEP = 7;

/**
 * The run over time: hits per second (clicking drills) with a smoothed line and the misses, or
 * on-target percent (tracking). Sized to its box in pixels so text and lines stay crisp; draws in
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
      {size && size.w > PAD.left + PAD.right && size.h > PAD.top + PAD.bottom && (
        <Plot m={m} dots={analysis.seconds.length > 1 && analysis.seconds.length <= MAX_DOTS} w={size.w} h={size.h} clipId={clipId} />
      )}
    </div>
  );
}

function Plot({ m, dots, w, h, clipId }: { m: ReturnType<typeof graphModel>; dots: boolean; w: number; h: number; clipId: string }) {
  const x0 = PAD.left;
  const x1 = w - PAD.right;
  const y0 = h - PAD.bottom;
  const y1 = PAD.top;
  const sx = linear(0, m.endS, x0, x1);
  const sy = linear(0, m.yMax, y0, y1);
  const crisp = (v: number) => Math.round(v) + 0.5;
  const lastX = m.xTicks[m.xTicks.length - 1];
  return (
    <svg width={w} height={h} viewBox={`0 0 ${w} ${h}`} role="img" aria-label="run graph" className="rv-svg">
      <defs>
        <clipPath id={clipId}>
          <rect className="rv-reveal" x={0} y={0} width={w} height={h} />
        </clipPath>
      </defs>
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
        {m.smoothed.length > 0 && <path d={linePath(m.smoothed, sx, sy)} className="rv-smooth" />}
        <path d={linePath(m.main, sx, sy)} className="rv-line" />
        {dots && m.main.map((p, i) => <circle key={`d${i}`} cx={sx(p.x)} cy={sy(p.y)} r={2.5} className="rv-dot" />)}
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
