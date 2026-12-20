import { useState, type ReactNode, type RefObject } from 'react';
import { isSwitchDrill, type DrillId } from '../../sim';

/**
 * A 1-2 px halo in the tone opposite the HUD text, so it reads over any wall, floor or sky: dark under a
 * dark sky, light under a light one (the ink sets of globals.css). Inherited by the numbers inside a label.
 */
const halo = 'var(--hud-halo)';
export const HUD_HALO = `1px 0 ${halo}, -1px 0 ${halo}, 0 1px ${halo}, 0 -1px ${halo}, 0 0 2px ${halo}`;

const box: React.CSSProperties = {
  position: 'fixed',
  top: 16,
  left: 20,
  display: 'flex',
  gap: 26,
  pointerEvents: 'none',
};
const label: React.CSSProperties = {
  color: 'var(--hud-label)',
  textShadow: HUD_HALO,
  fontSize: 11,
  textTransform: 'uppercase',
  letterSpacing: 1.2,
};
const value: React.CSSProperties = {
  display: 'block',
  color: 'var(--hud-value)',
  fontSize: 22,
  letterSpacing: 0,
  fontWeight: 500,
};

/**
 * Static markup; the session writes the numbers straight into these elements. `drill` sets the labels
 * and may change (playlist steps); the numbers' initial text is fixed at mount, so a re-render never
 * writes over a number the session has written. `step` adds the playlist position, written by its owner.
 * Clusters shows its points, accuracy, and kills of its count (`kills`) where the others show the time.
 * Switchtrack shows its kills and accuracy (held on a target / held).
 */
export function Hud({
  drill,
  durationMs,
  time,
  primary,
  secondary,
  step,
  kills,
  hidden = false,
  extra,
}: {
  drill: DrillId;
  durationMs: number;
  /** Clusters: the kill count the run ends at. */
  kills?: number;
  time: RefObject<HTMLElement | null>;
  primary: RefObject<HTMLElement | null>;
  secondary: RefObject<HTMLElement | null>;
  step?: RefObject<HTMLElement | null>;
  hidden?: boolean;
  /** One more entry at the end of the row (HudExtra): a room run's live place. */
  extra?: ReactNode;
}) {
  const tracking = drill === 'tracking';
  const clusters = drill === 'clusters';
  const first = tracking ? 'on target' : drill === 'flicks' ? 'hits' : isSwitchDrill(drill) ? 'kills' : 'score';
  const [initial] = useState(() => ({
    primary: tracking ? '0%' : '0',
    time: clusters ? `0 / ${kills ?? 0}` : (durationMs / 1000).toFixed(1),
  }));
  return (
    <div style={{ ...box, display: hidden ? 'none' : box.display }} data-testid="hud">
      {step && (
        <div style={label}>
          step
          <b ref={step} style={value} data-testid="hud-step" />
        </div>
      )}
      <div style={label}>
        {first}
        <b ref={primary} style={value} data-testid="hud-primary">
          {initial.primary}
        </b>
      </div>
      <div style={{ ...label, display: tracking ? 'none' : undefined }}>
        acc
        <b ref={secondary} style={value} data-testid="hud-secondary">
          0%
        </b>
      </div>
      <div style={label}>
        {clusters ? 'kills' : 'time'}
        <b ref={time} style={value} data-testid={clusters ? 'hud-kills' : 'hud-time'}>
          {initial.time}
        </b>
      </div>
      {extra}
    </div>
  );
}

/**
 * One more entry in the HUD's row, in its label and number style: its owner writes the number straight
 * into `num` and an optional short tag (`live off`) into `tag`. `hidden` takes it out of the row.
 */
export function HudExtra({ name, num, tag, hidden = false, testId }: { name: string; num: RefObject<HTMLElement | null>; tag: RefObject<HTMLElement | null>; hidden?: boolean; testId?: string }) {
  return (
    <div style={{ ...label, display: hidden ? 'none' : undefined }} data-testid={testId}>
      {name}
      <span ref={tag} style={{ marginLeft: 8, color: 'var(--hud-warn)' }} data-testid={testId && `${testId}-tag`} />
      <b ref={num} style={{ ...value, whiteSpace: 'nowrap' }} data-testid={testId && `${testId}-num`} />
    </div>
  );
}

