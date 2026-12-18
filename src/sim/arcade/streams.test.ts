import { describe, expect, it } from 'vitest';
import { ARCADE_DRILLS, ATTACK_KINDS, attacksFor } from './types';
import { goldTarget, personalSeed, sharedSeed, trackingGoldWindows } from './streams';
import { CLASSIC_DRILLS } from '../types';
import { Run } from '../run';

describe('arcade streams', () => {
  it('the shared seed is the same for every slot, the personal seed differs per slot', () => {
    expect(sharedSeed(7)).toBe(sharedSeed(7));
    expect(new Set([0, 1, 2, 3, 4, 5, 6, 7].map((s) => personalSeed(7, s))).size).toBe(8);
    expect(personalSeed(7, 0)).not.toBe(sharedSeed(7));
  });
  it('gold targets come at about the drill rate, identical across calls', () => {
    const n = 20000;
    for (const [drill, every] of [['gridshot', 25], ['flicks', 12], ['precision', 16], ['clusters', 100]] as const) {
      let g = 0;
      for (let id = 1; id <= n; id++) if (goldTarget(42, drill, id)) g++;
      expect(g / n).toBeCloseTo(1 / every, 2);
      expect(goldTarget(42, drill, 77)).toBe(goldTarget(42, drill, 77));
    }
  });
  it('tracking gold windows: 2000 ms long, 8000–14000 ms apart, inside the run', () => {
    const w = trackingGoldWindows(9, 90000);
    expect(w.length).toBeGreaterThan(0);
    for (let i = 0; i < w.length; i += 2) {
      expect(w[i + 1] - w[i]).toBe(2000);
      expect(w[i + 1]).toBeLessThanOrEqual(90000);
      if (i > 0) {
        expect(w[i] - w[i - 1]).toBeGreaterThanOrEqual(8000);
        expect(w[i] - w[i - 1]).toBeLessThanOrEqual(14000);
      }
    }
  });
  it('attacksFor: tracking and clusters get only tiny, mirror, blackout and fog', () => {
    expect(attacksFor('tracking')).toEqual(['tiny', 'mirror', 'blackout', 'fog']);
    expect(attacksFor('clusters')).toEqual(['tiny', 'mirror', 'blackout', 'fog']);
    expect(attacksFor('gridshot')).toEqual(ATTACK_KINDS);
  });
  it('knockout has no clusters; neither win plays a switch drill', () => {
    expect(ARCADE_DRILLS.knockout).toEqual(['gridshot', 'flicks', 'precision', 'tracking']);
    expect(ARCADE_DRILLS.score).toBe(CLASSIC_DRILLS);
    expect(ARCADE_DRILLS.score).toEqual(['gridshot', 'flicks', 'precision', 'tracking', 'clusters']);
  });

  it('an arcade run of a switch drill is refused', () => {
    for (const drill of ['switchtrack', 'switchflick'] as const) {
      expect(() => new Run({ drill, seed: 1, durationMs: 30000, degPerCount: 0.01, arcade: { v: 1, win: 'score', slot: 0, roster: 2 } })).toThrow();
    }
  });
});
