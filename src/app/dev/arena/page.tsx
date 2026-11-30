'use client';

import { useEffect, useRef } from 'react';
import { createArena } from '../../../render/arena';

// Temporary dev page; deleted by a later task.
export default function ArenaDev() {
  const ref = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const canvas = ref.current;
    if (!canvas) return;
    const arena = createArena(canvas);
    arena.setTargets([
      { id: 1, x: -1.9, y: 2.25, z: -14, r: 0.45 },
      { id: 2, x: 0, y: 3.5, z: -14, r: 0.45 },
      { id: 3, x: 3.8, y: 1.0, z: -14, r: 0.45 },
    ]);
    const draw = () => arena.render({ yaw: 0, pitch: 0 });
    const ro = new ResizeObserver(() => {
      arena.resize();
      draw();
    });
    ro.observe(canvas);
    arena.resize();
    draw();
    return () => {
      ro.disconnect();
      arena.dispose();
    };
  }, []);

  return (
    <canvas
      ref={ref}
      style={{ position: 'fixed', inset: 0, width: '100vw', height: '100vh', display: 'block' }}
    />
  );
}
