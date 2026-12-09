'use client';

import Link from 'next/link';
import { useEffect, useRef, useState, type RefObject } from 'react';
import { FIX_SETUP, SCORE_HELP, TURN_ANSWERS, TURN_PAUSED_HEADING, TURN_WHY, rangeText, sessionsLabel, type FinderResultView, type RangeText, type ResultWords, type SensRowView, turnInstruction } from '../../finder';
import { CHECK_HUD } from '../check/turn';
import { settingsHref } from '../settings/logic';
import { Button, ButtonLink } from '../components/Button';
import { DASH } from '../components/dash';
import { BackIcon, CheckIcon } from '../components/icons';

/** The value word's colour: `keep` green, every `try` (the nearer end, the estimate, an edge's tested end) cyan. */
const PICK_CLASS = { keep: 'fd-pick-keep', nearest: 'fd-pick-nearest', peak: 'fd-pick-nearest', edge: 'fd-pick-nearest' } as const;

// The finder's screens: the result, the turn check (its HUD, its pause, no match), and the pause over
// the arena (the dashboard is Dashboard.tsx). Lowercase labels and numbers; an explanation is
// a one-line hint (`data-hint`).
// Styles: `.fd-*` in ui.css.

/** A range in words (rangeText): `30.1 – 33.5`, `up to 45.9`, `25.2 and up`, `wider than 18.7 – 62.0`. */
export function Range({ r, testId }: { r: RangeText; testId?: string }) {
  return (
    <span className="fd-range" data-testid={testId}>
      {rangeText(r)}
    </span>
  );
}

/** An edge's single bound as its number, the open end's sign left to the value word (`52.0`). */
export function boundNumber(r: RangeText): string {
  return r.high !== '' ? r.high : r.low;
}

/** `reset`, then `reset all sessions` with `yes` / `no` before it clears anything. */
export function Reset({ onReset }: { onReset: () => void }) {
  const [asking, setAsking] = useState(false);
  if (!asking) {
    return (
      <Button data-testid="finder-reset" onClick={() => setAsking(true)}>
        reset
      </Button>
    );
  }
  return (
    <span className="fd-ask">
      <span className="fd-asklabel">reset all sessions</span>
      <Button className="ac-danger" data-testid="finder-reset-yes" onClick={onReset}>
        yes
      </Button>
      <Button data-testid="finder-reset-no" onClick={() => setAsking(false)}>
        no
      </Button>
    </span>
  );
}

function Rows({ rows }: { rows: readonly SensRowView[] }) {
  const [help, setHelp] = useState(false);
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
    <div className="fd-scores">
      <div className="fd-caption">
        <span className="rv-label" data-testid="finder-caption">
          scores by sens
        </span>
        <Button data-testid="finder-help-toggle" aria-expanded={help} onClick={() => setHelp(!help)}>
          what these mean
        </Button>
      </div>
      {help && (
        <dl className="fd-help" data-testid="finder-help">
          {SCORE_HELP.map((l) => (
            <div key={l.key}>
              <dt>{l.key}</dt>
              <dd data-hint={l.text}>{l.text}</dd>
            </div>
          ))}
        </dl>
      )}
      <div className="fd-table" data-testid="finder-rows" style={{ ['--cols' as string]: rows.length }}>
        <div className="fd-tr fd-bestrow">
          <span className="fd-th" />
          {rows.map((r, i) => (
            <span key={i} className="fd-td fd-bestword">
              {r.best ? 'top score' : ''}
            </span>
          ))}
        </div>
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
    </div>
  );
}

/** Why the result reads as it does, and how far along it is: two hint lines under the value. */
function Why({ words }: { words: ResultWords }) {
  return (
    <div className="fd-why">
      <span className="rv-label" data-testid="finder-reason" data-hint={words.reason}>
        {words.reason}
      </span>
      {words.progress && (
        <span className="rv-label" data-testid="finder-progress" data-hint={words.progress}>
          {words.progress}
        </span>
      )}
    </div>
  );
}

/** `next session` (its plan where the result points; the page's primary when `primary`) and `back` to the dashboard. */
function NextBack({ next = true, primary = false, onNext, onBack }: { next?: boolean; primary?: boolean; onNext: () => void; onBack: () => void }) {
  return (
    <>
      {next && (
        <Button kind={primary ? 'primary' : 'secondary'} data-testid="finder-next" onClick={onNext}>
          next session
        </Button>
      )}
      <Button icon={<BackIcon size={16} />} data-testid="finder-back" onClick={onBack}>
        back
      </Button>
    </>
  );
}

