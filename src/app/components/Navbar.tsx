'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useEffect, useRef, useState } from 'react';
import type { OwnProfile } from '../../account/profile';
import { activeMouse } from '../../store';
import { formatCm360 } from '../settings/logic';
import { Avatar } from './Avatar';
import { signOut, useAccount } from './useAccount';
import { useSettings } from './useSettings';

export function Navbar() {
  const path = usePathname();
  const s = useSettings();
  if (path.startsWith('/play')) return null;
  const mouse = s ? activeMouse(s) : null;
  return (
    <nav className="nav">
      <Link href="/" className="logo">
        aimver
      </Link>
      <Link href="/" className={path === '/' ? 'on' : undefined}>
        home
      </Link>
      <Link href="/custom" className={path.startsWith('/custom') ? 'on' : undefined}>
        custom
      </Link>
      <Link href="/history" className={path.startsWith('/history') ? 'on' : undefined}>
        history
      </Link>
      <Link href="/finder" className={path.startsWith('/finder') ? 'on' : undefined}>
        finder
      </Link>
      <Link href="/settings" className={path.startsWith('/settings') ? 'on' : undefined}>
        settings
      </Link>
      <span className="sp" />
      <span className="chip" data-testid="chip">
        {s && mouse ? (
          <>
            {mouse.name} · <em>{mouse.dpi}</em> dpi · <em>{formatCm360(s.cm360)}</em> cm/360
          </>
        ) : (
          '–'
        )}
      </span>
      <AccountNav path={path} />
    </nav>
  );
}

/** The navbar's account end. Rendered off the play pages only, so a run never starts reading the account. */
function AccountNav({ path }: { path: string }) {
  const a = useAccount();
  const on = path === '/account' ? 'on' : undefined;
  switch (a.state) {
    case 'out':
      return (
        <Link href="/account" className={on}>
          sign in
        </Link>
      );
    case 'claim':
    case 'offline':
      return (
        <Link href="/account" className={on}>
          account
        </Link>
      );
    case 'in':
      return <AccountMenu path={path} profile={a.profile} />;
    default:
      return null;
  }
}

/** The avatar and handle linking to the profile, then a menu of `account` and `sign out`. */
function AccountMenu({ path, profile }: { path: string; profile: OwnProfile }) {
  // Open on the page it was opened on: following a link closes it.
  const [openOn, setOpenOn] = useState<string | null>(null);
  const open = openOn === path;
  const box = useRef<HTMLSpanElement>(null);

  useEffect(() => {
    if (!open) return;
    const close = () => setOpenOn(null);
    const onDown = (e: PointerEvent) => {
      if (!box.current?.contains(e.target as Node)) close();
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') close();
    };
    document.addEventListener('pointerdown', onDown);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('pointerdown', onDown);
      document.removeEventListener('keydown', onKey);
    };
  }, [open]);

  const href = `/u/${profile.handle}`;
  return (
    <span className="ac-nav" ref={box}>
      <Link href={href} className={path === href ? 'ac-me on' : 'ac-me'}>
        <Avatar handle={profile.handle} url={profile.avatarUrl} size={22} />
        {profile.handle}
      </Link>
      <button type="button" className="ac-menubtn" aria-label="menu" aria-expanded={open} onClick={() => setOpenOn(open ? null : path)}>
        <svg width="10" height="10" viewBox="0 0 10 10" aria-hidden="true">
          <path d="M2 3.5 5 6.5 8 3.5" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
      </button>
      {open && (
        <span className="ac-menu">
          <Link href="/account" onClick={() => setOpenOn(null)}>
            account
          </Link>
          <button
            type="button"
            onClick={() => {
              setOpenOn(null);
              void signOut();
            }}
          >
            sign out
          </button>
        </span>
      )}
    </span>
  );
}
