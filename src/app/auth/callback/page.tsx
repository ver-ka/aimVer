'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useEffect, useState } from 'react';
import { loadBackend } from '../../../account/client';
import { RETURN_KEY, safeReturnTo } from '../../account/logic';
import { refreshAccount } from '../../components/useAccount';

/** How long the provider's redirect may take to become a session. */
const WAIT_MS = 10_000;
const POLL_MS = 250;

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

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
// to where sign in started when the player has a handle, else to the account page to claim one.

export default function AuthCallback() {
  const router = useRouter();
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    let live = true;
    void (async () => {
      const until = Date.now() + WAIT_MS;
      const b = await loadBackend().catch(() => null);
      while (live && b !== null) {
        const user = await b.session();
        if (!live) return;
        if (user !== null) {
          const p = await b.ownProfile();
          await refreshAccount();
          if (live) router.replace(p.ok && p.data !== null ? takeReturnTo() : '/account');
          return;
        }
        if (Date.now() >= until) break;
        await sleep(POLL_MS);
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
          <h1 className="ac-title">failed</h1>
          <Link href="/account" className="ac-btn">
            retry
          </Link>
        </>
      ) : (
        <span className="ac-dim">–</span>
      )}
    </main>
  );
}
