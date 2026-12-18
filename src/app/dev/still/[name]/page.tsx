'use client';

import { notFound } from 'next/navigation';
import { use, useEffect, useRef } from 'react';
import { createArena } from '../../../../render/arena';
import { resolveDisplay } from '../../../../render/display';
import { STILL_HEIGHT, STILL_QUALITY, STILL_WIDTH, cardDisplay, extraDisplay, extraStill, isStillLook, isStillName, lookDisplay, stillScene, type StillName } from '../scene';

// One still drawn by the arena: a fixed 640 × 360 canvas, no crosshair. With no `look`, a home card's,
// in the card display (cardDisplay), for scripts/stills.mts. `?look=default|outlined|flat` draws the
// game's own display in that look: the settings map tile's (MAP_STILL, also written by stills.mts) and
// scripts/look.mts's, which also passes `&detail=full`. Not in production: there it is the app's not-found page.

declare global {
  interface Window {
    /** /dev/still only: the still drawn again and encoded as a WebP data URL. */
    __aimverStill?: () => string;
    /** /dev/still only: the still drawn again and encoded as a PNG data URL (lossless, for the look check). */
    __aimverStillPng?: () => string;
  }
}

const DEV = process.env.NODE_ENV !== 'production';

export default function StillPage({ params }: { params: Promise<{ name: string }> }) {
  if (!DEV) notFound();
  const { name } = use(params);
  if (!isStillName(name)) notFound();
  return <Still name={name} />;
}

/** The canvas is made per mount, as DisplayPreview's, so its WebGL context is released on unmount. */
function Still({ name }: { name: StillName }) {
  const box = useRef<HTMLElement>(null);

  useEffect(() => {
    const el = box.current;
    if (!el) return;
    const canvas = document.createElement('canvas');
    canvas.style.display = 'block';
    canvas.style.width = `${STILL_WIDTH}px`;
    canvas.style.height = `${STILL_HEIGHT}px`;
    el.append(canvas);
    const { targets, aim, fov, health } = stillScene(name);
    const query = new URLSearchParams(location.search);
    const look = query.get('look');
    const extra = extraStill(query.get('extra'));
    // An extra still's hit rings age by this clock, not the real one: set to the ring's age after they start.
    let clockMs = 0;
    const arena = createArena(canvas, { fullDetail: query.get('detail') === 'full', ...(extra ? { clock: () => clockMs } : {}) });
    arena.setDisplay(resolveDisplay(extra && extra.scene === name ? extraDisplay(extra) : look === null ? cardDisplay() : lookDisplay(isStillLook(look) ? look : 'default')));
    arena.setVerticalFov(fov);
    // A switchtrack still's targets shaded by their health, as play draws them (read at setTargets).
    if (health) arena.setHealth((i) => health[i] ?? 1);
    arena.setTargets(targets);
    arena.resize();
    if (extra && extra.scene === name && extra.ringAge !== undefined) {
      for (const t of targets.slice(0, 3)) arena.pop(t.x, t.y, t.z, t.r);
      clockMs = extra.ringAge;
    }
    arena.render(aim);
    // The drawing buffer is not preserved past the frame it was drawn in, so draw again, then encode.
    window.__aimverStill = () => {
      arena.render(aim);
      return canvas.toDataURL('image/webp', STILL_QUALITY);
    };
    window.__aimverStillPng = () => {
      arena.render(aim);
      return canvas.toDataURL('image/png');
    };
    return () => {
      delete window.__aimverStill;
      delete window.__aimverStillPng;
      arena.dispose();
      canvas.getContext('webgl2')?.getExtension('WEBGL_lose_context')?.loseContext();
      canvas.remove();
    };
  }, [name]);

  return <main ref={box} style={{ padding: 20 }} />;
}
