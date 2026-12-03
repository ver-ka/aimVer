'use client';

import Link from 'next/link';
import type { ReactNode, RefObject } from 'react';
import type { SessionStats } from '../../game/session';
import { DebugOverlay } from '../components/DebugOverlay';
import type { View } from './engine';

// Markup and styling shared by the single-drill and the playlist play pages.

export const fill: React.CSSProperties = { position: 'fixed', inset: 0 };

const panel: React.CSSProperties = {
  display: 'grid',
  placeItems: 'center',
  background: 'rgba(33, 37, 43, 0.72)',
};
const title: React.CSSProperties = { margin: '0 0 6px', fontSize: 30, color: 'var(--hi)', fontWeight: 500 };
const homeLink: React.CSSProperties = { display: 'inline-block', marginTop: 14, color: 'var(--dim)', textDecoration: 'none', fontSize: 12 };
const keyStyle: React.CSSProperties = { color: 'var(--fg)', fontWeight: 500 };
const button: React.CSSProperties = {
  font: 'inherit',
  color: 'var(--hi)',
  background: 'var(--bg3)',
  border: '1px solid var(--line)',
  padding: '6px 18px',
  cursor: 'pointer',
};

/** The arena canvas, the crosshair layer, the HUD, and the overlay or result view (`children`) above them. */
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
}) {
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
      <div className="keys" style={{ position: 'fixed', bottom: 14, left: 20, color: 'var(--dim)', fontSize: 12, pointerEvents: 'none' }}>
        <b style={keyStyle}>R</b> restart &nbsp; <b style={keyStyle}>F</b> fullscreen &nbsp; <b style={keyStyle}>esc</b>{' '}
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

/** The result view's frame: heading, the page's own content, restart and home. */
export function ResultPanel(props: { heading: string; onRestart: () => void; children: ReactNode }) {
  return (
    <div data-testid="result" style={{ ...fill, ...panel }}>
      <div style={{ display: 'grid', gap: 18, justifyItems: 'center' }}>
        <h1 style={title}>{props.heading}</h1>
        {props.children}
        <button type="button" onClick={props.onRestart} style={button}>
          restart
        </button>
        <Link href="/" style={homeLink}>
          home
        </Link>
      </div>
    </div>
  );
}

export function Stat(props: { label: string; value: string; testId: string; accent?: boolean }) {
  return (
    <div style={{ textAlign: 'center', fontSize: 11, textTransform: 'uppercase', letterSpacing: 1.2, color: props.accent ? 'var(--green)' : 'var(--dim)' }}>
      {props.label}
      <b data-testid={props.testId} style={{ display: 'block', fontSize: 26, letterSpacing: 0, fontWeight: 500, textTransform: 'none', color: 'var(--hi)' }}>
        {props.value}
      </b>
    </div>
  );
}
