'use client';

import { useEffect, useState, type ReactElement } from 'react';
import { BANNERS, CUSTOM_BANNER, bannerAllowed, bannerLabel, type ArtBannerId, type BannerId, type Placement } from '../../account/banners';
import { loadBackend } from '../../account/client';
import { Banner } from '../u/parts/Banner';

// The account's banner choice: none, the built-ins, the unlockables (a locked one is shown, labelled
// `locked`, and cannot be picked), then custom (Task 28: not yet). One radio group, so the arrow keys
// move between the choices that can be picked. Styles: `.ac-bn*` in ui.css.

/** The player's all-time placements, read once: null while unknown (loading or failed). */
function usePlacements(userId: string): Placement[] | null {
  const [placements, setPlacements] = useState<Placement[] | null>(null);
  useEffect(() => {
    let alive = true;
    void (async () => {
      const b = await loadBackend().catch(() => null);
      const r = b === null ? null : await b.bests(userId).catch(() => null);
      if (alive && r?.ok) setPlacements(r.data);
    })();
    return () => {
      alive = false;
    };
  }, [userId]);
  return placements;
}

export function BannerPicker({ userId, value, onPick }: { userId: string; value: BannerId | null; onPick: (v: BannerId | null) => void }): ReactElement {
  const placements = usePlacements(userId);
  return (
    <fieldset className="ac-bns" data-testid="banner-picker">
      <legend className="dhead">banner</legend>
      <div className="ac-bn-grid">
        <Choice value={null} label="none" checked={value === null} onPick={onPick} />
        {BANNERS.map((b) => {
          // Until the placements are read, an unlockable cannot be picked (nor is it called locked).
          const known = b.kind === 'builtin' || placements !== null;
          const open = b.kind === 'builtin' || (placements !== null && bannerAllowed(b.id, placements));
          return <Choice key={b.id} value={b.id} label={bannerLabel(b.id)} checked={value === b.id} locked={known && !open} disabled={!open} onPick={onPick} />;
        })}
        <Choice value={CUSTOM_BANNER} label="custom" checked={value === CUSTOM_BANNER} disabled onPick={onPick} />
      </div>
    </fieldset>
  );
}

function Choice({
  value,
  label,
  checked,
  locked = false,
  disabled = false,
  onPick,
}: {
  value: BannerId | null;
  label: string;
  checked: boolean;
  locked?: boolean;
  disabled?: boolean;
  onPick: (v: BannerId | null) => void;
}): ReactElement {
  const art = value === null || value === CUSTOM_BANNER ? null : (value as ArtBannerId);
  const cls = ['ac-bn', checked && 'on', disabled && 'off', locked && 'locked'].filter(Boolean).join(' ');
  return (
    <label className={cls} data-testid={`banner-${value ?? 'none'}`}>
      <input type="radio" name="banner" className="ac-bn-in" checked={checked} disabled={disabled} onChange={() => onPick(value)} />
      {art === null ? <span className={value === null ? 'ac-bn-art ac-bn-none' : 'ac-bn-art ac-bn-custom'} aria-hidden="true" /> : <Banner id={art} className="ac-bn-art" />}
      <span className="ac-bn-label">
        {label}
        {/* The space keeps the radio's name two words: `podium locked`. */}
        {locked && (
          <>
            {' '}
            <span className="ac-bn-lock">locked</span>
          </>
        )}
      </span>
    </label>
  );
}
