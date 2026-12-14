import { describe, expect, it } from 'vitest';
import { ATTACK_KINDS } from '../../sim';
import { activeText, feedAdd, feedLines, incomingText, modesShown, newOuts, powerLabel, FEED_MS } from './arcadeBand';

const handle = (slot: number) => ['me', 'sam', 'jo'][slot] ?? 'player';

describe('incomingText', () => {
  it('reads handle, kind·level and the seconds left to one decimal, never below 0', () => {
    const q = [
      { from: 1, seq: 1, kind: 'tiny' as const, level: 2 as const, sentMs: 0, landAt: 12100 },
      { from: 2, seq: 1, kind: 'rush' as const, level: 1 as const, sentMs: 0, landAt: 9000 },
    ];
    expect(incomingText(q, handle, 10000)).toEqual(['sam tiny·2 2.1', 'jo rush·1 0.0']);
  });
});

describe('activeText', () => {
  it('lists only kinds whose window is still ahead (a stale end stays after a knockout)', () => {
    const until = new Float64Array(ATTACK_KINDS.length);
    until[ATTACK_KINDS.indexOf('fog')] = 11400;
    until[ATTACK_KINDS.indexOf('tiny')] = 9000;
    expect(activeText(until, 10000)).toEqual(['fog 1.4']);
    expect(activeText(until, 12000)).toEqual([]);
  });
});

describe('the knockout feed', () => {
  it('announces each opponent once and never me', () => {
    const seen = new Set<string>();
    expect(newOuts(seen, ['a', 'b', 'me'], 'me')).toEqual(['a', 'b']);
    expect(newOuts(seen, ['a', 'b', 'c', 'me'], 'me')).toEqual(['c']);
    expect(newOuts(seen, ['a'], 'me')).toEqual([]);
  });

  it('keeps two lines, newest first, each for FEED_MS', () => {
    let feed = feedAdd([], 'a is out', 0);
    feed = feedAdd(feed, 'b is out', 500);
    feed = feedAdd(feed, 'c is out', 900);
    expect(feedLines(feed, 1000)).toEqual(['c is out', 'b is out']);
    expect(feedLines(feed, 500 + FEED_MS)).toEqual(['c is out']);
    expect(feedLines(feed, 900 + FEED_MS)).toEqual([]);
  });
});

describe('modesShown / powerLabel', () => {
  it('hides the modes at a roster of 2', () => {
    expect(modesShown(2)).toBe(false);
    expect(modesShown(3)).toBe(true);
  });
  it('names every power-up in lowercase', () => {
    expect(powerLabel('shield')).toBe('shield');
    expect(powerLabel('double')).toBe('double');
    expect(powerLabel('big')).toBe('big targets');
  });
});
