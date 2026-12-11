import { describe, expect, it } from 'vitest';
import { PACKS, TIER_MONTHS, daysLeft, isActive, stackGrants, supporterTier } from './supporter';
import { SUPPORTER_CASES } from './supporterCases';

describe('stackGrants', () => {
  for (const c of SUPPORTER_CASES) {
    it(c.name, () => {
      expect(stackGrants(c.grants)).toEqual(c.want);
    });
  }

  it('does not reorder the list it is given', () => {
    const grants = [
      { createdAt: '2027-01-05T00:00:00.000Z', days: 30, months: 1, revoked: false },
      { createdAt: '2027-01-01T00:00:00.000Z', days: 30, months: 1, revoked: false },
    ];
    stackGrants(grants);
    expect(grants.map((x) => x.createdAt)).toEqual(['2027-01-05T00:00:00.000Z', '2027-01-01T00:00:00.000Z']);
  });
});

describe('supporterTier', () => {
  it('is 1, 2 and 3 from 1, 6 and 24 months ever', () => {
    expect(TIER_MONTHS).toEqual([1, 6, 24]);
    const cases: [number, number][] = [[0, 0], [1, 1], [5, 1], [6, 2], [23, 2], [24, 3], [120, 3]];
    for (const [months, tier] of cases) expect(supporterTier(months), String(months)).toBe(tier);
  });
});

describe('isActive', () => {
  const now = new Date('2027-01-01T00:00:00.000Z');
  it('is true only before until', () => {
    expect(isActive(null, now)).toBe(false);
    expect(isActive('2026-12-31T23:59:59.000Z', now)).toBe(false);
    expect(isActive('2027-01-01T00:00:00.000Z', now)).toBe(false);
    expect(isActive('2027-01-01T00:00:01.000Z', now)).toBe(true);
  });
});

describe('daysLeft', () => {
  const now = new Date('2027-01-01T00:00:00.000Z');
  it('counts whole days, rounding up, and 0 once lapsed', () => {
    expect(daysLeft(null, now)).toBe(0);
    expect(daysLeft('2026-12-25T00:00:00.000Z', now)).toBe(0);
    expect(daysLeft('2027-01-01T00:00:00.000Z', now)).toBe(0);
    expect(daysLeft('2027-01-01T00:00:01.000Z', now)).toBe(1);
    expect(daysLeft('2027-01-02T00:00:00.000Z', now)).toBe(1);
    expect(daysLeft('2027-01-02T00:00:01.000Z', now)).toBe(2);
    expect(daysLeft('2027-02-05T00:00:00.000Z', now)).toBe(35);
  });
});

describe('PACKS', () => {
  it('are the three packs at 30 days a month', () => {
    expect(PACKS).toEqual([
      { id: '1m', days: 30, months: 1, usd: 2.99 },
      { id: '3m', days: 90, months: 3, usd: 7.99 },
      { id: '12m', days: 360, months: 12, usd: 24.99 },
    ]);
    for (const p of PACKS) expect(p.days).toBe(p.months * 30);
  });
});
