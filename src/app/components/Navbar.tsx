'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useEffect, useId, useRef, useState, type ReactNode } from 'react';
import { activeMouse } from '../../store';
import { formatCm360 } from '../settings/logic';
import { Avatar } from './Avatar';
import { signOut, useAccount } from './useAccount';
import { useSettings } from './useSettings';
import { DASH } from './dash';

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
      {/* On a phone the links take their own line, which scrolls sideways inside itself. */}
      <span className="nav-links">
        <Link href="/" className={path === '/' ? 'on' : undefined} aria-current={path === '/' ? 'page' : undefined}>
          home
        </Link>
        <Link href="/custom" className={path.startsWith('/custom') ? 'on' : undefined} aria-current={path.startsWith('/custom') ? 'page' : undefined}>
          custom
        </Link>
        <Link href="/history" className={path.startsWith('/history') ? 'on' : undefined} aria-current={path.startsWith('/history') ? 'page' : undefined}>
          history
        </Link>
        <Link href="/finder" className={path.startsWith('/finder') ? 'on' : undefined} aria-current={path.startsWith('/finder') ? 'page' : undefined}>
          finder
        </Link>
        <Link href="/leaderboards" className={path.startsWith('/leaderboards') ? 'on' : undefined} aria-current={path.startsWith('/leaderboards') ? 'page' : undefined}>
          boards
        </Link>
        <Link href="/settings" className={path.startsWith('/settings') ? 'on' : undefined} aria-current={path.startsWith('/settings') ? 'page' : undefined}>
          settings
        </Link>
      </span>
      <span className="sp" />
      <span className="chip" data-testid="chip">
        {s && mouse ? (
          <>
            {/* On a phone the chip keeps the cm/360 alone. */}
            <span className="chip-more">
              {mouse.name} · <em>{mouse.dpi}</em> dpi ·{' '}
            </span>
            <em>{formatCm360(s.cm360)}</em> cm/360
          </>
        ) : (
          DASH
        )}
      </span>
      <AccountNav path={path} />
      <Link href="/privacy" className={path === '/privacy' ? 'on nav-privacy' : 'nav-privacy'} aria-current={path === '/privacy' ? 'page' : undefined}>
        privacy
      </Link>
    </nav>
  );
}

/** The navbar's account end. Rendered off the play pages only. */
function AccountNav({ path }: { path: string }) {
  const a = useAccount();
  const on = path === '/account' ? 'on' : undefined;
  // The page's query too (a board's period and page), read as the link is pressed or focused.
  const [search, setSearch] = useState('');
  const readSearch = () => setSearch(location.search);
  switch (a.state) {
    case 'out':
      // The page it was opened from, for sign in to come back to.
      return (
        <Link
          href={on ? '/account' : `/account?from=${encodeURIComponent(path + search)}`}
          className={on}
          aria-current={on ? 'page' : undefined}
          onPointerDown={readSearch}
          onFocus={readSearch}
        >
          sign in
        </Link>
      );
    case 'claim':
    case 'offline':
      // No handle yet, or the profile out of reach: the account page, and sign out from the menu.
      return (
        <AccountMenu path={path}>
          <Link href="/account" className={on} aria-current={on ? 'page' : undefined}>
            account
          </Link>
        </AccountMenu>
      );
    case 'in': {
      const href = `/u/${a.profile.handle}`;
      return (
        <AccountMenu path={path}>
          <Link href={href} className={path === href ? 'ac-me on' : 'ac-me'} aria-current={path === href ? 'page' : undefined}>
            <Avatar handle={a.profile.handle} url={a.profile.avatarUrl} size={22} />
            {a.profile.handle}
          </Link>
        </AccountMenu>
      );
    }
    default:
      return null;
  }
}

/** `children` (the avatar and handle linking to the profile, or `account`), then a menu of `account` and `sign out`. */
function AccountMenu({ path, children }: { path: string; children: ReactNode }) {
  // Open on the page it was opened on: following a link closes it.
  const [openOn, setOpenOn] = useState<string | null>(null);
  const open = openOn === path;
  const box = useRef<HTMLSpanElement>(null);
  const button = useRef<HTMLButtonElement>(null);
  const menuId = useId();

  useEffect(() => {
    if (!open) return;
    const close = () => setOpenOn(null);
    const onDown = (e: PointerEvent) => {
      if (!box.current?.contains(e.target as Node)) close();
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      close();
      button.current?.focus();
    };
    document.addEventListener('pointerdown', onDown);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('pointerdown', onDown);
      document.removeEventListener('keydown', onKey);
    };
  }, [open]);

  return (
    <span
      className="ac-nav"
      ref={box}
      onBlur={(e) => {
        // Focus moved on past the menu (Tab). A click outside is the pointerdown's; a click that
        // focuses nothing (Safari's buttons) leaves no target here, so it cannot close the menu early.
        const to = e.relatedTarget;
        if (open && to !== null && !e.currentTarget.contains(to)) setOpenOn(null);
      }}
    >
      {children}
      <button
        ref={button}
        type="button"
        className="ac-menubtn"
        aria-label="menu"
        aria-expanded={open}
        aria-controls={open ? menuId : undefined}
        onClick={() => setOpenOn(open ? null : path)}
      >
        <svg width="10" height="10" viewBox="0 0 10 10" aria-hidden="true">
          <path d="M2 3.5 5 6.5 8 3.5" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
      </button>
      {open && (
        <span className="ac-menu" id={menuId}>
          <Link href="/account" onClick={() => setOpenOn(null)}>
            account
          </Link>
          <Link href="/privacy" onClick={() => setOpenOn(null)}>
            privacy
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
