'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import type { ReactElement } from 'react';
import { footerShown } from './chrome';

export function Footer(): ReactElement | null {
  const path = usePathname();
  if (!footerShown(path)) return null;
  const on = path === '/privacy';
  return (
    <footer className="foot" data-testid="footer">
      <Link href="/privacy" className={on ? 'on' : undefined} aria-current={on ? 'page' : undefined}>
        privacy
      </Link>
    </footer>
  );
}
