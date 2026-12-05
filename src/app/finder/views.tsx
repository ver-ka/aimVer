'use client';

import Link from 'next/link';
import { useEffect, useRef, useState, type RefObject } from 'react';
import type { FinderResultView, FinderStartView, RangeText, SensRowView } from '../../finder';
import { CHECK_HUD } from '../check/turn';
import { settingsHref } from '../settings/logic';
import { DASH } from '../components/dash';

// The finder's screens: start, result, the turn check (its HUD, its pause, no match), and the pause over
// the arena. Labels and numbers only.
// Styles: `.fd-*` in ui.css.

/** A range, open ends marked: `<22.1 – 41.3`. */
export function Range({ r, testId }: { r: RangeText; testId?: string }) {
  return (
    <span className="fd-range" data-testid={testId}>
      {r.low !== '' && (
        <span data-testid={testId && `${testId}-low`}>
          {r.lowOpen && <span className="fd-open">&lt;</span>}
          {r.low}
        </span>
      )}
      {r.low !== '' && r.high !== '' && <span className="fd-dash"> – </span>}
      {r.high !== '' && (
        <span data-testid={testId && `${testId}-high`}>
          {r.highOpen && <span className="fd-open">&gt;</span>}
          {r.high}
        </span>
      )}
    </span>
  );
}

/** `reset`, then `yes` / `no` before it clears anything. */
function Reset({ onReset }: { onReset: () => void }) {
  const [asking, setAsking] = useState(false);
  if (!asking) {
    return (
      <button type="button" className="fd-quiet" data-testid="finder-reset" onClick={() => setAsking(true)}>
        reset
      </button>
    );
  }
  return (
    <span className="fd-ask">
      <span className="fd-asklabel">reset</span>
      <button type="button" className="fd-quiet fd-yes" data-testid="finder-reset-yes" onClick={onReset}>
        yes
      </button>
      <button type="button" className="fd-quiet" data-testid="finder-reset-no" onClick={() => setAsking(false)}>
        no
      </button>
    </span>
  );
}

export function FinderStart(props: { view: FinderStartView | null; ready: boolean; onStart: () => void; onReset: () => void }) {
  const { view: v } = props;
  return (
    <main className="page fd" data-testid="finder-start">
      <div className="fd-hero">
        <span className="rv-label">cm/360</span>
        <b className="fd-big" data-testid="finder-cm360">
          {v ? v.cm360 : DASH}
        </b>
        <span className="fd-game">
          <span data-testid="finder-game">{v ? v.game : DASH}</span>
          {v?.inGame && (
            <span className="fd-sens" data-testid="finder-game-sens">
              {v.inGame}
            </span>
          )}
          {v?.raw && (
            <span className={v.raw === 'raw off' ? 'fd-raw fd-warn' : 'fd-raw'} data-testid="finder-raw">
              {v.raw}
            </span>
          )}
        </span>
      </div>
      <div className="fd-stats">
        <div className="fd-stat">
          <span className="rv-label">sessions</span>
          <b data-testid="finder-sessions">{v ? v.sessions : DASH}</b>
        </div>
        <div className="fd-stat">
          <span className="rv-label">estimate</span>
          <b data-testid="finder-estimate">
            {v?.estimate ? (
              <>
                {v.estimate.value ?? v.estimate.state}
                {v.estimate.value !== null ? <span className="rv-unit"> cm/360</span> : v.estimate.edge && <span className="fd-side"> {v.estimate.edge}</span>}
              </>
            ) : (
              DASH
            )}
          </b>
        </div>
        {v?.days && (
          <div className="fd-stat">
            <span className="rv-label">days</span>
            <b className="fd-dim" data-testid="finder-days">
              {v.days}
            </b>
          </div>
        )}
      </div>
      <div className="fd-ctl">
        <button type="button" className="rv-restart fd-go" data-testid="finder-go" disabled={!props.ready || !v} onClick={props.onStart}>
          start
        </button>
        {v !== null && v.sessions > 0 && <Reset onReset={props.onReset} />}
      </div>
    </main>
  );
}

function Rows({ rows }: { rows: readonly SensRowView[] }) {
  const line = (label: string, key: keyof SensRowView, unit?: string) => (
    <div className="fd-tr" data-testid={`finder-row-${key}`}>
      <span className="fd-th">
        {label}
        {unit && <span className="fd-thunit">{unit}</span>}
      </span>
      {rows.map((r, i) => (
        <span key={i} className={r.best ? 'fd-td fd-best' : 'fd-td'}>
          {String(r[key])}
        </span>
      ))}
    </div>
  );
  return (
    <div className="fd-table" data-testid="finder-rows" style={{ ['--cols' as string]: rows.length }}>
      <div className="fd-tr fd-marks">
        <span className="fd-th" />
        {rows.map((r, i) => (
          <span key={i} className={r.best ? 'fd-td fd-best' : 'fd-td'}>
            {r.flagged && <i className="fd-flag" data-testid="finder-flag" />}
            <i className={r.best ? 'fd-mark fd-markbest' : 'fd-mark'} style={{ height: `${4 + Math.round(20 * r.mark)}px` }} />
          </span>
        ))}
      </div>
      <div className="fd-tr fd-cm" data-testid="finder-row-cm">
        <span className="fd-th">cm/360</span>
        {rows.map((r, i) => (
          <span key={i} className={r.best ? 'fd-td fd-best' : 'fd-td'}>
            {r.cm}
          </span>
        ))}
      </div>
      {line('throughput', 'throughput', 'bits/s')}
      {line('corrections', 'corrections')}
      {line('overshoot', 'overshoot', '%')}
      {line('click', 'clickSpeed', '°/s')}
    </div>
  );
}

