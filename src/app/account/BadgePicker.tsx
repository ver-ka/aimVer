'use client';

import { useCallback, useEffect, useId, useState, type ReactElement, type ReactNode } from 'react';
import { badgeDef, sortBadges, type BadgeId, type EarnedBadge } from '../../account/badges';
import { loadBackend } from '../../account/client';
import { BadgeIcon } from '../u/parts/BadgeIcon';
import { Failed } from '../u/parts/Failed';
import { CheckIcon } from '../components/icons';

// The badge a leaderboard row shows, opt-in: `none` (no badge), then each badge the player has earned,
// rarest first, each its ring (the supporter badge's at its tier) and name. One radio group (the
// fieldset itself), so the arrow keys move the pick. The earned badges come from the player's public profile: until that read answers only `none`
// shows, and when it fails `failed` with a `retry`; while the list is unknown a stored pick checks
// nothing (it may well be held). A stored pick that is not among them (no longer held) shows `none`
// checked but stays saved until the player picks: choosing none (a click on it, even checked) clears it.
// Nothing is unlocked here: a badge not earned (supporter, say) is not offered. The choice is saved with
// the form. Styles: `.ac-bdg*` in ui.css; each choice is an `.opt` chip.

type Read = { state: 'loading' } | { state: 'failed'; handle: string } | { state: 'ok'; handle: string; earned: EarnedBadge[] };

/** The badges the player holds, rarest first, and a retry for a read that failed; loading again when the handle changes. */
function useEarned(handle: string): [Read, () => void] {
  const [read, setRead] = useState<Read>({ state: 'loading' });
  const [tries, setTries] = useState(0);
  useEffect(() => {
    let alive = true;
    void (async () => {
      const b = await loadBackend().catch(() => null);
      const r = b === null ? null : await b.profile(handle).catch(() => null);
      if (alive) setRead(r?.ok ? { state: 'ok', handle, earned: sortBadges(r.data?.badges ?? []) } : { state: 'failed', handle });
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
  const held = value !== null && earned.some((b) => b.id === value);
  // none is checked for no pick, and for a pick known not to be held; a pick not yet known checks nothing
  const none = value === null || (read.state === 'ok' && !held);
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
          id="none"
          checked={none}
          onPick={clear}
          // a click on none clears a stored pick even when none already shows checked (no change fires then)
          onClick={clear}
        >
          <span className="ac-bdg-name">none</span>
        </Choice>
        {earned.map(({ id, tier }) => (
          <Choice key={id} id={id} badge={id} checked={value === id} onPick={() => onPick(id)}>
            <BadgeIcon id={id} tier={tier} />
            <span className="ac-bdg-name">{badgeDef(id).name}</span>
          </Choice>
        ))}
        {read.state === 'ok' && earned.length === 0 && (
          <span className="ac-dim ac-bdg-empty" data-testid="badge-empty">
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
  badge,
  checked,
  onPick,
  onClick,
  children,
}: {
  /** The choice: `none` or the badge's id. */
  id: string;
  /** The badge this choice shows; none for `none`. */
  badge?: BadgeId;
  checked: boolean;
  onPick: () => void;
  /** Also on a click (none only: a click on it clears a stale pick it shows checked, where no change fires). */
  onClick?: () => void;
  children: ReactNode;
}): ReactElement {
  return (
    <label className={checked ? 'opt ac-bdg on' : 'opt ac-bdg'} data-testid={`badge-${id}`} data-badge-choice={id} data-badge={badge}>
      <input type="radio" name="badge" className="ac-bdg-in" value={id} checked={checked} onChange={onPick} onClick={onClick} />
      {children}
      <span className="opt-check">
        <CheckIcon size={14} />
      </span>
    </label>
  );
}
