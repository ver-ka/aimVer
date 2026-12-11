'use client';

import Link from 'next/link';
import { useState } from 'react';
import { Avatar } from '../components/Avatar';
import { refreshAccount, signOut, useAccount, type Account } from '../components/useAccount';
import { ClaimHandle } from './ClaimHandle';
import { SignOutIcon } from '../components/icons';
import { Button } from '../components/Button';
import { Editor } from './Editor';
import { SignIn } from './SignIn';
import { SupporterCard } from './SupporterCard';
import { DASH } from '../components/dash';

// The account page by state: sign in, the handle claim, the account and its editor, or offline.
// With no backend at all it is offline for good.

export default function AccountPage() {
  const a = useAccount();
  return (
    // Signed out, claiming or offline: one card in the middle of the page; signed in, the editor.
    <main className={a.state === 'in' ? 'page ac' : 'page ac ac-entry'} data-testid="account">
      <Body a={a} />
    </main>
  );
}

function Body({ a }: { a: Account }) {
  switch (a.state) {
    case 'loading':
      return <span className="ac-dim">{DASH}</span>;
    case 'off':
      return (
        <div className="ac-card">
          <h1 className="ac-title">offline</h1>
        </div>
      );
    case 'out':
      return <SignIn />;
    case 'claim':
      return <ClaimHandle footer={<SignOut />} />;
    case 'offline':
      return <Offline />;
    case 'in':
      return (
        <>
          <Link href={`/u/${a.profile.handle}`} className="ac-me">
            <Avatar handle={a.profile.handle} url={a.profile.avatarUrl} size={48} />
            <h1 className="ac-title" data-player="">
              {a.profile.handle}
            </h1>
          </Link>
          <SupporterCard profile={a.profile} />
          {/* Keyed by player: another account's form never carries over. */}
          <Editor key={a.user.id} profile={a.profile} />
        </>
      );
  }
}

function Offline() {
  const [busy, setBusy] = useState(false);
  return (
    <div className="ac-card">
      <h1 className="ac-title">offline</h1>
      <Button
        kind="primary"
        disabled={busy}
        onClick={() => {
          setBusy(true);
          void refreshAccount().finally(() => setBusy(false));
        }}
      >
        retry
      </Button>
      <SignOut />
    </div>
  );
}

/** Signs out on this device (local data stays): a player with no handle yet, or whose profile is out of reach, may leave too. */
function SignOut() {
  const [busy, setBusy] = useState(false);
  return (
    <Button
      className="ac-out"
      icon={<SignOutIcon size={14} />}
      disabled={busy}
      onClick={() => {
        setBusy(true);
        void signOut().finally(() => setBusy(false));
      }}
    >
      sign out
    </Button>
  );
}
