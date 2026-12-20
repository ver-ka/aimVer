import { describe, expect, it } from 'vitest';
import { HOME_ORDER, barHeights, barLabel, homeKey, nextDrill, skillOf } from './stage';

describe('stage', () => {
  it('nextDrill wraps in SKILLS order', () => {
    expect(HOME_ORDER).toEqual(['gridshot', 'flicks', 'precision', 'clusters', 'tracking', 'switchtrack', 'switchflick']);
    expect(nextDrill('switchflick', 1)).toBe('gridshot');
    expect(nextDrill('gridshot', -1)).toBe('switchflick');
    expect(nextDrill('flicks', 1)).toBe('precision');
  });
  it('skillOf names the skill', () => {
    expect(skillOf('precision')).toBe('clicking');
    expect(skillOf('tracking')).toBe('tracking');
    expect(skillOf('switchflick')).toBe('switching');
  });
  it('barLabel shortens only the switching drills', () => {
    expect(barLabel('switchtrack')).toBe('switch track');
    expect(barLabel('switchflick')).toBe('switch flick');
    expect(barLabel('precision')).toBe('precision');
  });
  it('barHeights scales 20..100 and flat is 60', () => {
    expect(barHeights([10, 20, 30])).toEqual([20, 60, 100]);
    expect(barHeights([5, 5])).toEqual([60, 60]);
    expect(barHeights([])).toEqual([]);
  });
  it('homeKey: arrows and start only from the body or the stage, no modifier, no menu', () => {
    const base = { alt: false, ctrl: false, meta: false, shift: false, target: 'body', menuOpen: false } as const;
    expect(homeKey({ ...base, key: 'ArrowRight' })).toBe('next');
    expect(homeKey({ ...base, key: 'ArrowLeft' })).toBe('prev');
    expect(homeKey({ ...base, key: ' ' })).toBe('start');
    expect(homeKey({ ...base, key: 'Enter' })).toBe('start');
    expect(homeKey({ ...base, key: ' ', target: 'stage' })).toBe('start');
    expect(homeKey({ ...base, key: 'Enter', target: 'stage' })).toBe(null);
    expect(homeKey({ ...base, key: ' ', target: 'other' })).toBe(null);
    expect(homeKey({ ...base, key: 'ArrowRight', target: 'other' })).toBe(null);
    expect(homeKey({ ...base, key: ' ', menuOpen: true })).toBe(null);
    expect(homeKey({ ...base, key: 'ArrowRight', ctrl: true })).toBe(null);
    expect(homeKey({ ...base, key: 'ArrowRight', shift: true })).toBe(null);
    expect(homeKey({ ...base, key: 'ArrowRight', alt: true })).toBe(null);
    expect(homeKey({ ...base, key: 'ArrowRight', meta: true })).toBe(null);
    expect(homeKey({ ...base, key: 'Tab' })).toBe(null);
  });
});
