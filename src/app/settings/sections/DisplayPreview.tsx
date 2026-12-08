'use client';

import { useEffect, useRef, type RefObject } from 'react';
import { createArena, type Arena } from '../../../render/arena';
import { mountCrosshair } from '../../../render/crosshair';
import { resolveDisplay } from '../../../render/display';
import { EYE, type Target } from '../../../sim';
import type { CrosshairSettings, DisplaySettings, RenderScale } from '../../../store';
import { usePerformance } from '../../usePerformance';

/**
 * Three targets straight ahead at gridshot's size and spacing, nearer than in a drill (6 units, not 12)
 * so the shading and outline read at this size.
 */
const DISTANCE = 6;
const SPACING = 1.3;
const RADIUS = 0.5;
const TARGETS: readonly Target[] = [-1, 0, 1].map((i) => ({ id: i + 2, x: EYE.x + i * SPACING, y: EYE.y, z: EYE.z - DISTANCE, r: RADIUS }));
const AIM = { yaw: 0, pitch: 0 };
/** Vertical fov: narrow enough for the targets, wide enough for the wall frame, grid and far pillars. */
const FOV = 44;

/**
 * A small arena drawing the display settings and this device's render scale and anti-aliasing, with the
 * player's crosshair over it. Drawn when the settings or its size change, or its WebGL context comes back,
 * never in a loop. An image to assistive tech, named Preview and described by `describedBy` (its hint).
 */
export function DisplayPreview({ display, crosshair, describedBy }: { display: DisplaySettings; crosshair: CrosshairSettings; describedBy?: string }) {
  const box = useRef<HTMLDivElement>(null);
  const hair = useRef<HTMLDivElement>(null);
  const { antialias, renderScale } = usePerformance();

  useEffect(() => {
    if (hair.current) mountCrosshair(hair.current, crosshair);
  }, [crosshair]);

  return (
    <div ref={box} className="dpreview" role="img" aria-label="Preview" aria-describedby={describedBy} data-testid="display-preview">
      {/* Keyed on anti-aliasing, which a context cannot change: a change remakes the canvas and its arena. */}
      <PreviewArena key={antialias ? 'msaa' : 'no-msaa'} box={box} antialias={antialias} renderScale={renderScale} display={display} />
      <div ref={hair} className="dpreview-hair" />
    </div>
  );
}

/**
 * The preview's canvas and arena, put first in `box`. The canvas is made per mount, never by React, so
 * that its WebGL context can be released on unmount (a canvas keeps its first context, lost or not):
 * the old context is lost before a new mount makes the next, and the page never holds more than one.
 */
function PreviewArena({ box, antialias, renderScale, display }: { box: RefObject<HTMLDivElement | null>; antialias: boolean; renderScale: RenderScale; display: DisplaySettings }) {
  const arena = useRef<Arena | null>(null);

  useEffect(() => {
    const el = box.current;
    if (!el) return;
    const canvas = document.createElement('canvas');
    el.prepend(canvas);
    let a: Arena;
    try {
      a = createArena(canvas, {}, { antialias });
    } catch {
      canvas.remove(); // no WebGL: the box stays empty
      return;
    }
    a.setVerticalFov(FOV);
    a.setTargets(TARGETS);
    a.resize();
    arena.current = a;
    const ro = new ResizeObserver(() => {
      a.resize();
      a.render(AIM);
    });
    ro.observe(canvas);
    // After a GPU reset three rebuilds its state; nothing draws in a loop here, so draw again.
    const restored = () => a.render(AIM);
    canvas.addEventListener('webglcontextrestored', restored);
    return () => {
      ro.disconnect();
      canvas.removeEventListener('webglcontextrestored', restored);
      arena.current = null;
      a.dispose();
      canvas.getContext('webgl2')?.getExtension('WEBGL_lose_context')?.loseContext();
      canvas.remove();
    };
  }, [box, antialias]);

  useEffect(() => {
    const a = arena.current;
    if (!a) return;
    a.setDisplay(resolveDisplay(display));
    a.render(AIM);
  }, [display]);

  useEffect(() => {
    const a = arena.current;
    if (!a) return;
    a.setRenderScale(renderScale);
    if (a.needsRender()) a.render(AIM); // drawn once the scale changed the buffer
  }, [renderScale]);

  return null;
}
