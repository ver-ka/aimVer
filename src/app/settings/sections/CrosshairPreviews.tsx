'use client';

import { useEffect, useRef } from 'react';
import { mountCrosshair } from '../../../render/crosshair';
import type { CrosshairSettings } from '../../../store';
import { STILLS } from '../../home/stills';
import { CROSSHAIR_GROUNDS } from '../logic';

/** One mount point: the crosshair, redrawn on every change (mountCrosshair draws only when the settings differ). */
function Hair({ c, testId, className }: { c: CrosshairSettings; testId: string; className: string }) {
  const el = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (el.current) mountCrosshair(el.current, c);
  }, [c]);
  return <div ref={el} className={className} data-testid={testId} />;
}

/**
 * The crosshair tab's left column: the crosshair at 8x (the same vector drawing, scaled by CSS, so it is
 * crisp) on a faint grid, then three real-size tiles: the map (the gridshot still), the white room and a
 * target, each drawn by mountCrosshair at the size it has in a drill.
 */
export function CrosshairPreviews({ c }: { c: CrosshairSettings }) {
  return (
    <div className="xh-previews">
      <div className="xh-big" data-testid="preview-big" role="img" aria-label="crosshair at 8 times size">
        <Hair c={c} testId="preview" className="xh-big-el" />
      </div>
      <span className="xh-cap">8× · real size below</span>
      <div className="xh-tiles">
        <figure className="xh-tile">
          <div className="xh-ground" style={{ backgroundImage: `url(${STILLS.gridshot.src})` }}>
            <Hair c={c} testId="preview-map" className="xh-real" />
          </div>
          <figcaption>map</figcaption>
        </figure>
        <figure className="xh-tile">
          <div className="xh-ground" style={{ background: CROSSHAIR_GROUNDS.room }}>
            <Hair c={c} testId="preview-room" className="xh-real" />
          </div>
          <figcaption>white room</figcaption>
        </figure>
        <figure className="xh-tile">
          <div className="xh-ground" style={{ background: `radial-gradient(circle at 50% 50%, ${CROSSHAIR_GROUNDS.target} 0 18px, transparent 19px)` }}>
            <Hair c={c} testId="preview-target" className="xh-real" />
          </div>
          <figcaption>target</figcaption>
        </figure>
      </div>
    </div>
  );
}
