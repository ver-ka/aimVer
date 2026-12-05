'use client';

import { useEffect, useRef } from 'react';
import type { SessionStats } from '../../game/session';
import { DASH } from './dash';

const POLL_MS = 250;

/** Frame time, frame rate and input rate, polled a few times a second and written to the DOM. */
export function DebugOverlay({ stats }: { stats: () => SessionStats | null }) {
  const frame = useRef<HTMLSpanElement>(null);
  const fps = useRef<HTMLSpanElement>(null);
  const hz = useRef<HTMLSpanElement>(null);

  useEffect(() => {
    const tick = () => {
      const s = stats();
      if (frame.current) frame.current.textContent = s ? s.frameMs.toFixed(2) : DASH;
      if (fps.current) fps.current.textContent = s ? s.fps.toFixed(0) : DASH;
      if (hz.current) hz.current.textContent = s ? String(s.inputHz) : DASH;
    };
    tick();
    const id = setInterval(tick, POLL_MS);
    return () => clearInterval(id);
  }, [stats]);

  return (
    <div
      data-testid="debug"
      style={{
        position: 'fixed',
        top: 16,
        right: 20,
        display: 'grid',
        gridTemplateColumns: 'auto auto',
        gap: '2px 12px',
        fontSize: 12,
        color: 'var(--dim)',
        pointerEvents: 'none',
      }}
    >
      <span>frame ms</span>
      <span ref={frame} style={{ color: 'var(--hi)', textAlign: 'right' }} />
      <span>fps</span>
      <span ref={fps} style={{ color: 'var(--hi)', textAlign: 'right' }} />
      <span>input hz</span>
      <span ref={hz} style={{ color: 'var(--hi)', textAlign: 'right' }} />
    </div>
  );
}
