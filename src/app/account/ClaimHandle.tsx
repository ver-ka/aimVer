'use client';

import { useRouter } from 'next/navigation';
import { useId, useState, type FormEvent, type ReactNode } from 'react';
import { adoptAvatar } from '../../account/adoptAvatar';
import { loadBackend } from '../../account/client';
import { handleError, normaliseHandle } from '../../account/handle';
import { refreshAccount } from '../components/useAccount';
import { Button } from '../components/Button';
import { ERROR_TEXT, RETURN_KEY, safeReturnTo } from './logic';

type ClaimError = 'taken' | 'invalid' | 'offline' | 'failed';

/**
 * The return path sign in stored (from `?from=`), read once and cleared; null when there is none. Sign in
 * stores `/` when it was opened without `from` (or with one it refused): that is none too, so a player who
 * signed in from the account page itself stays there after the claim, as before.
 */
function takeStoredReturn(): string | null {
  try {
    const v = sessionStorage.getItem(RETURN_KEY);
    sessionStorage.removeItem(RETURN_KEY);
    const to = safeReturnTo(v);
    return to === '/' ? null : to;
  } catch {
    return null;
  }
}

/** Capital letters become small ones as they are typed; anything else stays, to be refused as `invalid`. */
const lower = (v: string) => v.replace(/[A-Z]/g, (c) => c.toLowerCase());

/**
 * The handle, chosen on first sign in before anything syncs. The claim stores no picture: once it
 * has taken, the browser copies the sign-in provider's picture into storage in the background
 * (adoptAvatar), and the account is read again when it has. A brand-new player who signed in from a
 * link (a room's `sign in to join`) still has that path stored, as the callback leaves it for a `claim`
 * account: after the claim the form goes there and clears it. With none stored, the page stays.
 */
export function ClaimHandle({ footer }: { footer?: ReactNode }) {
  const [value, setValue] = useState('');
  const [error, setError] = useState<ClaimError | null>(null);
  const [busy, setBusy] = useState(false);
  const errorId = useId();
  const router = useRouter();

  async function claim(e: FormEvent): Promise<void> {
    e.preventDefault();
    if (busy) return;
    const handle = normaliseHandle(value);
    const local = handleError(handle);
    if (local !== null) {
      setError(local);
      return;
    }
    setBusy(true);
    try {
      const b = await loadBackend();
      if (b === null) {
        setError('offline');
        return;
      }
      const res = await b.claimHandle(handle);
      if (res.ok) {
        // The account becomes `in`, and this form goes (to the stored return path, when there is one).
        await refreshAccount();
        const back = takeStoredReturn();
        if (back !== null) router.replace(back);
        const session = await b.session().catch(() => null);
        void adoptAvatar(b, [session?.avatarUrl ?? null]).then((r) => (r === 'adopted' ? refreshAccount() : undefined));
        return;
      }
      setError(res.error);
    } catch {
      setError('failed');
    } finally {
      setBusy(false);
    }
  }

  return (
    <form className="ac-card ac-claim" onSubmit={(e) => void claim(e)}>
      <h1 className="ac-title">choose a handle</h1>
      <div className="ac-field">
        <div className="ac-row">
          <input
            className="ac-input"
            type="text"
            aria-label="handle"
            data-player=""
            aria-invalid={error === 'taken' || error === 'invalid'}
            aria-describedby={error === null ? undefined : errorId}
            value={value}
            maxLength={16}
            autoComplete="off"
            autoCapitalize="none"
            spellCheck={false}
            autoFocus
            onChange={(e) => {
              setValue(lower(e.target.value));
              setError(null);
            }}
          />
          <Button type="submit" kind="primary" disabled={busy}>
            claim
          </Button>
        </div>
        {error !== null && (
          <span className="ac-err" id={errorId} role="alert" data-testid="claim-error">
            {ERROR_TEXT[error]}
          </span>
        )}
      </div>
      {footer}
    </form>
  );
}