/** Between playlist steps: the next drill's name and the whole seconds left, written straight into these elements. */
export function CountdownHud({
  drill,
  seconds,
  line,
  visible,
}: {
  drill: RefObject<HTMLElement | null>;
  seconds: RefObject<HTMLElement | null>;
  /** A line above `next`, written by the page (the finished step against last time); none without it. */
  line?: RefObject<HTMLElement | null>;
  visible: boolean;
}) {
  return (
    <div
      data-testid="countdown"
      style={{ position: 'fixed', inset: 0, display: visible ? 'grid' : 'none', placeItems: 'center', pointerEvents: 'none' }}
    >
      <div style={{ ...label, textAlign: 'center', marginTop: -160 }}>
        {line && <span ref={line} style={{ ...value, fontSize: 15, letterSpacing: 1, marginBottom: 14 }} data-testid="countdown-line" />}
        next
        <b ref={drill} style={{ ...value, fontSize: 30 }} data-testid="countdown-drill" />
        <b ref={seconds} style={{ ...value, fontSize: 64, marginTop: 6 }} data-testid="countdown-seconds" />
      </div>
    </div>
  );
}

/** The height of a HUD label's line above its number (11 px text, normal line height). */
const LABEL_LINE = 13;
// The top centre, from the HUD row's top edge down: the HUD's ink and halo, so it reads on every map.
const cueBox: React.CSSProperties = {
  position: 'fixed',
  top: box.top,
  left: 0,
  right: 0,
  flexDirection: 'column',
  alignItems: 'center',
  pointerEvents: 'none',
  textShadow: HUD_HALO,
};
// The first-shot cue's own box, the size and height of the HUD's numbers under their labels' line (LABEL_LINE); the cue is empty (the overlay says what starts the run).
const shootCue: React.CSSProperties = { ...value, letterSpacing: 1, marginTop: LABEL_LINE };
// The seconds as large as the countdown between steps, their top at the HUD row's.
const countdownCue: React.CSSProperties = { ...value, fontSize: 64, lineHeight: 1 };
const noteCue: React.CSSProperties = { ...value, fontSize: 15, letterSpacing: 1, marginTop: 4 };

/**
 * The waiting state before a run's clock starts, written straight into `cue` (and `note`) by the
 * session: nothing under first shot (the cue's `data-waiting` marks the wait), or the countdown's seconds
 * large, at the top centre of the view, clear of the targets; under the seconds, `note` names a playlist's next step. Empty
 * once the clock runs.
 */
export function StartCue({
  cue,
  note,
  countdown,
  visible,
}: {
  cue: RefObject<HTMLElement | null>;
  note?: RefObject<HTMLElement | null>;
  countdown: boolean;
  visible: boolean;
}) {
  return (
    <div className="start-cue-box" style={{ ...cueBox, display: visible ? 'flex' : 'none' }}>
      <b ref={cue} data-testid="start-cue" style={countdown ? countdownCue : shootCue} />
      {note && <b ref={note} data-testid="start-note" style={noteCue} />}
    </div>
  );
}

/**
 * The sens finder's HUD, in the drills' place and style: the warm-up's time left, or the block's place
 * (`3 / 10`) and its flicks done and returned from (`7 / 20`). Never the sens. The session writes the numbers straight
 * into `step` and `count`; both stay mounted (the count hidden in the warm-up), so their refs hold.
 */
export function FinderHud({
  warmup,
  step,
  count,
  hidden = false,
}: {
  warmup: boolean;
  step: RefObject<HTMLElement | null>;
  count: RefObject<HTMLElement | null>;
  hidden?: boolean;
}) {
  return (
    <div style={{ ...box, display: hidden ? 'none' : box.display }} data-testid="hud">
      <div style={label}>
        {warmup ? 'warm-up' : 'block'}
        <b ref={step} style={value} data-testid="hud-step" />
      </div>
      <div style={{ ...label, display: warmup ? 'none' : undefined }}>
        flicks
        <b ref={count} style={value} data-testid="hud-count" />
      </div>
    </div>
  );
}
