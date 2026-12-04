'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { activeMouse } from '../../store';
import { formatCm360 } from '../settings/logic';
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
    </nav>
  );
}
