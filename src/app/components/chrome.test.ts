import { describe, expect, it } from 'vitest';
import { FOOTER_LINKS, footerShown, NAV_LINKS, navActive, navShown, TOOL_LINKS, toolsActive } from './chrome';

describe('chrome', () => {
  it('lists history, routines, leaderboard and settings', () => {
    expect(NAV_LINKS.map((l) => l.label)).toEqual(['history', 'routines', 'leaderboard', 'settings']);
    expect(NAV_LINKS.find((l) => l.label === 'routines')?.href).toBe('/routines');
    expect(navActive('/routines', '/routines')).toBe(true);
  });

  it('lists convert, privacy, then supporter in the footer', () => {
    expect(FOOTER_LINKS.map((l) => l.label)).toEqual(['convert', 'privacy', 'supporter']);
    expect(FOOTER_LINKS.map((l) => l.href)).toEqual(['/convert', '/privacy', '/supporter']);
  });

  it('marks a link active on its page and the pages under it', () => {
    expect(navActive('/', '/')).toBe(true);
    expect(navActive('/history', '/')).toBe(false);
    expect(navActive('/leaderboards/flicks/30', '/leaderboards')).toBe(true);
    expect(navActive('/settingsx', '/settings')).toBe(false);
  });

  it('hides the navbar on the play pages', () => {
    expect(navShown('/play/gridshot')).toBe(false);
    expect(navShown('/player')).toBe(true);
  });

  it('hides the footer on the play, check and dev pages', () => {
    for (const p of ['/play/flicks', '/play/custom/x', '/check', '/dev/still/gridshot']) expect(footerShown(p), p).toBe(false);
    for (const p of ['/', '/finder', '/privacy', '/account', '/u/demo', '/leaderboards']) expect(footerShown(p), p).toBe(true);
  });

  it('lists the five tools in order', () => {
    expect(TOOL_LINKS.map((l) => l.label)).toEqual(['finder', 'custom', 'funbox', 'rooms', 'convert']);
    expect(TOOL_LINKS.map((l) => l.href)).toEqual(['/finder', '/custom', '/funbox', '/rooms', '/convert']);
  });

  it('marks the tools menu active on a tool page and the pages under it', () => {
    expect(toolsActive('/finder')).toBe(true);
    expect(toolsActive('/custom/abc')).toBe(true);
    expect(toolsActive('/')).toBe(false);
    expect(toolsActive('/history')).toBe(false);
  });
});
