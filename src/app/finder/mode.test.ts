import { describe, expect, it } from 'vitest';
import { DEFAULT_LENGTHS } from '../../finder';
import { parseFinderMode } from './mode';

describe('parseFinderMode', () => {
  it('takes shorter steps in test mode only', () => {
    expect(parseFinderMode('?e2e=1&wu=500&flicks=12&unscored=2&cd=200&seed=4', false)).toMatchObject({
      e2e: true,
      seed: 4,
      cd: 200,
      lengths: { warmupMs: 500, flicks: 12, unscored: 2 },
    });
    expect(parseFinderMode('?wu=500&flicks=12&unscored=2', false).lengths).toEqual(DEFAULT_LENGTHS);
    expect(parseFinderMode('?e2e=1&wu=500&flicks=12', true).lengths).toEqual(DEFAULT_LENGTHS);
  });

  it('keeps at least two scored flicks and ignores nonsense', () => {
    expect(parseFinderMode('?e2e=1&flicks=4&unscored=9', false).lengths).toMatchObject({ flicks: 4, unscored: 2 });
    expect(parseFinderMode('?e2e=1&flicks=3', false).lengths).toMatchObject({ flicks: 3, unscored: 1 });
    expect(parseFinderMode('?e2e=1&flicks=2.5&wu=-1&unscored=x', false).lengths).toEqual(DEFAULT_LENGTHS);
  });

  it('checks for a due turn check outside test mode; test mode pre-passes it unless tc=1', () => {
    expect(parseFinderMode('', false).turnCheck).toBe(true);
    expect(parseFinderMode('?tc=0', true).turnCheck).toBe(true);
    expect(parseFinderMode('?e2e=1', true).turnCheck).toBe(true);
    expect(parseFinderMode('?e2e=1', false).turnCheck).toBe(false);
    expect(parseFinderMode('?e2e=1&tc=0', false).turnCheck).toBe(false);
    expect(parseFinderMode('?e2e=1&tc=1', false).turnCheck).toBe(true);
  });
});
