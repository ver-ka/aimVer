import type { RunAnalysis } from '../../../stats';
import { HITMAP_EDGE, HITMAP_SPAN, clipToBox, mapDots } from './geometry';

const S = HITMAP_SPAN;
const CROSS = 0.28;

/**
 * Where the clicks landed relative to the target, in target radii (the circle is the target's
 * edge): hits green, misses red (pulled in to the plot's edge when further out), a cross at the
 * mean offset of the hits.
 */
export function HitMap({ analysis }: { analysis: RunAnalysis }) {
  const dots = mapDots(analysis.clicks, analysis.drill === 'flicks' && analysis.kills.length > 0 && analysis.kills[0].flickMs === null);
  // Smaller dots once there are many, so a dense cluster still shows its shape.
  const r = dots.length > 150 ? 0.045 : dots.length > 60 ? 0.055 : 0.065;
  const bias = analysis.bias && clipToBox(analysis.bias.nx, analysis.bias.ny, HITMAP_EDGE);
  return (
    <div className="rv-map">
      <svg viewBox={`${-S} ${-S} ${2 * S} ${2 * S}`} role="img" aria-label="hit map" data-testid="result-hitmap" className="rv-svg">
        <line x1={-S} x2={S} y1={0} y2={0} className="rv-grid" vectorEffect="non-scaling-stroke" />
        <line x1={0} x2={0} y1={-S} y2={S} className="rv-grid" vectorEffect="non-scaling-stroke" />
        <circle cx={0} cy={0} r={1} className="rv-edge" vectorEffect="non-scaling-stroke" />
        {dots.map((d, i) =>
          d.hit ? null : <circle key={i} cx={d.x} cy={-d.y} r={r} className="rv-mapmiss" data-testid="hitmap-miss" />,
        )}
        {dots.map((d, i) => (d.hit ? <circle key={i} cx={d.x} cy={-d.y} r={r} className="rv-maphit" data-testid="hitmap-hit" /> : null))}
        {bias && (
          <g data-testid="hitmap-bias">
            <path d={cross(bias.x, -bias.y)} className="rv-biasback" vectorEffect="non-scaling-stroke" />
            <path d={cross(bias.x, -bias.y)} className="rv-bias" vectorEffect="non-scaling-stroke" />
          </g>
        )}
      </svg>
    </div>
  );
}

function cross(x: number, y: number): string {
  return `M${x - CROSS} ${y}H${x + CROSS}M${x} ${y - CROSS}V${y + CROSS}`;
}
