import { describe, expect, it } from 'vitest';
import { GAMES } from '../sens/games';
import { DRILL_IDS } from '../sim/types';
import { DRILL_NAME, drillName, gameLabel, labelCaseOk, PLATFORM_LABEL, PROPER_NOUNS, PROVIDER_LABEL } from './copy';

describe('copy', () => {
  it('labels', () => {
    expect(PROVIDER_LABEL).toEqual({ discord: 'Discord', google: 'Google', x: 'X' });
    expect(PLATFORM_LABEL).toEqual({ x: 'X', twitch: 'Twitch', youtube: 'YouTube', discord: 'Discord', tiktok: 'TikTok', kovaaks: "KovaaK's", website: 'website' });
    for (const g of GAMES) expect(PROPER_NOUNS).toContain(g.name);
    expect(PROPER_NOUNS).toContain("KovaaK's");
    expect(PROPER_NOUNS).toContain('aimVer');
    expect(PROPER_NOUNS).not.toContain('website');
    const lens = PROPER_NOUNS.map((w) => w.length);
    expect(lens).toEqual([...lens].sort((x, y) => y - x));
  });

  it('labelCaseOk accepts names and lowercase', () => {
    for (const t of ['start method', 'shoot to start', '3, 2, 1', 'gridshot', 'best in gridshot', 'aimVer dark', 'sign in with Discord', '30 s', 'cm/360', 'Counter-Strike 2 · 800 dpi', "KovaaK's", 'X', 'aimver', 'aimVer'])
      expect(labelCaseOk(t), t).toBe(true);
  });

  it('labelCaseOk refuses other capitals', () => {
    for (const t of ['Start method', 'Shoot to start', 'Gridshot', 'Best in gridshot', 'Sign in with Discord', 'Home', 'R', 'XP', 'FPS counter', 'Leaderboard', 'AimVer', 'AIMVER', 'shoot To start'])
      expect(labelCaseOk(t), t).toBe(false);
    expect(labelCaseOk('St Lucia')).toBe(false);
    expect(labelCaseOk('visit St Lucia', ['St Lucia'])).toBe(true);
  });

  it('drill names', () => {
    expect(Object.keys(DRILL_NAME).sort()).toEqual([...DRILL_IDS].sort());
    // The classic drills are named by their ids; the switch drills in words.
    const named: Record<string, string> = { switchtrack: 'switch tracking', switchflick: 'switch flicking' };
    for (const d of DRILL_IDS) {
      expect(drillName(d)).toBe(named[d] ?? d);
      expect(labelCaseOk(drillName(d)), d).toBe(true);
    }
  });

  it('gameLabel', () => {
    expect(gameLabel(null)).toBe('no game');
    expect(gameLabel(GAMES[0].id)).toBe(GAMES[0].name);
    expect(gameLabel('nope')).toBe('no game');
  });
});
