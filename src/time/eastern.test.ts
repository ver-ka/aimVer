import { describe, expect, it } from 'vitest';
import { easternDay, easternMidnight, easternWeekday, isDate, nextEasternMidnight, ZONE } from './eastern';

const HOUR = 3600e3;

describe('eastern calendar', () => {
  it('zone is new york', () => {
    expect(ZONE).toBe('America/New_York');
  });
  it('easternDay turns at midnight in new york, winter and summer', () => {
    expect(easternDay('2026-12-15T04:59:59Z')).toBe('2026-12-14');
    expect(easternDay('2026-12-15T05:00:00Z')).toBe('2026-12-15');
    expect(easternDay('2027-07-01T03:59:59Z')).toBe('2027-06-30');
    expect(easternDay(Date.parse('2027-07-01T04:00:00Z'))).toBe('2027-07-01');
  });
  it('easternMidnight is the instant a day starts, EST or EDT', () => {
    expect(easternMidnight('2026-12-15')).toBe(Date.parse('2026-12-15T05:00:00Z'));
    expect(easternMidnight('2027-07-01')).toBe(Date.parse('2027-07-01T04:00:00Z'));
    expect(easternMidnight('nope')).toBeNaN();
  });
  it('days are 23 and 25 hours long across the changes', () => {
    expect(easternMidnight('2027-03-15') - easternMidnight('2027-03-14')).toBe(23 * HOUR);
    expect(easternMidnight('2027-11-08') - easternMidnight('2027-11-07')).toBe(25 * HOUR);
  });
  it('nextEasternMidnight is strictly after its instant', () => {
    expect(nextEasternMidnight(Date.parse('2026-12-14T23:00:00Z'))).toBe(Date.parse('2026-12-15T05:00:00Z'));
    expect(nextEasternMidnight(Date.parse('2026-12-15T05:00:00Z'))).toBe(Date.parse('2026-12-16T05:00:00Z'));
  });
  it('easternWeekday: monday 0 to sunday 6', () => {
    expect(easternWeekday(Date.parse('2026-12-15T04:00:00Z'))).toBe(0);
    expect(easternWeekday(Date.parse('2026-12-15T05:00:00Z'))).toBe(1);
    expect(easternWeekday(Date.parse('2026-12-14T04:59:59Z'))).toBe(6);
  });
  it('isDate: a real yyyy-mm-dd', () => {
    expect(isDate('2026-12-14')).toBe(true);
    expect(isDate('2028-02-29')).toBe(true);
    for (const bad of ['2026-02-30', '2026-13-01', '2026-1-01', '2026-12-14T00:00', '', 2026, null, undefined]) expect(isDate(bad)).toBe(false);
  });
});
