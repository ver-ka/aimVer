import { describe, expect, it } from 'vitest';
import { mulberry32 } from '../sim';
import { chooseTarget, TARGET_MODES, type TargetContext, type TargetMode } from './targeting';

const ROSTER = ['a', 'me', 'c', 'd'];

/** Slot 1 of four; nobody out, no live data, no attacker; random always 0. */
const ctx = (more: Partial<TargetContext> = {}): TargetContext => ({
  me: 1,
  roster: ROSTER,
  out: new Set(),
  live: new Map(),
  hp: new Map(),
  lastAttacker: null,
  win: 'score',
  random: () => 0,
  ...more,
});

describe('chooseTarget', () => {
  it('the modes are keys 1 to 4: random, leader, attackers, weakest', () => {
    expect(TARGET_MODES).toEqual(['random', 'leader', 'attackers', 'weakest']);
  });

  it('chooseTarget skips the out and me; leader and weakest by score or hp; attackers falls back to random; null when alone', () => {
    // skips me and the out, in every mode
    for (const mode of TARGET_MODES) {
      for (let i = 0; i < 50; i++) {
        const r = mulberry32(i);
        const s = chooseTarget(mode, ctx({ out: new Set(['c']), random: r, lastAttacker: 2, live: new Map([['c', 900]]), hp: new Map([['c', 1]]) }));
        expect(s === 0 || s === 3).toBe(true);
      }
    }
    // score race: leader is the highest live score, weakest the lowest (no score yet is 0)
    const live = new Map([
      ['a', 300],
      ['c', 500],
      ['d', 100],
    ]);
    expect(chooseTarget('leader', ctx({ live }))).toBe(2);
    expect(chooseTarget('weakest', ctx({ live }))).toBe(3);
    expect(chooseTarget('weakest', ctx({ live: new Map([['a', 300], ['c', 500]]) }))).toBe(3);
    // the score race ignores hp
    expect(chooseTarget('leader', ctx({ live, hp: new Map([['a', 100], ['c', 1], ['d', 1]]) }))).toBe(2);
    // knockout: by hp (no hp yet is full health), never by score
    const hp = new Map([
      ['a', 40],
      ['c', 90],
      ['d', 10],
    ]);
    expect(chooseTarget('leader', ctx({ win: 'knockout', hp, live }))).toBe(2);
    expect(chooseTarget('weakest', ctx({ win: 'knockout', hp, live }))).toBe(3);
    expect(chooseTarget('leader', ctx({ win: 'knockout', hp: new Map([['a', 40], ['c', 90]]) }))).toBe(3);
    // ties go to the lower slot
    expect(chooseTarget('leader', ctx({ live: new Map([['a', 5], ['c', 5], ['d', 5]]) }))).toBe(0);
    expect(chooseTarget('weakest', ctx({ live: new Map([['a', 9], ['c', 5], ['d', 5]]) }))).toBe(2);
    expect(chooseTarget('leader', ctx({ win: 'knockout' }))).toBe(0);
    // attackers: the last attacker while they are a valid target, else random
    expect(chooseTarget('attackers', ctx({ lastAttacker: 3, random: () => 0 }))).toBe(3);
    expect(chooseTarget('attackers', ctx({ lastAttacker: 3, out: new Set(['d']), random: () => 0.99 }))).toBe(2);
    expect(chooseTarget('attackers', ctx({ lastAttacker: null, random: () => 0.5 }))).toBe(2);
    expect(chooseTarget('attackers', ctx({ lastAttacker: 1, random: () => 0 }))).toBe(0); // never me
    expect(chooseTarget('attackers', ctx({ lastAttacker: 7, random: () => 0.99 }))).toBe(3); // off the roster
    // null when nobody is left
    for (const mode of TARGET_MODES) {
      expect(chooseTarget(mode, ctx({ out: new Set(['a', 'c', 'd']), lastAttacker: 0 }))).toBeNull();
      expect(chooseTarget(mode, ctx({ roster: ['me'], me: 0 }))).toBeNull();
    }
  });

  it('random is uniform over the open slots, from the random it is given', () => {
    const seen = new Map<number, number>();
    const r = mulberry32(7);
    for (let i = 0; i < 3000; i++) {
      const s = chooseTarget('random', ctx({ random: r }));
      seen.set(s as number, (seen.get(s as number) ?? 0) + 1);
    }
    expect([...seen.keys()].sort()).toEqual([0, 2, 3]);
    for (const n of seen.values()) expect(n).toBeGreaterThan(850);
    // the same draw, the same slot
    expect(chooseTarget('random', ctx({ random: () => 0 }))).toBe(0);
    expect(chooseTarget('random', ctx({ random: () => 0.4 }))).toBe(2);
    expect(chooseTarget('random', ctx({ random: () => 0.9 }))).toBe(3);
  });

  it('a random that misbehaves still picks an open slot', () => {
    for (const v of [1, 2, -1, NaN, Infinity]) {
      const s = chooseTarget('random', ctx({ random: () => v }));
      expect([0, 2, 3]).toContain(s);
    }
  });

  it('1v1: every mode is the other player', () => {
    for (const mode of TARGET_MODES as readonly TargetMode[]) {
      expect(chooseTarget(mode, ctx({ roster: ['me', 'b'], me: 0, random: () => 0.7, lastAttacker: null }))).toBe(1);
    }
  });
});
