'use client';

import { useEffect } from 'react';
import { isActive } from '../../account/supporter';
import { SUPPORTER_HINT_KEY } from '../mode';
import { useAccount, type Account } from './useAccount';

// Whether the signed-in player is a supporter now, for the perks only this browser shows (supporter
// sounds and themes). Settings live in localStorage, so these perks are gated here, client-side: a
// sound or a theme shows on the player's own screen alone, so getting round the gate harms no one.
//
// Alongside, a hint in localStorage, kept for supporters only: '1' while the last settled read found a
// supporter, and removed once a read settles that they are not (signed out, no backend, no handle yet,
// or never or no longer a supporter). It is never '0': a visitor who is no supporter gets no key at
// all, so pages that promise to save nothing (/check) still save nothing, and a missing key already
// means "not a supporter" wherever it is read. It is left as it was while the account loads or its
// profile is out of reach, so a supporter's page never flips to the defaults on each load before the
// read answers. Only a hint: a page reads it before the account has answered (the themes, mode.ts),
// and this read decides.

/** localStorage key of the hint: '1' for a supporter, absent otherwise (defined in mode.ts, whose pre-paint script reads it). */
export { SUPPORTER_HINT_KEY };

/** For this account at `now`: true or false once settled, null while it is not known (loading, or the profile out of reach). */
export function supporterOf(a: Account, now: Date): boolean | null {
  switch (a.state) {
    case 'loading':
    case 'offline':
      return null;
    case 'in':
      return isActive(a.profile.supporterUntil, now);
    default:
      return false;
  }
}

/** Whether the signed-in player is a supporter: false until the account has answered, and signed out. Keeps the hint. */
export function useSupporter(): boolean {
  const known = supporterOf(useAccount(), new Date());
  useEffect(() => {
    if (known === null) return;
    try {
      if (known) localStorage.setItem(SUPPORTER_HINT_KEY, '1');
      else if (localStorage.getItem(SUPPORTER_HINT_KEY) !== null) localStorage.removeItem(SUPPORTER_HINT_KEY);
    } catch {
      // Storage unavailable: no hint, and the page waits for the read.
    }
  }, [known]);
  return known === true;
}
