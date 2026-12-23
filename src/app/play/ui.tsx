'use client';

import Link from 'next/link';
import type { ReactNode, RefObject } from 'react';
import { DebugOverlay } from '../components/DebugOverlay';
import { HUD_HALO } from '../components/Hud';
import type { StartMode } from '../../store';
import type { DebugReadout } from './debug';
import type { LockNote, View } from './engine';
import { DASH } from '../components/dash';
import { Button } from '../components/Button';
import { FLASHLIGHT_EDGE } from './funbox';

// Markup and styling shared by the single-drill and the playlist play pages.

/** What the start overlay says, by start method: a click on a circle starts the run under first shot. */
export const START_PROMPT: Readonly<Record<StartMode, string>> = { 'first shot': 'click a circle to start', countdown: 'click to start' };

const LOCK_NOTE: Readonly<Record<LockNote, string>> = { waiting: 'starting…', refused: 'mouse not captured · click again' };

export const fill: React.CSSProperties = { position: 'fixed', inset: 0 };

const panel: React.CSSProperties = {
  display: 'grid',
  placeItems: 'center',
  background: 'var(--overlay-bg)',
};
// The overlay's text follows the sky: dark ink over the light wash of a light sky (globals.css).
const title: React.CSSProperties = { margin: '0 0 6px', fontSize: 30, color: 'var(--overlay-hi)', fontWeight: 500 };
const overlayDim = 'var(--overlay-dim)';
const homeLink: React.CSSProperties = { display: 'inline-block', marginTop: 14, color: overlayDim, textDecoration: 'none', fontSize: 12 };

/** `--flash-c` with the mask out of sight: its lit circle is far wider than the view. */
export const FLASH_HIDDEN = 100;

/**
 * The arena canvas, the crosshair layer, the HUD, and the overlay or result view (`children`) above them.
 * `cue` is the start cue over the arena (see StartCue). `rKey` names what R does in the keys line,
 * `escKey` what Esc does (default: exit while playing, else home); null leaves the key out.
 */
export function Stage({
  stage,
  canvas,
  crosshair,
  view,
  rawMissing,
  lockNote = null,
  debug,
  readDebug,
  hud,
  cue,
  children,
  rKey = 'restart',
  escKey,
  sKey = null,
  flashlight = null,
  flashlightRef,
  flashlightHidden = false,
}: {
  stage: RefObject<HTMLDivElement | null>;
  canvas: RefObject<HTMLCanvasElement | null>;
  crosshair: RefObject<HTMLDivElement | null>;
  view: View;
  rawMissing: boolean;
  /** Why the last start click has not started a run (usePlayEngine). */
  lockNote?: LockNote | null;
  debug: boolean;
  readDebug: (out: DebugReadout) => boolean;
  hud: ReactNode;
  cue?: ReactNode;
  children: ReactNode;
  rKey?: string | null;
  escKey?: string | null;
  /** What S does (the play result's share menu); null leaves the key out. */
  sKey?: string | null;
  /**
   * A flashlight run's lit radius over half the view's height (flashlightScale): a number mounts the
   * mask over the arena, null (every other run) leaves it out. `flashlightRef` holds the mask, whose
   * `--flash-c` (the combo flashlight) the page writes as the streak changes.
   */
  flashlight?: number | null;
  flashlightRef?: RefObject<HTMLDivElement | null>;
  /**
   * The mask starts invisible (`--flash-c` far past the view), for an arcade run's blackout, which the
   * page writes to 1 while it lasts. Only the first render sets it: later writes by the page stand.
   */
  flashlightHidden?: boolean;
}) {
  // The key line sits over the arena while playing and over the start overlay's wash, and follows the
  // sky in both (like the HUD); over the result panel it keeps the menu colours.
  const overArena = view === 'playing';
  const keyColour = overArena ? 'var(--hud-key)' : view === 'overlay' ? 'var(--overlay-fg)' : 'var(--fg)';
  const wordColour = overArena ? 'var(--hud-word)' : view === 'overlay' ? overlayDim : 'var(--dim)';
  const keyStyle: React.CSSProperties = { color: keyColour, fontWeight: 500 };
  return (
    <div ref={stage} style={{ ...fill, overflow: 'hidden', userSelect: 'none', background: 'var(--stage-ground)' }}>
      <canvas ref={canvas} style={{ ...fill, width: '100vw', height: '100vh', display: 'block' }} />
      {flashlight !== null && <div ref={flashlightRef} className="flashlight" data-testid="flashlight" aria-hidden style={{ '--flash-k': flashlight, '--flash-edge': FLASHLIGHT_EDGE, ...(flashlightHidden && { '--flash-c': FLASH_HIDDEN }) } as React.CSSProperties} />}
      <div ref={crosshair} style={{ ...fill, position: 'fixed', pointerEvents: 'none' }} />
      {hud}
      {cue}
      {rawMissing && (
        <div
          data-testid="raw-notice"
          className="raw-notice"
          style={{ color: 'var(--hud-warn)', textShadow: HUD_HALO }}
        >
          raw input unavailable
        </div>
      )}
      {/* The fps counter (spec C): FrameStats writes `fps 144` here, during a run and when the setting is on. */}
      <div data-testid="fps" className="fps-counter" style={{ textShadow: HUD_HALO }} />
      {debug && <DebugOverlay read={readDebug} />}
      {children}
      <div role="status">
        {lockNote !== null && (
          <div className="lock-note" data-testid="lock-note">
            {LOCK_NOTE[lockNote]}
          </div>
        )}
      </div>
      <div
        className="keys"
        style={{
          position: 'fixed',
          bottom: 14,
          left: 20,
          color: wordColour,
          textShadow: overArena ? HUD_HALO : undefined,
          fontSize: 12,
          pointerEvents: 'none',
        }}
      >
        {rKey !== null && (
          <>
            <b style={keyStyle}>R</b> {rKey} &nbsp;{' '}
          </>
        )}
        {sKey !== null && (
          <>
            <b style={keyStyle}>S</b> {sKey} &nbsp;{' '}
          </>
        )}
        <b style={keyStyle}>F</b> fullscreen
        {escKey !== null && (
          <>
            {' '}
            &nbsp; <b style={keyStyle}>esc</b> {escKey ?? (view === 'playing' ? 'exit' : 'home')}
          </>
        )}
      </div>
    </div>
  );
}