/**
 * The result: the headline, its numbers and why, the in-game value, the score table, and the actions
 * (`use this sens`, `next session`, `back`). Null `view` while it is worked out (or when no fit was possible).
 */
export function FinderResult(props: {
  view: FinderResultView | null;
  computing: boolean;
  used: boolean;
  onUse: () => void;
  onNext: () => void;
  onBack: () => void;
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
            <NextBack primary onNext={props.onNext} onBack={props.onBack} />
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
        <h1 data-testid="finder-state">{v.words.headline}</h1>
        {v.rawOff && (
          <span className="fd-mark-raw" data-testid="finder-rawoff">
            raw off
          </span>
        )}
        <span className="fd-tail">
          <span className="rv-len" data-testid="finder-pooled">
            {sessionsLabel(v.sessions)}
          </span>
        </span>
      </header>
      <div className="fd-main">
        <div className={v.value === null || v.words.valueWord ? 'fd-nums fd-wide' : 'fd-nums'}>
          <div>
            <span className="rv-label">cm/360</span>
            {v.value !== null ? (
              <b className="fd-big">
                {v.pick && (
                  <span className={`fd-pick ${PICK_CLASS[v.pick]}`} data-testid="finder-pick">
                    {v.words.valueWord}
                  </span>
                )}
                <span data-testid="finder-value">{v.value}</span>
              </b>
            ) : v.bound ? (
              <b className="fd-big" data-testid="finder-bound">
                <span className="fd-pick fd-pick-edge" data-testid="finder-edge">
                  {v.words.valueWord}
                </span>{' '}
                {boundNumber(v.bound)}
              </b>
            ) : (
              v.range && (
                <b className="fd-big fd-bigrange">
                  <Range r={v.range} testId="finder-range" />
                </b>
              )
            )}
            <Why words={v.words} />
            {v.range && v.value !== null && (
              <span className="fd-ci">
                <span className="fd-pct">likely range</span>
                <Range r={v.range} testId="finder-range" />
              </span>
            )}
          </div>
          {ig ? (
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
              {ig.bound && ig.value === null && (
                <b className="fd-mid">
                  <span className="fd-pick fd-pick-edge">{v.words.valueWord}</span> {boundNumber(ig.bound)}
                </b>
              )}
              {ig.range && (
                <span className="fd-ci">
                  <span className="fd-pct">likely range</span>
                  <Range r={ig.range} testId="finder-ingame-range" />
                </span>
              )}
            </div>
          ) : (
            <Link className="fd-setgame" data-testid="finder-setgame" href={settingsHref('sens')}>
              set your game for in-game sens
            </Link>
          )}
        </div>
        {v.rows.length > 0 && <Rows rows={v.rows} />}
      </div>
      {/* One primary: `use this sens` while it would change the settings, else `next session`; `in use` as on the dashboard. */}
      <div className="fd-ctl">
        {v.actions.use && (
          <Button
            kind={props.used ? 'secondary' : 'primary'}
            className={props.used ? 'fd-used' : undefined}
            icon={props.used ? <CheckIcon size={14} /> : undefined}
            data-testid="finder-use"
            disabled={props.used}
            onClick={props.onUse}
          >
            {props.used ? 'in use' : 'use this sens'}
          </Button>
        )}
        <NextBack next={v.actions.next} primary={!v.actions.use || props.used} onNext={props.onNext} onBack={props.onBack} />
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
        <Button
          className="fd-quit"
          data-testid="finder-quit"
          onClick={(ev) => {
            ev.stopPropagation();
            props.onQuit();
          }}
        >
          quit
        </Button>
      </div>
    </div>
  );
}

const { box: hudBox, label: hudLabel, value: hudValue, big: hudBig } = CHECK_HUD;
const hudFrame: React.CSSProperties = { position: 'fixed', top: 16, left: 20, pointerEvents: 'none' };
const hudInstruction: React.CSSProperties = { color: 'var(--hud-label)', textShadow: hudLabel.textShadow, fontSize: 15, marginBottom: 10, maxWidth: 'calc(100vw - 40px)', textWrap: 'balance' };
const hudWhy: React.CSSProperties = { ...hudInstruction, fontSize: 13, marginTop: -6 };
const actionKey: React.CSSProperties = { color: 'var(--hud-key)', fontWeight: 500 };

