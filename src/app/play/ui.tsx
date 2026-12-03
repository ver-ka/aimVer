'use client';

import Link from 'next/link';
import type { ReactNode, RefObject } from 'react';
import type { SessionStats } from '../../game/session';
import { DebugOverlay } from '../components/DebugOverlay';
import { HUD_HALO } from '../components/Hud';
import type { View } from './engine';

// Markup and styling shared by the single-drill and the playlist play pages.

export const fill: React.CSSProperties = { position: 'fixed', inset: 0 };

const panel: React.CSSProperties = {
  display: 'grid',
  placeItems: 'center',
  background: 'var(--overlay-bg, rgba(33, 37, 43, 0.72))',
};
const title: React.CSSProperties = { margin: '0 0 6px', fontSize: 30, color: 'var(--hi)', fontWeight: 500 };
const homeLink: React.CSSProperties = { display: 'inline-block', marginTop: 14, color: 'var(--dim)', textDecoration: 'none', fontSize: 12 };

/**
 * The arena canvas, the crosshair layer, the HUD, and the overlay or result view (`children`) above them.
 * `rKey` names what R does in the keys line.
 */
export function Stage({
  stage,
  canvas,
  crosshair,
  view,
  rawMissing,
  debug,
  stats,
  hud,
  children,
  rKey = 'restart',
}: {
  stage: RefObject<HTMLDivElement | null>;
  canvas: RefObject<HTMLCanvasElement | null>;
  crosshair: RefObject<HTMLDivElement | null>;
  view: View;
  rawMissing: boolean;
  debug: boolean;
  stats: () => SessionStats | null;
  hud: ReactNode;
  children: ReactNode;
  rKey?: string;
}) {
  // The key line sits over the arena while playing (and then follows the sky, like the HUD), else over a panel.
  const overArena = view === 'playing';
  const keyStyle: React.CSSProperties = { color: overArena ? 'var(--hud-key, var(--fg))' : 'var(--fg)', fontWeight: 500 };
  return (
    <div ref={stage} style={{ ...fill, overflow: 'hidden', userSelect: 'none', background: 'var(--bg2)' }}>
      <canvas ref={canvas} style={{ ...fill, width: '100vw', height: '100vh', display: 'block' }} />
      <div ref={crosshair} style={{ ...fill, position: 'fixed', pointerEvents: 'none' }} />
      {hud}
      {rawMissing && (
        <div
          data-testid="raw-notice"
          style={{ position: 'fixed', bottom: 14, right: 20, fontSize: 12, color: 'var(--yellow)', pointerEvents: 'none' }}
        >
          raw input unavailable
        </div>
      )}
      {debug && <DebugOverlay stats={stats} />}
      {children}
      <div
        className="keys"
        style={{
          position: 'fixed',
          bottom: 14,
          left: 20,
          color: overArena ? 'var(--hud-label, var(--dim))' : 'var(--dim)',
          textShadow: overArena ? HUD_HALO : undefined,
          fontSize: 12,
          pointerEvents: 'none',
        }}
      >
        <b style={keyStyle}>R</b> {rKey} &nbsp; <b style={keyStyle}>F</b> fullscreen &nbsp; <b style={keyStyle}>esc</b>{' '}
        {view === 'playing' ? 'exit' : 'home'}
      </div>
    </div>
  );
}

/** The start overlay: the prompt appears only once `ready`, so a click always starts. */
export function StartOverlay(props: { heading: string; ready: boolean; onStart: () => void; best: string | null }) {
  const { ready } = props;
  return (
    <div data-testid="overlay" onClick={ready ? props.onStart : undefined} style={{ ...fill, ...panel, cursor: ready ? 'pointer' : 'default' }}>
      <div style={{ textAlign: 'center' }}>
        <h1 style={title}>{props.heading}</h1>
        <p style={{ margin: 0, color: 'var(--dim)' }}>
          {ready ? (
            <>
              <b style={{ color: 'var(--blue)', fontWeight: 500 }}>click</b> to start
            </>
          ) : (
            '-'
          )}
        </p>
        <Link href="/" onClick={(ev) => ev.stopPropagation()} style={homeLink}>
          home
        </Link>
        {props.best !== null && (
          <p style={{ margin: '18px 0 0', color: 'var(--dim)', fontSize: 12 }}>
            best <span data-testid="overlay-best" style={{ color: 'var(--hi)' }}>{props.best}</span>
          </p>
        )}
      </div>
    </div>
  );
}
