'use client';

import { useState } from 'react';
import type { FinderResultView, FinderStartView, RangeText, SensRowView } from '../../finder';

// The finder's screens: start, result, and the pause over the arena. Labels and numbers only.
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
          {v ? v.cm360 : '-'}
        </b>
        <span className="fd-game">
          <span data-testid="finder-game">{v ? v.game : '-'}</span>
          {v?.inGame && (
            <span className="fd-sens" data-testid="finder-game-sens">
              {v.inGame}
            </span>
          )}
        </span>
      </div>
      <div className="fd-stats">
        <div className="fd-stat">
          <span className="rv-label">sessions</span>
          <b data-testid="finder-sessions">{v ? v.sessions : '-'}</b>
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
              '-'
            )}
          </b>
        </div>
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
          <h1 data-testid="finder-state">-</h1>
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
        <span className="rv-len" data-testid="finder-pooled">
          pooled {v.sessions}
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
            '-'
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