/**
 * The finder's turn check over the arena, in /check's HUD style: `turned` (degrees, unwrapped, written
 * by the check into `turned`) against the goal of `360`, and the actions' keys. Stays mounted (hidden
 * outside the check) so its ref holds.
 */
export function TurnHud({ turned, hidden, actions, cm360 }: { turned: RefObject<HTMLElement | null>; hidden: boolean; actions: boolean; cm360: number }) {
  return (
    <>
      <div style={{ ...hudFrame, display: hidden ? 'none' : 'block' }} data-testid="finder-check">
        <div style={hudInstruction} data-testid="finder-check-instruction" data-hint={turnInstruction(cm360)}>
          {/* the dot stays on the line of the distance it follows */}
          {turnInstruction(cm360).replace(' · ', '\u00a0· ')}
        </div>
        <div style={hudWhy} data-testid="finder-check-why" data-hint={TURN_WHY}>
          {TURN_WHY}
        </div>
        <div style={{ ...hudBox, position: 'static' }}>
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
      </div>
      {!hidden && actions && (
        <div className="fd-checkkeys" data-testid="finder-check-actions">
          <span>
            <b style={actionKey}>enter</b> {TURN_ANSWERS.matches}
          </span>
          <span>
            <b style={actionKey}>N</b> {TURN_ANSWERS.differs}
          </span>
        </div>
      )}
    </>
  );
}

/**
 * Over the arena when the check loses its lock: click to turn again (a fresh zero) once a new lock can
 * be had, or answer here: `it matches` takes a new lock and goes on to the warm-up.
 */
export function FinderCheckPaused(props: {
  ready: boolean;
  onResume: () => void;
  onMatch: () => void;
  onNoMatch: () => void;
  onQuit: () => void;
}) {
  const stop = (fn: () => void) => (ev: React.MouseEvent) => {
    ev.stopPropagation();
    fn();
  };
  return (
    <div data-testid="finder-check-paused" className="fd-pause" onClick={props.ready ? props.onResume : undefined} style={{ cursor: props.ready ? 'pointer' : 'default' }}>
      <div className="fd-pausebox">
        <h1>{TURN_PAUSED_HEADING}</h1>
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
          <Button data-testid="finder-check-match" disabled={!props.ready} onClick={stop(props.onMatch)}>
            {TURN_ANSWERS.matches}
          </Button>
          <Button data-testid="finder-check-nomatch" onClick={stop(props.onNoMatch)}>
            {TURN_ANSWERS.differs}
          </Button>
        </div>
        <Button className="fd-quit" data-testid="finder-check-quit" onClick={stop(props.onQuit)}>
          quit
        </Button>
      </div>
    </div>
  );
}

/** After `it does not`: what the check can catch, the sens settings (where dpi is), and back to the start. `rawOff`: the check ran without raw input. */
export function FinderNoMatch({ rawOff, onBack }: { rawOff: boolean; onBack: () => void }) {
  // Focus starts on the first link, so a keyboard player need not tab through the navbar.
  const first = useRef<HTMLAnchorElement>(null);
  useEffect(() => first.current?.focus(), []);
  return (
    <main className="page fd" data-testid="finder-nomatch">
      <header className="rv-head">
        <h1 data-testid="finder-state">{FIX_SETUP.heading}</h1>
      </header>
      <p className="fd-fixline" data-testid="finder-nomatch-line" data-hint={FIX_SETUP.line}>
        {FIX_SETUP.line}
      </p>
      {rawOff && (
        <p className="fd-fixline fd-nomatch-raw" data-testid="finder-nomatch-raw" data-hint={FIX_SETUP.rawOff}>
          {FIX_SETUP.rawOff}
        </p>
      )}
      <div className="fd-ctl">
        <ButtonLink kind="primary" href={settingsHref('sens')} data-testid="finder-nomatch-dpi" ref={first}>
          {FIX_SETUP.dpi}
        </ButtonLink>
        <Button icon={<BackIcon size={16} />} data-testid="finder-nomatch-back" onClick={onBack}>
          back
        </Button>
      </div>
    </main>
  );
}
