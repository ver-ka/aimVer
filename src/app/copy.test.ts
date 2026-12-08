import { describe, expect, it } from 'vitest';
import { GAMES } from '../sens/games';
import { DRILL_IDS } from '../sim/types';
import { DARK_THEMES, LIGHT_THEMES, themeLabel } from './mode';
import { CAPITALISED, DRILL_NAME, drillName, FIXED_WORDS, gameLabel, labelCaseOk, PLATFORM_LABEL, PROPER_NOUNS, PROVIDER_LABEL, startsCapital, UNIT_WORDS } from './copy';

describe('copy', () => {
  it('labels', () => {
    expect(PROVIDER_LABEL).toEqual({ discord: 'Discord', google: 'Google', x: 'X' });
    expect(PLATFORM_LABEL).toEqual({ x: 'X', twitch: 'Twitch', youtube: 'YouTube', discord: 'Discord', tiktok: 'TikTok', kovaaks: "KovaaK's", website: 'Website' });
    for (const g of GAMES) expect(PROPER_NOUNS).toContain(g.name);
    expect(PROPER_NOUNS).toContain("KovaaK's");
    expect(PROPER_NOUNS).not.toContain('website');
  });

  it('labelCaseOk is sentence case', () => {
    for (const t of ['Start method', 'Shoot to start', '3, 2, 1', 'Gridshot', 'Best in Gridshot', 'Average of 10', 'aimVer dark', 'Sign in with Discord', '30 s', 'cm/360', 'Counter-Strike 2 · 800 dpi', 'R', 'sign in with Discord', "KovaaK's", 'aimver'])
      expect(labelCaseOk(t), t).toBe(true);
    for (const t of ['Start Method', 'START', 'Sign In', 'AimVer', 'Leaderboard Best', 'shoot To start', 'AIMVER']) expect(labelCaseOk(t), t).toBe(false);
    expect(labelCaseOk('St Lucia')).toBe(false);
    expect(labelCaseOk('Visit St Lucia', ['St Lucia'])).toBe(true);
  });

  it('startsCapital', () => {
    for (const t of ['Restart', '15', 'cm/360', 'aimVer light', '#3', 'ms', 'Gridshot']) expect(startsCapital(t), t).toBe(true);
    for (const t of ['restart', 'history', 'xylophone', '']) expect(startsCapital(t), t).toBe(false);
    expect(startsCapital('st lucia')).toBe(false);
    expect(startsCapital('st lucia', ['st lucia'])).toBe(true);
  });

  it('the allowlist', () => {
    for (const d of DRILL_IDS) {
      expect(CAPITALISED).toContain(DRILL_NAME[d]);
      expect(drillName(d)).toBe(DRILL_NAME[d]);
    }
    expect(Object.keys(DRILL_NAME).sort()).toEqual([...DRILL_IDS].sort());
    expect(DRILL_NAME).toEqual({ gridshot: 'Gridshot', flicks: 'Flicks', precision: 'Precision', tracking: 'Tracking', clusters: 'Clusters' });
    for (const t of [...DARK_THEMES, ...LIGHT_THEMES]) expect(CAPITALISED).toContain(themeLabel(t));
    expect(FIXED_WORDS).toEqual(['aimVer', 'Firefox', 'FPS']);
    expect(UNIT_WORDS).toEqual(['ms', 's', 'cm/360', 'dpi', 'bits/s', 'kills', 'x']);
    for (const w of FIXED_WORDS) expect(CAPITALISED).toContain(w);
    for (const n of PROPER_NOUNS) expect(CAPITALISED).toContain(n);
    const lens = CAPITALISED.map((w) => w.length);
    expect(lens).toEqual([...lens].sort((x, y) => y - x));
  });

  it('gameLabel', () => {
    expect(gameLabel(null)).toBe('No game');
    expect(gameLabel(GAMES[0].id)).toBe(GAMES[0].name);
    expect(gameLabel('nope')).toBe('No game');
  });
});
