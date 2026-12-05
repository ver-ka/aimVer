'use client';

import { useId, useState, type FormEvent, type ReactNode } from 'react';
import { loadBackend } from '../../account/client';
import { handleError, normaliseHandle } from '../../account/handle';
import { refreshAccount } from '../components/useAccount';

type ClaimError = 'taken' | 'invalid' | 'offline' | 'failed';

/** Capital letters become small ones as they are typed; anything else stays, to be refused as `invalid`. */
const lower = (v: string) => v.replace(/[A-Z]/g, (c) => c.toLowerCase());

/** The handle, chosen on first sign in before anything syncs. */
export function ClaimHandle({ footer }: { footer?: ReactNode }) {
  const [value, setValue] = useState('');
  const [error, setError] = useState<ClaimError | null>(null);
  const [busy, setBusy] = useState(false);
  const errorId = useId();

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
      const res = b === null ? ({ ok: false, error: 'offline' } as const) : await b.claimHandle(handle);
      if (res.ok) {
        // The account becomes `in`, and this form goes.
        await refreshAccount();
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
      <h1 className="ac-title">handle</h1>
      <div className="ac-field">
        <div className="ac-row">
          <input
            className="ac-input"
            type="text"
            aria-label="handle"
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
          <button type="submit" className="ac-btn" disabled={busy}>
            claim
          </button>
        </div>
        {error !== null && (
          <span className="ac-err" id={errorId} role="alert" data-testid="claim-error">
            {error}
          </span>
        )}
      </div>
      {footer}
    </form>
  );
}
