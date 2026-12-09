import { describe, expect, it } from 'vitest';
import { createStreak } from './streak';

describe('createStreak', () => {
  it('counts hits since the last miss, from the running hits and shots', () => {
    const s = createStreak();
    expect(s.streak).toBe(0);
    expect(s.see(0, 0)).toBe(false);
    expect(s.see(1, 1)).toBe(true);
    expect(s.streak).toBe(1);
    expect(s.see(1, 1)).toBe(false); // nothing new
    expect(s.see(3, 3)).toBe(true); // two hits in one frame
    expect(s.streak).toBe(3);
    expect(s.see(3, 4)).toBe(true); // a miss (or an expired target)
    expect(s.streak).toBe(0);
    expect(s.see(4, 5)).toBe(true);
    expect(s.streak).toBe(1);
  });

  it('a miss and a hit seen in the same frame: the streak starts again at the hit', () => {
    const s = createStreak();
    s.see(5, 5);
    expect(s.see(6, 7)).toBe(true);
    expect(s.streak).toBe(0);
  });

  it('reset starts again from nothing', () => {
    const s = createStreak();
    s.see(4, 4);
    s.reset();
    expect(s.streak).toBe(0);
    expect(s.see(1, 1)).toBe(true);
    expect(s.streak).toBe(1);
  });
});
