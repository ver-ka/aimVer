'use client';

import { useEffect, useRef, type CSSProperties } from 'react';
import { crosshairRects, mountCrosshair } from '../../../render/crosshair';
import { THEMES } from '../../../render/display';
import type { CrosshairSettings } from '../../../store';
import { MAP_STILL_IMAGE } from '../../home/stills';

/** One mount point: the crosshair, redrawn on every change (mountCrosshair draws only when the settings differ). */
function Hair({ c, testId, className, style }: { c: CrosshairSettings; testId: string; className: string; style?: CSSProperties }) {
  const el = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (el.current) mountCrosshair(el.current, c);
  }, [c]);
  return <div ref={el} className={className} style={style} data-testid={testId} />;
}

/** The big box is 248px, so it shows 124px each way from the centre. */
const BIG_HALF = 124;

/** The big preview's scale: 8, or less (in tenths) when the crosshair would run past the box. */
export function bigScale(c: CrosshairSettings): number {
  let extent = 0;
  for (const r of crosshairRects(c)) extent = Math.max(extent, Math.abs(r.x), Math.abs(r.x + r.w), Math.abs(r.y), Math.abs(r.y + r.h));
  if (extent <= 0) return 8;
  return Math.min(8, Math.max(1, Math.floor((BIG_HALF / extent) * 10) / 10));
}

/**
 * The crosshair tab's left column: the crosshair at 8x (the same vector drawing, scaled by CSS, so it is
 * crisp) on a faint grid, then three real-size tiles: the map (the gridshot scene in the game's own look), the white room and a
 * target, each drawn by mountCrosshair at the size it has in a drill.
 */
export function CrosshairPreviews({ c, target }: { c: CrosshairSettings; target: string }) {
  const scale = bigScale(c);
  return (
    <div className="xh-previews">
      <div className="xh-big" data-testid="preview-big" role="img" aria-label="crosshair enlarged">
        <Hair c={c} testId="preview" className="xh-big-el" style={{ ['--xh-scale' as string]: scale }} />
      </div>
      <span className="xh-cap">{scale}× · real size below</span>
      <div className="xh-tiles">
        <figure className="xh-tile">
          <div className="xh-ground" style={{ backgroundImage: `url(${MAP_STILL_IMAGE.src})` }}>
            <Hair c={c} testId="preview-map" className="xh-real" />
          </div>
          <figcaption>map</figcaption>
        </figure>
        <figure className="xh-tile">
          <div className="xh-ground" style={{ background: THEMES['white room'].walls }}>
            <Hair c={c} testId="preview-room" className="xh-real" />
          </div>
          <figcaption>white room</figcaption>
        </figure>
        <figure className="xh-tile">
          <div className="xh-ground" style={{ background: `radial-gradient(circle at 50% 50%, ${target} 0 18px, transparent 19px)` }}>
            <Hair c={c} testId="preview-target" className="xh-real" />
          </div>
          <figcaption>target</figcaption>
        </figure>
      </div>
    </div>
  );
}
