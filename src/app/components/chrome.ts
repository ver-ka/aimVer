export interface NavLink {
  href: '/history' | '/routines' | '/leaderboards' | '/settings';
  label: 'history' | 'routines' | 'leaderboard' | 'settings';
}

/** The navbar's links after the mark, in order. */
export const NAV_LINKS: readonly NavLink[] = [
  { href: '/history', label: 'history' },
  { href: '/routines', label: 'routines' },
  { href: '/leaderboards', label: 'leaderboard' },
  { href: '/settings', label: 'settings' },
];

export interface ToolLink {
  href: '/finder' | '/custom' | '/funbox' | '/rooms' | '/convert';
  label: string;
}

/** The tools menu's links, in order. */
export const TOOL_LINKS: readonly ToolLink[] = [
  { href: '/finder', label: 'finder' },
  { href: '/custom', label: 'custom' },
  { href: '/funbox', label: 'funbox' },
  { href: '/rooms', label: 'rooms' },
  { href: '/convert', label: 'convert' },
];

/** `/` is active on `/` alone; any other link on its page and the pages under it. */
export function navActive(path: string, href: string): boolean {
  if (href === '/') return path === '/';
  return path === href || path.startsWith(href + '/');
}

/** The tools menu's button is on from any tool's page. */
export function toolsActive(path: string): boolean {
  return TOOL_LINKS.some((l) => navActive(path, l.href));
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
  href: '/convert' | '/privacy' | '/supporter';
  label: 'convert' | 'privacy' | 'supporter';
}

/** The footer's links, in order: supporter last, quiet, the one way to it for a visitor signed out. */
export const FOOTER_LINKS: readonly FooterLink[] = [
  { href: '/convert', label: 'convert' },
  { href: '/privacy', label: 'privacy' },
  { href: '/supporter', label: 'supporter' },
];
