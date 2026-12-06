'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import type { ReactElement } from 'react';
import { FOOTER_LINKS, footerShown } from './chrome';

export function Footer(): ReactElement | null {
  const path = usePathname();
  if (!footerShown(path)) return null;
  return (
    <footer className="foot" data-testid="footer">
      {FOOTER_LINKS.map((l) => {
        const on = path === l.href;
        return (
          <Link key={l.href} href={l.href} className={on ? 'on' : undefined} aria-current={on ? 'page' : undefined}>
            {l.label}
          </Link>
        );
      })}
    </footer>
  );
}
