import { describe, expect, it } from 'vitest';
import { labelCaseOk } from '../app/copy';
import { BADGES, badgeDef, isBadgeId, shownBadge, sortBadges, type BadgeId } from './badges';

const RARITY = [
  'dev', 'supporter', 'first', 'perfect', 'podium', 'time-100h', 'runs-10000', 'streak-30', 'top10',
  'time-50h', 'runs-1000', 'all-rounder', 'streak-7', 'time-10h', 'beta', 'runs-100', 'time-1h',
];

const NAMES: Record<string, string> = {
  dev: 'dev',
  beta: 'beta tester',
  supporter: 'early supporter',
  first: '#1',
  top10: 'top 10',
  podium: 'season podium',
  perfect: 'perfect',
  'time-1h': '1 h',
  'time-10h': '10 h',
  'time-50h': '50 h',
  'time-100h': '100 h',
  'runs-100': '100 runs',
  'runs-1000': '1,000 runs',
  'runs-10000': '10,000 runs',
  'streak-7': '7-day streak',
  'streak-30': '30-day streak',
  'all-rounder': 'all-rounder',
};

describe('BADGES', () => {
  it("is the spec's 17 in rarity order", () => {
    const ids = BADGES.map((b) => b.id);
    expect(ids).toEqual(RARITY);
    expect(new Set(ids).size).toBe(17);
    for (const id of ids) expect(id).toMatch(/^[a-z0-9-]+$/);
  });

  it("names are the spec's", () => {
    for (const b of BADGES) expect(b.name).toBe(NAMES[b.id]);
  });

  it('tiers are the numbers drawn beside a tier, null otherwise', () => {
    const tiers = Object.fromEntries(BADGES.map((b) => [b.id, b.tier]));
    expect(tiers).toEqual({
      dev: null, supporter: null, first: null, perfect: null, podium: null, top10: null, 'all-rounder': null, beta: null,
      'time-1h': '1', 'time-10h': '10', 'time-50h': '50', 'time-100h': '100',
      'runs-100': '100', 'runs-1000': '1k', 'runs-10000': '10k', 'streak-7': '7', 'streak-30': '30',
    });
  });

  it('a tip line never restates the name above it', () => {
    for (const b of BADGES) expect(b.about.startsWith(b.name), b.id).toBe(false);
  });

  it('copy is lowercase labels', () => {
    for (const b of BADGES) {
      for (const text of [b.name, b.about]) {
        expect(labelCaseOk(text), text).toBe(true);
        expect(text.replace(/\d\.\d/g, ''), text).not.toMatch(/[.!?;]/);
      }
    }
    expect(badgeDef('dev').about).toBe('made aimVer');
    expect(badgeDef('runs-10000').about).toBe('ranked runs played');
    expect(badgeDef('time-50h').about).toBe('played in ranked runs');
    expect(badgeDef('first').about).toBe('on an all-time board');
    expect(badgeDef('top10').about).toBe('on an all-time board');
    expect(badgeDef('streak-30').about).toBe('ranked runs 30 days in a row');
  });
});

describe('isBadgeId', () => {
  it('takes the list only', () => {
    for (const b of BADGES) expect(isBadgeId(b.id)).toBe(true);
    for (const v of [null, undefined, '', 'Dev', 'dialed-in', 'toString', 'constructor', 7, {}]) expect(isBadgeId(v)).toBe(false);
  });
});

describe('sortBadges', () => {
  it('puts any list in rarity order without changing it', () => {
    const xs: { id: BadgeId; n: number }[] = [{ id: 'time-1h', n: 1 }, { id: 'dev', n: 2 }, { id: 'top10', n: 3 }];
    expect(sortBadges(xs).map((x) => x.id)).toEqual(['dev', 'top10', 'time-1h']);
    expect(xs.map((x) => x.id)).toEqual(['time-1h', 'dev', 'top10']);
  });
});

describe('shownBadge', () => {
  it('the choice when earned, else the rarest earned, else null', () => {
    expect(shownBadge(null, [])).toBeNull();
    expect(shownBadge(null, ['beta', 'first'])).toBe('first');
    expect(shownBadge('beta', ['beta', 'first'])).toBe('beta');
    expect(shownBadge('dev', ['beta'])).toBe('beta');
    expect(shownBadge('nope', ['time-1h'])).toBe('time-1h');
    expect(shownBadge('dev', [])).toBeNull();
  });
});
