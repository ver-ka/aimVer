'use client';

import { notFound } from 'next/navigation';
import { use, useEffect, useRef } from 'react';
import { createArena } from '../../../../render/arena';
import { resolveDisplay } from '../../../../render/display';
import { STILL_HEIGHT, STILL_QUALITY, STILL_WIDTH, isStillLook, isStillName, lookDisplay, stillScene, type StillName } from '../scene';

// One home-card still drawn by the arena, for scripts/stills.mts: a fixed 640 × 360 canvas, the
// default display, no crosshair. `?look=outlined|flat` and `&detail=full` are for scripts/look.mts. Not in production: there it is the app's not-found page.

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
    const { targets, aim, fov } = stillScene(name);
    const query = new URLSearchParams(location.search);
    const look = query.get('look') ?? 'default';
    const arena = createArena(canvas, { fullDetail: query.get('detail') === 'full' });
    arena.setDisplay(resolveDisplay(lookDisplay(isStillLook(look) ? look : 'default')));
    arena.setVerticalFov(fov);
    arena.setTargets(targets);
    arena.resize();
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
