'use client';

import { useRouter } from 'next/navigation';
import { useEffect, useState } from 'react';
import { RETURN_KEY, safeReturnTo } from '../../account/logic';
import { getAccount, refreshAccount } from '../../components/useAccount';
import { DASH } from '../../components/dash';
import { ButtonLink } from '../../components/Button';

/** How long the provider's redirect may take to become a session. */
const WAIT_MS = 10_000;
const POLL_MS = 250;

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** The provider sent the player back with an error (consent refused, say), in the query or the hash. */
function providerError(): boolean {
  return new URLSearchParams(location.search).has('error') || new URLSearchParams(location.hash.slice(1)).has('error');
}

function takeReturnTo(): string {
  try {
    const v = sessionStorage.getItem(RETURN_KEY);
    sessionStorage.removeItem(RETURN_KEY);
    return safeReturnTo(v);
  } catch {
    return '/';
  }
}

// Where the provider sends the player back. Waits for the session the redirect brings, then goes back
// to where sign in started when the player has a handle, else to the account page (to claim one, or
// to retry when the profile could not be read). An error from the provider fails at once.

export default function AuthCallback() {
  const router = useRouter();
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    let live = true;
    void (async () => {
      const until = Date.now() + WAIT_MS;
      while (!providerError()) {
        // One read of the session and profile, shared with the navbar.
        await refreshAccount();
        if (!live) return;
        const a = getAccount();
        if (a.state === 'in') return router.replace(takeReturnTo());
        if (a.state === 'claim' || a.state === 'offline') return router.replace('/account');
        // No backend, or still no session after the wait.
        if (a.state === 'off' || Date.now() >= until) break;
        await sleep(POLL_MS);
        if (!live) return;
      }
      if (live) setFailed(true);
    })();
    return () => {
      live = false;
    };
  }, [router]);

  return (
    <main className="page ac" data-testid="callback">
      {failed ? (
        <>
          <h1 className="ac-title">Sign in failed</h1>
          <ButtonLink href="/account" kind="primary">
            Retry
          </ButtonLink>
        </>
      ) : (
        <span className="ac-dim">{DASH}</span>
      )}
    </main>
  );
}
