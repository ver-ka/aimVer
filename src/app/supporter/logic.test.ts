import { describe, expect, it } from 'vitest';
import { PACKS } from '../../account/supporter';
import { labelCaseOk } from '../copy';
import { packName, packPrice, statusLine, supporterDate } from './logic';

const NOW = new Date('2026-12-10T12:00:00.000Z');
const DAY = 86_400_000;
const at = (ms: number) => new Date(NOW.getTime() + ms).toISOString();

describe('statusLine', () => {
  it('none: never a supporter', () => {
    expect(statusLine(null, 0, NOW)).toEqual({ kind: 'none', text: '' });
  });

  it('active: the end date and the days left', () => {
    expect(statusLine(at(10 * DAY), 1, NOW)).toEqual({ kind: 'active', text: 'supporter until 20 dec (10 days)' });
    expect(statusLine(at(6 * DAY), 1, NOW)).toEqual({ kind: 'active', text: 'supporter until 16 dec (6 days)' });
  });

  it("active: the year only when it is not now's year", () => {
    expect(statusLine('2027-01-14T12:00:00.000Z', 3, NOW)).toEqual({ kind: 'active', text: 'supporter until 14 jan 2027 (35 days)' });
    expect(statusLine('2026-01-14T12:00:00.000Z', 3, new Date('2025-12-10T12:00:00.000Z')).text).toBe('supporter until 14 jan 2026 (35 days)');
    expect(statusLine('2026-01-14T12:00:00.000Z', 3, new Date('2026-01-01T12:00:00.000Z')).text).toBe('supporter until 14 jan (13 days)');
  });

  it('ending: 5 days or fewer left', () => {
    expect(statusLine(at(5 * DAY), 1, NOW)).toEqual({ kind: 'ending', text: 'supporter ends in 5 days' });
    expect(statusLine(at(3 * DAY), 1, NOW)).toEqual({ kind: 'ending', text: 'supporter ends in 3 days' });
    expect(statusLine(at(2 * DAY + 1), 1, NOW)).toEqual({ kind: 'ending', text: 'supporter ends in 3 days' });
  });

  it('ending: one day, singular', () => {
    expect(statusLine(at(DAY), 1, NOW)).toEqual({ kind: 'ending', text: 'supporter ends in 1 day' });
    expect(statusLine(at(2 * 3_600_000), 1, NOW)).toEqual({ kind: 'ending', text: 'supporter ends in 1 day' });
    expect(statusLine(at(1), 1, NOW)).toEqual({ kind: 'ending', text: 'supporter ends in 1 day' });
  });

  it('lapsed: the day it ended, choices kept', () => {
    expect(statusLine('2026-12-02T08:00:00.000Z', 1, NOW)).toEqual({ kind: 'lapsed', text: 'your supporter time ended on 2 dec — your choices are kept' });
    expect(statusLine(at(0), 1, NOW)).toEqual({ kind: 'lapsed', text: 'your supporter time ended on 10 dec — your choices are kept' });
    expect(statusLine('2025-01-02T08:00:00.000Z', 1, NOW).text).toBe('your supporter time ended on 2 jan 2025 — your choices are kept');
  });

  it('years are compared in Eastern time', () => {
    // 03:00Z on 1 Jan 2027 is still 31 Dec 2026 in Eastern: the same year as `now`.
    const nye = new Date('2027-01-01T03:00:00.000Z');
    expect(supporterDate('2027-01-01T03:00:00.000Z', nye)).toBe('31 dec');
    expect(supporterDate('2027-01-01T03:00:00.000Z', new Date('2027-06-01T12:00:00.000Z'))).toBe('31 dec 2026');
  });

  it('dates are Eastern days', () => {
    // 23:30Z is 6:30 pm Eastern: still the 20th
    expect(statusLine('2026-12-20T23:30:00.000Z', 1, NOW).text).toBe('supporter until 20 dec (11 days)');
    expect(supporterDate('2026-03-01T05:00:00.000Z', NOW)).toBe('1 mar');
    expect(supporterDate('2026-03-01T04:59:59.999Z', NOW)).toBe('28 feb');
    expect(supporterDate('2026-02-28T23:59:59.999Z', NOW)).toBe('28 feb');
  });

  it('every line is lowercase label copy', () => {
    const lines = [null, at(10 * DAY), at(3 * DAY), at(DAY), '2026-12-02T08:00:00.000Z', '2027-01-14T00:00:00.000Z'].map((u) => statusLine(u, 1, NOW).text);
    for (const t of lines.filter((l) => l !== '')) {
      expect(labelCaseOk(t), t).toBe(true);
      expect(t, t).not.toMatch(/\.(?!\d)|!|\?|;/);
    }
  });
});

describe('packs as shown', () => {
  it('names and prices', () => {
    expect(PACKS.map(packName)).toEqual(['1 month', '3 months', '12 months']);
    expect(PACKS.map(packPrice)).toEqual(['$2.99', '$7.99', '$24.99']);
  });
});
