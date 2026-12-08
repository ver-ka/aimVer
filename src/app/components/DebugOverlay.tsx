'use client';

import { useEffect, useRef } from 'react';
import { debugReadout, type DebugReadout } from '../play/debug';
import { DASH } from './dash';
import { HUD_HALO } from './Hud';

const POLL_MS = 250;

/** The rows, in order: a label, and how its value is written (a number with this many decimals, or `on` and `off` for a switch). */
const ROWS: readonly { label: string; value: (r: DebugReadout) => number | boolean | null; decimals: number }[] = [
  { label: 'fps', value: (r) => r.fps, decimals: 0 },
  { label: '1% low', value: (r) => r.low1Fps, decimals: 0 },
  { label: 'worst ms', value: (r) => r.worstMs, decimals: 1 },
  { label: 'dropped', value: (r) => r.dropped, decimals: 0 },
  { label: 'refresh hz', value: (r) => r.refreshHz, decimals: 0 },
  { label: 'script ms', value: (r) => r.scriptMs, decimals: 2 },
  { label: 'gpu ms', value: (r) => r.gpuMs, decimals: 2 },
  { label: 'input hz', value: (r) => r.inputHz, decimals: 0 },
  { label: 'draws', value: (r) => r.calls, decimals: 0 },
  { label: 'tris', value: (r) => r.triangles, decimals: 0 },
  { label: 'desync', value: (r) => r.desync, decimals: 0 },
];

/**
 * Frame stats, draw info and the input rate, polled a few times a second and written to the DOM.
 * Before the page's first run every value is a dash; after a run it keeps that run's numbers.
 */
export function DebugOverlay({ read }: { read: (out: DebugReadout) => boolean }) {
  const cells = useRef<(HTMLSpanElement | null)[]>([]);
  const out = useRef<DebugReadout | null>(null);

  useEffect(() => {
    const readout = (out.current ??= debugReadout());
    const tick = () => {
      const known = read(readout);
      for (let i = 0; i < ROWS.length; i++) {
        const cell = cells.current[i];
        if (!cell) continue;
        const v = known ? ROWS[i].value(readout) : null;
        cell.textContent = v === null ? DASH : typeof v === 'boolean' ? (v ? 'on' : 'off') : v.toFixed(ROWS[i].decimals);
      }
    };
    tick();
    const id = setInterval(tick, POLL_MS);
    return () => clearInterval(id);
  }, [read]);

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
        color: 'var(--hud-label)',
        textShadow: HUD_HALO,
        pointerEvents: 'none',
      }}
    >
      {ROWS.map((row, i) => [
        <span key={`${row.label}-label`}>{row.label}</span>,
        <span
          key={`${row.label}-value`}
          ref={(el) => {
            cells.current[i] = el;
          }}
          style={{ color: 'var(--hud-value)', textAlign: 'right' }}
        />,
      ])}
    </div>
  );
}
