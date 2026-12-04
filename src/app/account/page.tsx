'use client';

import Link from 'next/link';
import { useState } from 'react';
import { Avatar } from '../components/Avatar';
import { refreshAccount, signOut, useAccount, type Account } from '../components/useAccount';
import { ClaimHandle } from './ClaimHandle';
import { SignIn } from './SignIn';

// The account page by state: sign in, the handle claim, the account (Task 14 adds its editor), or
// offline. With no backend at all it is offline for good.

export default function AccountPage() {
  const a = useAccount();
  return (
    <main className="page ac" data-testid="account">
      <Body a={a} />
    </main>
  );
}

function Body({ a }: { a: Account }) {
  switch (a.state) {
    case 'loading':
      return <span className="ac-dim">–</span>;
    case 'off':
      return <h1 className="ac-title">offline</h1>;
    case 'out':
      return <SignIn />;
    case 'claim':
      return <ClaimHandle />;
    case 'offline':
      return <Offline />;
    case 'in':
      return (
        <>
          <Link href={`/u/${a.profile.handle}`} className="ac-me">
            <Avatar handle={a.profile.handle} url={a.profile.avatarUrl} size={48} />
            <h1 className="ac-title">{a.profile.handle}</h1>
          </Link>
          <button type="button" className="ac-btn" onClick={() => void signOut()}>
            sign out
          </button>
        </>
      );
  }
}

function Offline() {
  const [busy, setBusy] = useState(false);
  return (
    <>
      <h1 className="ac-title">offline</h1>
      <button
        type="button"
        className="ac-btn"
        disabled={busy}
        onClick={() => {
          setBusy(true);
          void refreshAccount().finally(() => setBusy(false));
        }}
      >
        retry
      </button>
    </>
  );
}