/** The result: the state, its numbers, the in-game value, the diagnostics row, and the actions. Null `view` while it is worked out (or when no fit was possible). */
export function FinderResult(props: {
  view: FinderResultView | null;
  computing: boolean;
  used: boolean;
  onUse: () => void;
  onNext: () => void;
  onReset: () => void;
}) {
  const { view: v } = props;
  if (!v) {
    return (
      <main className="page fd" data-testid="finder-result" data-state={props.computing ? 'computing' : 'none'}>
        <header className="rv-head">
          <h1 data-testid="finder-state">{DASH}</h1>
        </header>
        {!props.computing && (
          <div className="fd-ctl">
            <button type="button" className="rv-restart" data-testid="finder-again" onClick={props.onNext}>
              again
            </button>
            <Reset onReset={props.onReset} />
          </div>
        )}
      </main>
    );
  }
  const ig = v.inGame;
  return (
    <main className="page fd" data-testid="finder-result" data-state={v.state}>
      <header className="rv-head">
        <h1 data-testid="finder-state">{v.state}</h1>
        {v.edge && (
          <span className="fd-edge" data-testid="finder-edge">
            {v.edge}
          </span>
        )}
        {v.early && (
          <span className="fd-mark-early" data-testid="finder-early">
            early
          </span>
        )}
        {v.rawOff && (
          <span className="fd-mark-raw" data-testid="finder-rawoff">
            raw off
          </span>
        )}
        <span className="fd-tail">
          {v.days && (
            <span className="fd-dim" data-testid="finder-days">
              {v.days}
            </span>
          )}
          <span className="rv-len" data-testid="finder-pooled">
            pooled {v.sessions}
          </span>
        </span>
      </header>
      <div className="fd-main">
        <div className={v.value === null || v.pick ? 'fd-nums fd-wide' : 'fd-nums'}>
          <div>
            <span className="rv-label">cm/360</span>
            {v.value !== null ? (
              <b className="fd-big">
                {v.pick && (
                  <span className={`fd-pick fd-pick-${v.pick}`} data-testid="finder-pick">
                    {v.pick}
                  </span>
                )}
                <span data-testid="finder-value">{v.value}</span>
              </b>
            ) : v.bound ? (
              <b className="fd-big" data-testid="finder-bound">
                <Range r={v.bound} />
              </b>
            ) : (
              v.range && (
                <b className="fd-big fd-bigrange">
                  <Range r={v.range} testId="finder-range" /> <span className="fd-pct">80%</span>
                </b>
              )
            )}
            {v.value !== null && v.range && (
              <span className="fd-ci">
                <Range r={v.range} testId="finder-range" />
                <span className="fd-pct">80%</span>
              </span>
            )}
          </div>
          {ig && (
            <div className="fd-ingame" data-testid="finder-ingame">
              <span className="rv-label">
                {ig.game}
                {ig.unit && ` ${ig.unit}`}
              </span>
              {ig.value !== null && (
                <b className="fd-mid" data-testid="finder-ingame-value">
                  {ig.value}
                </b>
              )}
              {ig.bound && (
                <b className="fd-mid">
                  <Range r={ig.bound} />
                </b>
              )}
              {ig.range && (ig.value !== null ? (
                <span className="fd-ci">
                  <Range r={ig.range} testId="finder-ingame-range" />
                </span>
              ) : (
                <b className="fd-mid">
                  <Range r={ig.range} testId="finder-ingame-range" />
                </b>
              ))}
            </div>
          )}
        </div>
        {v.rows.length > 0 && <Rows rows={v.rows} />}
      </div>
      <div className="fd-ctl">
        {v.actions.use && (
          <button type="button" className={props.used ? 'rv-restart fd-used' : 'rv-restart'} data-testid="finder-use" disabled={props.used} onClick={props.onUse}>
            use
          </button>
        )}
        {v.actions.again && (
          <button type="button" className="rv-restart" data-testid="finder-again" onClick={props.onNext}>
            again
          </button>
        )}
        {v.actions.continue && (
          <button type="button" className="rv-restart" data-testid="finder-continue" onClick={props.onNext}>
            continue
          </button>
        )}
        <Reset onReset={props.onReset} />
      </div>
    </main>
  );
}

