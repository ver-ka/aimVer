import { describe, expect, it } from 'vitest';
import { labelCaseOk } from '../app/copy';
import { addDays, dailyFor } from './def';
import { dailyLabel, dailyNote } from './label';

describe('dailyLabel', () => {
  it('names the number, drill, length and twist', () => {
    expect(dailyLabel({ number: 12, date: '2026-12-12', drill: 'gridshot', durationMs: 30000, twist: 'shrinking' })).toBe(
      'daily #12 · gridshot · 30 s · shrinking targets',
    );
    expect(dailyLabel({ number: 3, date: '2026-12-03', drill: 'clusters', durationMs: 120000, twist: 'mirrored' })).toBe(
      'daily #3 · clusters · 150 kills · mirrored aim',
    );
  });

  it('every label passes labelCaseOk', () => {
    for (let i = 0; i < 60; i++) {
      const label = dailyLabel(dailyFor(addDays('2026-12-01', i)!, '2026-12-01')!);
      expect(labelCaseOk(label), label).toBe(true);
      expect(label).not.toMatch(/[.!?;]/);
    }
  });
});

describe('dailyNote', () => {
  it('is the label without its number: drill, length and twist', () => {
    const d = { number: 12, date: '2026-12-12', drill: 'gridshot', durationMs: 30000, twist: 'shrinking' } as const;
    expect(dailyNote(d)).toBe('gridshot · 30 s · shrinking targets');
    expect(dailyLabel(d)).toBe(`daily #12 · ${dailyNote(d)}`);
  });
});
