import { describe, expect, it } from 'vitest';
import { labelCaseOk } from '../app/copy';
import { addDays, dailyFor } from './def';
import { dailyNote } from './label';

describe('dailyNote', () => {
  it('names the drill, length and twist; clusters reads its kills', () => {
    expect(dailyNote({ drill: 'gridshot', durationMs: 30000, twist: 'shrinking' })).toBe('gridshot · 30 s · shrinking targets');
    expect(dailyNote({ drill: 'clusters', durationMs: 120000, twist: 'mirrored' })).toBe('clusters · 150 kills · mirrored aim');
  });

  it('every note passes labelCaseOk', () => {
    for (let i = 0; i < 60; i++) {
      const note = dailyNote(dailyFor(addDays('2026-12-01', i)!, '2026-12-01')!);
      expect(labelCaseOk(note), note).toBe(true);
      expect(note).not.toMatch(/[.!?;]/);
    }
  });
});
