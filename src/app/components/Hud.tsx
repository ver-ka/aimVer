import type { RefObject } from 'react';
import type { DrillId } from '../../sim';

const box: React.CSSProperties = {
  position: 'fixed',
  top: 16,
  left: 20,
  display: 'flex',
  gap: 26,
  pointerEvents: 'none',
};
const label: React.CSSProperties = {
  color: 'var(--dim)',
  fontSize: 11,
  textTransform: 'uppercase',
  letterSpacing: 1.2,
};
const value: React.CSSProperties = {
  display: 'block',
  color: 'var(--hi)',
  fontSize: 22,
  letterSpacing: 0,
  fontWeight: 500,
};

/** Static markup; the session writes the numbers straight into these elements. */
export function Hud({
  drill,
  durationMs,
  time,
  primary,
  secondary,
}: {
  drill: DrillId;
  durationMs: number;
  time: RefObject<HTMLElement | null>;
  primary: RefObject<HTMLElement | null>;
  secondary: RefObject<HTMLElement | null>;
}) {
  const tracking = drill === 'tracking';
  const first = tracking ? 'on target' : drill === 'flicks' ? 'hits' : 'score';
  return (
    <div style={box} data-testid="hud">
      <div style={label}>
        {first}
        <b ref={primary} style={value} data-testid="hud-primary">
          {tracking ? '0%' : '0'}
        </b>
      </div>
      <div style={{ ...label, display: tracking ? 'none' : undefined }}>
        acc
        <b ref={secondary} style={value} data-testid="hud-secondary">
          0%
        </b>
      </div>
      <div style={label}>
        time
        <b ref={time} style={value} data-testid="hud-time">
          {(durationMs / 1000).toFixed(1)}
        </b>
      </div>
    </div>
  );
}
