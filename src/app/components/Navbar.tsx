'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { Fragment, useEffect, useId, useRef, useState, type ReactNode } from 'react';
import { activeMouse } from '../../store';
import { formatCm360 } from '../settings/logic';
import { Avatar } from './Avatar';
import { signOut, useAccount } from './useAccount';
import { useSettings } from './useSettings';
import { DASH } from './dash';
import { NAV_LINKS, navActive, navShown } from './chrome';
import { ToolsMenu } from './ToolsMenu';
import { Button, IconButton } from './Button';
import { ChevronIcon, MarkIcon, SignOutIcon } from './icons';
import { ModeToggle } from './ModeToggle';

export function Navbar() {
  const path = usePathname();
  const s = useSettings();
  if (!navShown(path)) return null;
  const mouse = s ? activeMouse(s) : null;
  return (
    <nav className="nav">
      <Link href="/" className="logo" aria-current={navActive(path, '/') ? 'page' : undefined}>
        <MarkIcon size={24} />
        <span className="logo-word">
          aim<span className="logo-v">V</span>er
        </span>
      </Link>
      {/* On a phone the links share the first row's space and the navbar wraps to two rows at most. */}
      <span className="nav-links">
        {NAV_LINKS.map((l) => (
          <Fragment key={l.href}>
            <Link href={l.href} className={navActive(path, l.href) ? 'on' : undefined} aria-current={navActive(path, l.href) ? 'page' : undefined}>
              {l.label}
            </Link>
            {l.href === '/leaderboards' && <ToolsMenu path={path} />}
          </Fragment>
        ))}
      </span>
      <span className="sp" />
      <span className="chip" data-testid="chip">
        {s && mouse ? (
          <>
            {/* On a phone the chip keeps the cm/360 alone. */}
            <span className="chip-more">
              <em>{mouse.dpi}</em> dpi ·{' '}
            </span>
            <em>{formatCm360(s.cm360)}</em> cm/360
          </>
        ) : (
          DASH
        )}
      </span>
      <ModeToggle />
      <AccountNav path={path} />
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
            <span data-player>{a.profile.handle}</span>
          </Link>
        </AccountMenu>
      );
    }
    default:
      return null;
  }
}

/** `children` (the avatar and handle linking to the profile, or `account`), then a menu of `account`, `supporter` and `sign out`. */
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
      <IconButton
        ref={button}
        className="ac-menubtn"
        label="menu"
        icon={<ChevronIcon dir="down" size={12} />}
        aria-expanded={open}
        aria-controls={open ? menuId : undefined}
        onClick={() => setOpenOn(open ? null : path)}
      />
      {open && (
        <span className="ac-menu" id={menuId}>
          <Link href="/account" onClick={() => setOpenOn(null)}>
            account
          </Link>
          <Link href="/supporter" onClick={() => setOpenOn(null)}>
            supporter
          </Link>
          <Button
            icon={<SignOutIcon size={14} />}
            onClick={() => {
              setOpenOn(null);
              void signOut();
            }}
          >
            sign out
          </Button>
        </span>
      )}
    </span>
  );
}
