'use client';

import { useCallback, useEffect, useId, useState, type ReactElement, type ReactNode } from 'react';
import { badgeDef, sortBadges, type BadgeId } from '../../account/badges';
import { loadBackend } from '../../account/client';
import { BadgeIcon } from '../u/parts/BadgeIcon';
import { Failed } from '../u/parts/Failed';
import { CheckIcon } from '../components/icons';

// The badge a leaderboard row shows: `auto` (the rarest held, its tile beside it), then each badge the
// player has earned, rarest first, each its tile and name. One radio group (the fieldset itself), so the
// arrow keys move the pick. The earned badges come from the player's public profile: until that read
// answers only `auto` shows, and when it fails `failed` with a `retry`; while the list is unknown a
// stored pick checks nothing (it may well be held). A stored pick that is not among them (no longer
// held) shows `auto` checked but stays saved until the player picks: choosing auto (a click on it, even
// checked) clears it. Nothing is unlocked here: a badge not earned (supporter, say) is not offered. The
// choice is saved with the form. Styles: `.ac-bdg*` in ui.css; each choice is an `.opt` chip.

type Read = { state: 'loading' } | { state: 'failed'; handle: string } | { state: 'ok'; handle: string; earned: BadgeId[] };

/** The badges the player holds, rarest first, and a retry for a read that failed; loading again when the handle changes. */
function useEarned(handle: string): [Read, () => void] {
  const [read, setRead] = useState<Read>({ state: 'loading' });
  const [tries, setTries] = useState(0);
  useEffect(() => {
    let alive = true;
    void (async () => {
      const b = await loadBackend().catch(() => null);
      const r = b === null ? null : await b.profile(handle).catch(() => null);
      if (alive) setRead(r?.ok ? { state: 'ok', handle, earned: sortBadges(r.data?.badges ?? []).map((x) => x.id) } : { state: 'failed', handle });
    })();
    return () => {
      alive = false;
    };
  }, [handle, tries]);
  const retry = useCallback(() => {
    setRead({ state: 'loading' });
    setTries((n) => n + 1);
  }, []);
  // a read of another handle is not this one's
  return [read.state !== 'loading' && read.handle !== handle ? { state: 'loading' } : read, retry];
}

export function BadgePicker({ handle, value, onPick }: { handle: string; value: BadgeId | null; onPick: (v: BadgeId | null) => void }): ReactElement {
  const [read, retry] = useEarned(handle);
  const legend = useId();
  const earned = read.state === 'ok' ? read.earned : [];
  const held = value !== null && earned.includes(value);
  // auto is checked for no pick, and for a pick known not to be held; a pick not yet known checks nothing
  const auto = value === null || (read.state === 'ok' && !held);
  const rarest = earned[0];
  const clear = () => {
    if (value !== null) onPick(null);
  };
  return (
    <fieldset className="ac-bdgs" role="radiogroup" aria-labelledby={legend} data-testid="badge-picker">
      <legend className="dhead" id={legend}>
        featured badge
      </legend>
      <div className="ac-bdg-list">
        <Choice
          id="auto"
          describedBy={rarest === undefined ? undefined : `${legend}-auto`}
          checked={auto}
          onPick={clear}
          // a click on auto clears a stored pick even when auto already shows checked (no change fires then)
          onClick={clear}
          badge={rarest}
          extra={
            rarest !== undefined && (
              // seen beside auto; said as its description (`auto`, then `top 10`), not in its name
              <span className="ac-bdg-auto" id={`${legend}-auto`} aria-hidden="true">
                <BadgeIcon id={rarest} />
                <span className="ac-bdg-name">{badgeDef(rarest).name}</span>
              </span>
            )
          }
        >
          <span className="ac-bdg-name ac-bdg-auto-name">auto</span>
        </Choice>
        {earned.map((id) => (
          <Choice key={id} id={id} badge={id} checked={value === id} onPick={() => onPick(id)}>
            <BadgeIcon id={id} />
            <span className="ac-bdg-name">{badgeDef(id).name}</span>
          </Choice>
        ))}
        {read.state === 'ok' && earned.length === 0 && (
          <span className="ac-dim ac-bdg-empty" data-testid="badge-none">
            no badges yet
          </span>
        )}
      </div>
      {read.state === 'failed' && <Failed onRetry={retry} testId="badge-picker-failed" />}
    </fieldset>
  );
}

function Choice({
  id,
  describedBy,
  badge,
  checked,
  onPick,
  onClick,
  extra,
  children,
}: {
  /** The choice: `auto` or the badge's id. */
  id: string;
  /** What describes the radio beyond its name: for auto, the badge it shows. */
  describedBy?: string;
  /** The badge this choice shows (for auto, the rarest held); none for auto without badges. */
  badge: BadgeId | undefined;
  checked: boolean;
  onPick: () => void;
  /** Also on a click (auto only: a click on it clears a stale pick it shows checked, where no change fires). */
  onClick?: () => void;
  /** Said after the name: for auto, the badge it shows. */
  extra?: ReactNode;
  children: ReactNode;
}): ReactElement {
  return (
    <label className={checked ? 'opt ac-bdg on' : 'opt ac-bdg'} data-testid={`badge-${id}`} data-badge-choice={id} data-badge={badge}>
      <input type="radio" name="badge" className="ac-bdg-in" value={id} aria-describedby={describedBy} checked={checked} onChange={onPick} onClick={onClick} />
      {children}
      {extra}
      <span className="opt-check">
        <CheckIcon size={14} />
      </span>
    </label>
  );
}
