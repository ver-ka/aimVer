import { describe, expect, it } from 'vitest';
import { labelCaseOk } from '../app/copy';
import { BADGES, badgeDef, isBadgeId, shownBadge, sortBadges, type BadgeId } from './badges';

const RARITY = ['dev', 'supporter', 'first', 'perfect', 'podium', 'beta'];

const NAMES: Record<string, string> = {
  dev: 'dev',
  beta: 'beta tester',
  supporter: 'supporter',
  first: '#1',
  podium: 'season podium',
  perfect: 'perfect',
};

describe('BADGES', () => {
  it('is the 6 prestige badges in rarity order', () => {
    const ids = BADGES.map((b) => b.id);
    expect(ids).toEqual(RARITY);
    expect(new Set(ids).size).toBe(6);
    for (const id of ids) expect(id).toMatch(/^[a-z0-9-]+$/);
  });

  it("names are the spec's", () => {
    for (const b of BADGES) expect(b.name).toBe(NAMES[b.id]);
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
    expect(badgeDef('first').about).toBe('on an all-time board');
    expect(badgeDef('supporter').about).toBe('helped keep aimVer running');
    expect(badgeDef('perfect').about).toBe('100% accuracy and over 90% consistency in a 60 s gridshot or precision run');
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
    const xs: { id: BadgeId; n: number }[] = [{ id: 'beta', n: 1 }, { id: 'dev', n: 2 }, { id: 'podium', n: 3 }];
    expect(sortBadges(xs).map((x) => x.id)).toEqual(['dev', 'podium', 'beta']);
    expect(xs.map((x) => x.id)).toEqual(['beta', 'dev', 'podium']);
  });
});

describe('shownBadge', () => {
  it('the choice when earned, else null (never the rarest)', () => {
    expect(shownBadge(null, [])).toBeNull();
    expect(shownBadge(null, ['beta', 'first'])).toBeNull();
    expect(shownBadge('first', ['beta', 'first'])).toBe('first');
    expect(shownBadge('beta', ['beta', 'first'])).toBe('beta');
    expect(shownBadge('dev', ['beta'])).toBeNull();
    expect(shownBadge('nope', ['podium'])).toBeNull();
    expect(shownBadge('dev', [])).toBeNull();
  });
});
