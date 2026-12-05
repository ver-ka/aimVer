'use client';

import Link from 'next/link';
import { useState } from 'react';
import { PROVIDERS, type Provider } from '../../account/backend';
import { loadBackend } from '../../account/client';
import { PROVIDER_LABEL } from '../copy';
import { ProviderGlyph } from '../u/parts/icons';
import { RETURN_KEY, safeReturnTo } from './logic';

/**
 * The providers, Discord first. The fake signs in at once; Supabase leaves the page for the provider.
 * The page sign in was opened from (`?from=`, set by the navbar link) is kept for the callback.
 */
export function SignIn() {
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);

  async function signIn(provider: Provider): Promise<void> {
    setBusy(true);
    setFailed(false);
    try {
      // Where to come back to after the provider (the callback reads it).
      sessionStorage.setItem(RETURN_KEY, safeReturnTo(new URLSearchParams(location.search).get('from')));
    } catch {
      // Storage refused: the callback goes home instead.
    }
    try {
      const b = await loadBackend();
      if (b === null) throw new Error('no backend');
      // Signed in (the account moves on and this goes), or leaving for the provider: stays busy.
      await b.signIn(provider);
    } catch {
      // The provider could not be reached (the OAuth error), or the backend could not load.
      setFailed(true);
      setBusy(false);
    }
  }

  return (
    <div className="ac-card">
      <h1 className="ac-title">sign in</h1>
      <div className="ac-field">
        <div className="ac-providers">
          {PROVIDERS.map((p) => (
            <button key={p} type="button" className="ac-btn ac-provider" disabled={busy} onClick={() => void signIn(p)}>
              <ProviderGlyph provider={p} />
              {PROVIDER_LABEL[p]}
            </button>
          ))}
        </div>
        {failed && (
          <span className="ac-err" role="alert">
            failed
          </span>
        )}
      </div>
      <Link href="/privacy" className="ac-privacy">
        privacy
      </Link>
    </div>
  );
}
