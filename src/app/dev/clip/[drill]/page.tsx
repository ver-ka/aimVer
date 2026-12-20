'use client';

import { notFound } from 'next/navigation';
import { use, useEffect, useRef } from 'react';
import { isDrill } from '../../../../game/setup';
import { createArena } from '../../../../render/arena';
import { resolveDisplay } from '../../../../render/display';
import { isSwitchDrill, type DrillId } from '../../../../sim';
import { cardDisplay } from '../../still/scene';
import { CLIP_HEIGHT, CLIP_WIDTH, clipFov, clipInput, clipPlayer } from '../scene';

// One drill's hover clip played by the arena, frame by frame, for scripts/clips.mts: the still's
// 640 × 360 canvas, fov and card display (cardDisplay: flat marker targets, which the home tints), no
// crosshair and no HUD, and a clock that is the clip's run time, never the real one. Not in production:
// there it is the app's not-found page.

declare global {
  interface Window {
    /** /dev/clip only: the clip's frame count, and the next frame drawn and encoded as a PNG data URL. */
    __aimverClip?: { frames: number; step(): string };
  }
}

const DEV = process.env.NODE_ENV !== 'production';

export default function ClipPage({ params }: { params: Promise<{ drill: string }> }) {
  if (!DEV) notFound();
  const { drill } = use(params);
  if (!isDrill(drill)) notFound();
  return <Clip drill={drill} />;
}

/** The canvas is made per mount, as the still page's, so its WebGL context is released on unmount. */
function Clip({ drill }: { drill: DrillId }) {
  const box = useRef<HTMLElement>(null);

  useEffect(() => {
    const el = box.current;
    if (!el) return;
    const canvas = document.createElement('canvas');
    canvas.style.display = 'block';
    canvas.style.width = `${CLIP_WIDTH}px`;
    canvas.style.height = `${CLIP_HEIGHT}px`;
    el.append(canvas);
    // Hit rings start and age by the clip's run time.
    let clockMs = 0;
    const arena = createArena(canvas, { clock: () => clockMs, fullDetail: true });
    arena.setDisplay(resolveDisplay(cardDisplay()));
    arena.setVerticalFov(clipFov(drill));
    arena.resize();
    const player = clipPlayer(clipInput(drill));
    // The switching drills' targets shaded by their health, as play draws them: read at each setTargets.
    let health: readonly number[] | null = null;
    if (isSwitchDrill(drill)) arena.setHealth((i) => health?.[i] ?? 1);
    window.__aimverClip = {
      frames: player.frames,
      // Drawn and encoded in one go: the drawing buffer is not kept past the frame it was drawn in.
      step() {
        const f = player.step();
        // As the play page does: a hit pops its target where it was, at the click's time.
        for (const p of f.pops) {
          clockMs = p.t;
          arena.pop(p.x, p.y, p.z, p.r);
        }
        clockMs = f.t;
        health = f.health;
        arena.setTargets(f.targets);
        arena.render(f.aim);
        return canvas.toDataURL('image/png');
      },
    };
    return () => {
      delete window.__aimverClip;
      arena.dispose();
      canvas.getContext('webgl2')?.getExtension('WEBGL_lose_context')?.loseContext();
      canvas.remove();
    };
  }, [drill]);

  return <main ref={box} style={{ padding: 20 }} />;
}