/** Over the arena while paused: where the session stands, click to resume once a new lock can be had (the block starts over), quit. */
export function FinderPaused(props: { place: string; ready: boolean; onResume: () => void; onQuit: () => void }) {
  return (
    <div data-testid="finder-paused" className="fd-pause" onClick={props.ready ? props.onResume : undefined} style={{ cursor: props.ready ? 'pointer' : 'default' }}>
      <div className="fd-pausebox">
        <h1>paused</h1>
        <p className="fd-place" data-testid="finder-paused-place">
          {props.place}
        </p>
        <p className="fd-resume" data-testid="finder-resume">
          {props.ready ? (
            <>
              <b>click</b> to resume
            </>
          ) : (
            DASH
          )}
        </p>
        <button
          type="button"
          className="fd-quit"
          data-testid="finder-quit"
          onClick={(ev) => {
            ev.stopPropagation();
            props.onQuit();
          }}
        >
          quit
        </button>
      </div>
    </div>
  );
}

const { box: hudBox, label: hudLabel, value: hudValue, big: hudBig } = CHECK_HUD;
const actionKey: React.CSSProperties = { color: 'var(--hud-key, var(--fg))', fontWeight: 500 };

/**
 * The finder's turn check over the arena, in /check's HUD style: `turned` (degrees, unwrapped, written
 * by the check into `turned`) against the goal of `360`, and the actions' keys. Stays mounted (hidden
 * outside the check) so its ref holds.
 */
export function TurnHud({ turned, hidden, actions }: { turned: RefObject<HTMLElement | null>; hidden: boolean; actions: boolean }) {
  return (
    <>
      <div style={{ ...hudBox, display: hidden ? 'none' : hudBox.display }} data-testid="finder-check">
        <div style={hudLabel}>
          turned
          <b ref={turned} style={hudBig} data-testid="finder-check-turned">
            0.0
          </b>
        </div>
        <div style={hudLabel}>
          goal
          <b style={hudValue} data-testid="finder-check-goal">
            360
          </b>
        </div>
      </div>
      {!hidden && actions && (
        <div className="fd-checkkeys" data-testid="finder-check-actions">
          <span>
            <b style={actionKey}>enter</b> match
          </span>
          <span>
            <b style={actionKey}>N</b> no match
          </span>
          <span>
            <b style={actionKey}>S</b> skip
          </span>
        </div>
      )}
    </>
  );
}

/**
 * Over the arena when the check loses its lock: click to turn again (a fresh zero) once a new lock can
 * be had, or decide here: `match` and `skip` take a new lock and go on to the warm-up.
 */
export function FinderCheckPaused(props: {
  ready: boolean;
  onResume: () => void;
  onMatch: () => void;
  onNoMatch: () => void;
  onSkip: () => void;
  onQuit: () => void;
}) {
  const stop = (fn: () => void) => (ev: React.MouseEvent) => {
    ev.stopPropagation();
    fn();
  };
  return (
    <div data-testid="finder-check-paused" className="fd-pause" onClick={props.ready ? props.onResume : undefined} style={{ cursor: props.ready ? 'pointer' : 'default' }}>
      <div className="fd-pausebox">
        <h1>check</h1>
        <p className="fd-resume" data-testid="finder-check-resume">
          {props.ready ? (
            <>
              <b>click</b> to resume
            </>
          ) : (
            DASH
          )}
        </p>
        <div className="fd-checkbtns">
          <button type="button" className="rv-restart" data-testid="finder-check-match" disabled={!props.ready} onClick={stop(props.onMatch)}>
            match
          </button>
          <button type="button" className="rv-restart" data-testid="finder-check-nomatch" onClick={stop(props.onNoMatch)}>
            no match
          </button>
          <button type="button" className="fd-quit" data-testid="finder-check-skip" disabled={!props.ready} onClick={stop(props.onSkip)}>
            skip
          </button>
        </div>
        <button type="button" className="fd-quit" data-testid="finder-check-quit" onClick={stop(props.onQuit)}>
          quit
        </button>
      </div>
    </div>
  );
}

/** After `no match`: the settings tabs to fix it in, and back to the start. */
export function FinderNoMatch({ onBack }: { onBack: () => void }) {
  // Focus starts on the first link, so a keyboard player need not tab through the navbar.
  const first = useRef<HTMLAnchorElement>(null);
  useEffect(() => first.current?.focus(), []);
  return (
    <main className="page fd" data-testid="finder-nomatch">
      <header className="rv-head">
        <h1 data-testid="finder-state">no match</h1>
      </header>
      <div className="fd-links">
        <Link href={settingsHref('sens')} className="rv-restart fd-link" data-testid="finder-nomatch-sens" ref={first}>
          sens
        </Link>
        <Link href={settingsHref('mouse')} className="rv-restart fd-link" data-testid="finder-nomatch-mouse">
          mouse
        </Link>
      </div>
      <div className="fd-ctl">
        <button type="button" className="fd-quiet" data-testid="finder-nomatch-back" onClick={onBack}>
          back
        </button>
      </div>
    </main>
  );
}
