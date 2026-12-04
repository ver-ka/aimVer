'use client';

import { useState } from 'react';
import { PROVIDERS, type Provider } from '../../account/backend';
import { loadBackend } from '../../account/client';
import { RETURN_KEY } from './logic';

/** The providers, Discord first. The fake signs in at once; Supabase leaves the page for the provider. */
export function SignIn() {
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);

  async function signIn(provider: Provider): Promise<void> {
    setBusy(true);
    setFailed(false);
    try {
      // Where to come back to after the provider (the callback reads it).
      sessionStorage.setItem(RETURN_KEY, location.pathname + location.search);
    } catch {
      // Storage refused: the callback goes home instead.
    }
    try {
      const b = await loadBackend();
      if (b === null) throw new Error('no backend');
      await b.signIn(provider);
    } catch {
      // The provider could not be reached (the OAuth error), or the backend could not load.
      setFailed(true);
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <h1 className="ac-title">sign in</h1>
      <div className="ac-field">
        <div className="ac-providers">
          {PROVIDERS.map((p) => (
            <button key={p} type="button" className="ac-btn ac-provider" disabled={busy} onClick={() => void signIn(p)}>
              {p}
            </button>
          ))}
        </div>
        {failed && <span className="ac-err">failed</span>}
      </div>
    </>
  );
}
