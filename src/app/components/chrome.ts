export interface NavLink {
  href: '/history' | '/leaderboards' | '/settings';
  label: 'History' | 'Leaderboard' | 'Settings';
}

/** The navbar's links after the mark, in order. */
export const NAV_LINKS: readonly NavLink[] = [
  { href: '/history', label: 'History' },
  { href: '/leaderboards', label: 'Leaderboard' },
  { href: '/settings', label: 'Settings' },
];

/** `/` is active on `/` alone; any other link on its page and the pages under it. */
export function navActive(path: string, href: string): boolean {
  if (href === '/') return path === '/';
  return path === href || path.startsWith(href + '/');
}

const under = (path: string, root: string) => path === root || path.startsWith(root + '/');

/** The navbar is off the play pages. */
export function navShown(path: string): boolean {
  return !under(path, '/play');
}

/** The footer is off the play, check and dev pages. */
export function footerShown(path: string): boolean {
  return !(under(path, '/play') || under(path, '/check') || under(path, '/dev'));
}

export interface FooterLink {
  href: '/convert' | '/privacy';
  label: 'Convert' | 'Privacy';
}

/** The footer's links, in order. */
export const FOOTER_LINKS: readonly FooterLink[] = [
  { href: '/convert', label: 'Convert' },
  { href: '/privacy', label: 'Privacy' },
];
