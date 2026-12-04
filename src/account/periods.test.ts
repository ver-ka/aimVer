import { describe, expect, it } from 'vitest';
import { parsePeriod, periodStart, PERIOD_LABEL, utcDay } from './periods';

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
  it('parses periods, defaulting to all', () => {
    expect(parsePeriod('week')).toBe('week');
    expect(parsePeriod('today')).toBe('today');
    expect(parsePeriod('x')).toBe('all');
    expect(parsePeriod(null)).toBe('all');
    expect(PERIOD_LABEL.week).toBe('this week');
  });
  it('utcDay formats ms and ISO in UTC', () => {
    expect(utcDay('2026-12-04T23:59:59.999Z')).toBe('2026-12-04');
    expect(utcDay(Date.UTC(2026, 0, 1))).toBe('2026-01-01');
    expect(utcDay('2026-12-04T23:30:00-05:00')).toBe('2026-12-05');
  });
});
