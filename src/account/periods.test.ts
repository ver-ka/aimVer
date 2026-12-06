import { describe, expect, it } from 'vitest';
import { finishedSeasons, isSeason, parsePeriod, periodStart, PERIOD_LABEL, PERIODS, seasonLabel, seasonWindow, utcDay } from './periods';

describe('periods', () => {
  it('week starts Monday 00:00 UTC', () => {
    expect(periodStart('week', new Date('2026-12-06T23:59:59.999Z'))).toBe('2026-11-30T00:00:00.000Z');
    expect(periodStart('week', new Date('2026-12-07T00:00:00.000Z'))).toBe('2026-12-07T00:00:00.000Z');
    expect(periodStart('week', new Date('2026-12-07T23:00:00Z'))).toBe('2026-12-07T00:00:00.000Z');
    expect(periodStart('week', new Date('2026-12-02T10:00:00Z'))).toBe('2026-11-30T00:00:00.000Z');
  });
  it('today starts 00:00 UTC; all has no start', () => {
    expect(periodStart('today', new Date('2026-12-04T13:05:00Z'))).toBe('2026-12-04T00:00:00.000Z');
    expect(periodStart('all', new Date('2026-12-04T13:05:00Z'))).toBeNull();
  });
  it('month starts 00:00 UTC on the 1st', () => {
    expect(periodStart('month', new Date('2026-12-31T23:59:59.999Z'))).toBe('2026-12-01T00:00:00.000Z');
    expect(periodStart('month', new Date('2027-01-01T00:00:00.000Z'))).toBe('2027-01-01T00:00:00.000Z');
  });
  it('parses periods, defaulting to all', () => {
    expect(parsePeriod('week')).toBe('week');
    expect(parsePeriod('today')).toBe('today');
    expect(parsePeriod('month')).toBe('month');
    expect(parsePeriod('x')).toBe('all');
    expect(parsePeriod(null)).toBe('all');
    expect(PERIOD_LABEL.week).toBe('this week');
    expect(PERIOD_LABEL.month).toBe('this month');
    expect(PERIODS).toEqual(['all', 'month', 'week', 'today']);
  });
  it('utcDay formats ms and ISO in UTC', () => {
    expect(utcDay('2026-12-04T23:59:59.999Z')).toBe('2026-12-04');
    expect(utcDay(Date.UTC(2026, 0, 1))).toBe('2026-01-01');
    expect(utcDay('2026-12-04T23:30:00-05:00')).toBe('2026-12-05');
  });
});

describe('seasons', () => {
  it('finishedSeasons: the months from 2026-12 that have ended, newest first', () => {
    expect(finishedSeasons(new Date('2026-12-31T23:59:59.999Z'))).toEqual([]);
    expect(finishedSeasons(new Date('2027-01-01T00:00:00.000Z'))).toEqual(['2026-12']);
    expect(finishedSeasons(new Date('2027-03-15T00:00:00Z'))).toEqual(['2027-02', '2027-01', '2026-12']);
    expect(finishedSeasons(new Date('2026-06-01'))).toEqual([]);
  });
  it('seasonWindow: [00:00 UTC on the 1st, the next 1st)', () => {
    expect(seasonWindow('2026-12')).toEqual({ since: '2026-12-01T00:00:00.000Z', until: '2027-01-01T00:00:00.000Z' });
  });
  it('seasonLabel: month and year', () => {
    expect(seasonLabel('2026-12')).toBe('dec 2026');
    expect(seasonLabel('2027-01')).toBe('jan 2027');
  });
});

describe('isSeason', () => {
  it('yyyy-mm, a real month, from the first season on; with now, one that has ended', () => {
    for (const ok of ['2026-12', '2027-01', '2030-06']) expect(isSeason(ok)).toBe(true);
    for (const bad of ['2026-11', '2026-13', '2026-00', '2026-12-01', '2026-1', ' 2026-12', '', 'dec 2026', 'x', 2026, null, undefined, {}]) expect(isSeason(bad)).toBe(false);
    const now = new Date('2027-01-15T00:00:00Z');
    expect(isSeason('2026-12', now)).toBe(true);
    expect(isSeason('2027-01', now)).toBe(false);
    expect(isSeason('2027-02', now)).toBe(false);
    expect(isSeason('2026-12', new Date('2026-12-31T23:59:59.999Z'))).toBe(false);
    expect(isSeason('2026-12', new Date('2027-01-01T00:00:00.000Z'))).toBe(true);
  });
});
