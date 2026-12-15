import { describe, expect, it } from 'vitest';
import { labelCaseOk } from '../copy';
import { calendarMonth, calendarMarks, dailyHref, dateLabel, dayOf, monthLabel, monthOfDay, msToDayEnd, shiftMonth } from './logic';

describe('msToDayEnd', () => {
  it('the ms from now to the eastern midnight that ends the date; zero or less once past; null for a bad date', () => {
    const end = Date.parse('2026-12-05T05:00:00Z');
    expect(msToDayEnd('2026-12-04', end - 1500)).toBe(1500);
    expect(msToDayEnd('2026-12-04', end)).toBe(0);
    expect(msToDayEnd('2026-12-04', end + 60_000)).toBe(-60_000);
    expect(msToDayEnd('2026-12-31', Date.parse('2026-12-31T23:00:00Z'))).toBe(6 * 3600e3);
    expect(msToDayEnd('2026-12-14', Date.parse('2026-12-14T23:00:00Z'))).toBe(6 * 3600e3);
    expect(msToDayEnd('nope', end)).toBeNull();
  });
});

describe('msToDayEnd at the eastern turn', () => {
  it('10 pm eastern is not over; 00:00 eastern is', () => {
    expect(msToDayEnd('2026-12-14', Date.parse('2026-12-15T03:00:00Z'))!).toBeGreaterThan(0);
    expect(msToDayEnd('2026-12-14', Date.parse('2026-12-15T05:00:00Z'))!).toBeLessThanOrEqual(0);
  });
});

describe('dayOf', () => {
  it('is today when absent', () => {
    expect(dayOf(null, 12)).toBe(12);
  });
  it('takes a whole number from 1 to today, as written', () => {
    expect(dayOf('12', 12)).toBe(12);
    expect(dayOf('1', 12)).toBe(1);
    expect(dayOf('7', 12)).toBe(7);
  });
  it('is null (not found) for 0, a leading zero, a day past today, a fraction or junk', () => {
    for (const q of ['0', '012', '13', '1.5', '', '-3', '+4', 'x', '1e1', '99999999999999999999']) expect(dayOf(q, 12), q).toBeNull();
  });
});

describe('dailyHref', () => {
  it('is /daily for today on page 1, else names the day and the page', () => {
    expect(dailyHref(12, 12)).toBe('/daily');
    expect(dailyHref(11, 12)).toBe('/daily?day=11');
    expect(dailyHref(12, 12, 2)).toBe('/daily?day=12&page=2');
    expect(dailyHref(4, 12, 3)).toBe('/daily?day=4&page=3');
    expect(dailyHref(4, 12, 1)).toBe('/daily?day=4');
  });
});

describe('the calendar', () => {
  // day 1 is 2026-11-01; today is daily #39 (2026-12-09)
  const EPOCH = '2026-11-01';
  it('lays a month out in weeks from monday, the days before day 1 and after today without a number', () => {
    const m = calendarMonth('2026-12', EPOCH, 39);
    // 2026-12-01 is a tuesday: one blank first
    expect(m.weeks[0][0]).toBeNull();
    expect(m.weeks[0][1]).toEqual({ date: '2026-12-01', dom: 1, day: 31 });
    const cells = m.weeks.flat().filter((c) => c !== null);
    expect(cells).toHaveLength(31);
    expect(cells.find((c) => c!.date === '2026-12-09')!.day).toBe(39);
    expect(cells.find((c) => c!.date === '2026-12-10')!.day).toBeNull();
    for (const w of m.weeks) expect(w).toHaveLength(7);
    const nov = calendarMonth('2026-11', EPOCH, 39).weeks.flat().filter((c) => c !== null);
    expect(nov[0]).toEqual({ date: '2026-11-01', dom: 1, day: 1 });
  });
  it('pages between the epoch\'s month and today\'s, no further', () => {
    expect(shiftMonth('2026-12', -1, EPOCH, 39)).toBe('2026-11');
    expect(shiftMonth('2026-11', -1, EPOCH, 39)).toBeNull();
    expect(shiftMonth('2026-12', 1, EPOCH, 39)).toBeNull();
    expect(shiftMonth('2026-11', 1, EPOCH, 39)).toBe('2026-12');
    expect(shiftMonth('2027-01', -1, '2026-11-01', 80)).toBe('2026-12');
  });
  it('knows a day\'s month, and names it', () => {
    expect(monthOfDay(39, EPOCH)).toBe('2026-12');
    expect(monthOfDay(30, EPOCH)).toBe('2026-11');
    expect(monthLabel('2026-12')).toBe('dec 2026');
    expect(dateLabel('2026-12-09')).toBe('dec 9');
    expect(dateLabel('2027-01-31')).toBe('jan 31');
  });
  it('marks each played day with its rank, or as played when off the board', () => {
    const marks = calendarMarks([
      { day: 3, rank: 2, total: 40 },
      { day: 5, rank: null, total: null },
    ]);
    expect(marks.get(3)).toEqual({ text: '#2', label: 'rank 2 of 40', podium: 2 });
    expect(marks.get(5)).toEqual({ text: null, label: 'played', podium: null });
    expect(marks.get(4)).toBeUndefined();
    for (const m of marks.values()) {
      if (m.text !== null) expect(labelCaseOk(m.text)).toBe(true);
      expect(labelCaseOk(m.label)).toBe(true);
    }
  });
});
