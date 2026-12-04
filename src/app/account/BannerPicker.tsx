'use client';

import { useCallback, useEffect, useState, type ReactElement } from 'react';
import { BANNERS, CUSTOM_BANNER, bannerAllowed, bannerLabel, type ArtBannerId, type BannerId, type Placement } from '../../account/banners';
import { loadBackend } from '../../account/client';
import { Banner } from '../u/parts/Banner';
import { Failed } from '../u/parts/Failed';

// The account's banner choice: none, the built-ins, the unlockables (a locked one is shown, labelled
// `locked`, and cannot be picked), then custom (Task 28: not yet). One radio group, so the arrow keys
// move between the choices that can be picked. Which unlockables are open comes from the player's
// bests: until that read answers none can be picked, and when it fails the unlockables say `failed`
// once, with a `retry`. Styles: `.ac-bn*` in ui.css.

type Read = { state: 'loading' } | { state: 'failed' } | { state: 'ok'; placements: Placement[] };

/** The player's all-time placements, and a retry for a read that failed. */
function usePlacements(userId: string): [Read, () => void] {
  const [read, setRead] = useState<Read>({ state: 'loading' });
  const [tries, setTries] = useState(0);
  useEffect(() => {
    let alive = true;
    void (async () => {
      const b = await loadBackend().catch(() => null);
      const r = b === null ? null : await b.bests(userId).catch(() => null);
      if (alive) setRead(r?.ok ? { state: 'ok', placements: r.data } : { state: 'failed' });
    })();
    return () => {
      alive = false;
    };
  }, [userId, tries]);
  const retry = useCallback(() => {
    setRead({ state: 'loading' });
    setTries((n) => n + 1);
  }, []);
  return [read, retry];
}

export function BannerPicker({ userId, value, onPick }: { userId: string; value: BannerId | null; onPick: (v: BannerId | null) => void }): ReactElement {
  const [read, retry] = usePlacements(userId);
  const choice = (b: (typeof BANNERS)[number]) => {
    const open = b.kind === 'builtin' || (read.state === 'ok' && bannerAllowed(b.id, read.placements));
    // `locked` only once the placements are known to leave it shut.
    const locked = b.kind === 'unlock' && read.state === 'ok' && !open;
    return <Choice key={b.id} value={b.id} label={bannerLabel(b.id)} checked={value === b.id} locked={locked} disabled={!open} onPick={onPick} />;
  };
  return (
    <fieldset className="ac-bns" data-testid="banner-picker">
      <legend className="dhead">banner</legend>
      <div className="ac-bn-grid">
        <Choice value={null} label="none" checked={value === null} onPick={onPick} />
        {BANNERS.filter((b) => b.kind === 'builtin').map(choice)}
      </div>
      {read.state === 'failed' && <Failed onRetry={retry} testId="banner-unlocks-failed" />}
      <div className="ac-bn-grid" data-testid="banner-unlocks">
        {BANNERS.filter((b) => b.kind === 'unlock').map(choice)}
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