/** The start overlay: the prompt appears only once `ready`, so a click always starts. */
export function StartOverlay(props: {
  heading: string;
  ready: boolean;
  onStart: () => void;
  best: string | null;
  start?: StartMode;
  /** The heading is a player's text (a preset name): marked data-player. */
  player?: boolean;
  /** A line under the heading (a funbox run's length and twist); none by default. */
  note?: string;
  /** A short line above the heading that something changed (`a new daily is up`); none by default. */
  flag?: string;
  /**
   * In place of the prompt, when there is nothing to start (`no daily yet`, `failed`), with a retry
   * button when `retry` is given. The overlay then never starts on a click.
   */
  status?: { text: string; retry?: () => void };
  /** Opens the settings over the overlay (PauseSettings); no `settings` link without it. */
  onSettings?: () => void;
  /** The settings card shows at the right: the prompt centres in the space left of it. */
  besideSettings?: boolean;
  /** In place of the start mode's prompt (a paused playlist's `click to resume`). */
  prompt?: string;
  /** A `quit` action beside home (a paused playlist); none without it. */
  onQuit?: () => void;
}) {
  const { status } = props;
  const ready = props.ready && status === undefined;
  const prompt = props.prompt ?? (props.start === undefined ? 'click to start' : START_PROMPT[props.start]);
  const [first, ...rest] = prompt.split(' ');
  return (
    <div
      data-testid="overlay"
      onClick={ready ? props.onStart : undefined}
      style={{ ...fill, ...panel, cursor: ready ? 'pointer' : 'default', ...(props.besideSettings && { paddingRight: 'calc(var(--pause-w) + 24px)', boxSizing: 'border-box' }) }}
    >
      <div style={{ textAlign: 'center' }}>
        {props.flag !== undefined && (
          <p data-testid="overlay-flag" role="status" style={{ margin: '0 0 10px', color: 'var(--overlay-key)', fontSize: 13, fontWeight: 500 }}>
            {props.flag}
          </p>
        )}
        <h1 style={title} data-player={props.player ? '' : undefined}>
          {props.heading}
        </h1>
        {props.note !== undefined && (
          <p data-testid="overlay-note" style={{ margin: '0 0 14px', color: 'var(--overlay-fg)', fontSize: 14 }}>
            {props.note}
          </p>
        )}
        {status === undefined ? (
          <p style={{ margin: 0, color: overlayDim }}>
            {ready ? (
              <>
                <b style={{ color: 'var(--overlay-key)', fontWeight: 500 }}>{first}</b> {rest.join(' ')}
              </>
            ) : (
              DASH
            )}
          </p>
        ) : (
          <>
            <p data-testid="overlay-status" style={{ margin: 0, color: 'var(--overlay-fg)' }}>
              {status.text}
            </p>
            {status.retry && (
              <div style={{ marginTop: 14 }}>
                <Button onClick={status.retry}>retry</Button>
              </div>
            )}
          </>
        )}
        <span style={{ display: 'flex', gap: 18, justifyContent: 'center', marginTop: 14 }}>
          {props.onSettings && (
            <button
              type="button"
              data-testid="overlay-settings"
              onClick={(ev) => {
                ev.stopPropagation();
                props.onSettings?.();
              }}
              style={{ ...homeLink, marginTop: 0, background: 'none', border: 0, padding: 0, fontFamily: 'inherit', lineHeight: 'inherit', cursor: 'pointer' }}
            >
              settings
            </button>
          )}
          {props.onQuit && (
            <button
              type="button"
              data-testid="overlay-quit"
              onClick={(ev) => {
                ev.stopPropagation();
                props.onQuit?.();
              }}
              style={{ ...homeLink, marginTop: 0, background: 'none', border: 0, padding: 0, fontFamily: 'inherit', lineHeight: 'inherit', cursor: 'pointer' }}
            >
              quit
            </button>
          )}
          <Link href="/" onClick={(ev) => ev.stopPropagation()} style={{ ...homeLink, marginTop: 0 }}>
            home
          </Link>
        </span>
        {props.best !== null && (
          <p style={{ margin: '18px 0 0', color: overlayDim, fontSize: 12 }}>
            best <span data-testid="overlay-best" style={{ color: 'var(--overlay-hi)' }}>{props.best}</span>
          </p>
        )}
      </div>
    </div>
  );
}
