import { describe, expect, it } from 'vitest';
import { GAMES } from '../sens/games';
import { gameLabel, labelCaseOk, PLATFORM_LABEL, PROPER_NOUNS, PROVIDER_LABEL } from './copy';

describe('copy', () => {
  it('labels', () => {
    expect(PROVIDER_LABEL).toEqual({ discord: 'Discord', google: 'Google', x: 'X' });
    expect(PLATFORM_LABEL).toEqual({ x: 'X', twitch: 'Twitch', youtube: 'YouTube', discord: 'Discord', tiktok: 'TikTok', kovaaks: "KovaaK's", website: 'website' });
    for (const g of GAMES) expect(PROPER_NOUNS).toContain(g.name);
    expect(PROPER_NOUNS).toContain("KovaaK's");
    expect(PROPER_NOUNS).not.toContain('website');
  });

  it('labelCaseOk accepts names and lowercase', () => {
    for (const t of ['sign in with Discord', 'Valorant 0.312', "KovaaK's", 'X', 'Counter-Strike 2 · 800 dpi', 'aimver', 'aimVer']) expect(labelCaseOk(t), t).toBe(true);
  });

  it('labelCaseOk refuses other capitals', () => {
    for (const t of ['Home', 'Sign out', 'XP', 'Leaderboard', 'AimVer', 'AIMVER']) expect(labelCaseOk(t), t).toBe(false);
    expect(labelCaseOk('St Lucia')).toBe(false);
    expect(labelCaseOk('St Lucia', ['St Lucia'])).toBe(true);
  });

  it('gameLabel', () => {
    expect(gameLabel(null)).toBe('none');
    expect(gameLabel(GAMES[0].id)).toBe(GAMES[0].name);
    expect(gameLabel('nope')).toBe('none');
  });
});
