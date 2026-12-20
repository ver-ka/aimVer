import { describe, expect, it, vi } from 'vitest';
import { HOME_DRILL_KEY, loadHomeDrill, saveHomeDrill } from './homeDrill';

describe('homeDrill', () => {
  it('loadHomeDrill falls back to gridshot', () => {
    expect(loadHomeDrill({ getItem: () => 'tracking' })).toBe('tracking');
    expect(loadHomeDrill({ getItem: () => null })).toBe('gridshot');
    expect(loadHomeDrill({ getItem: () => 'nope' })).toBe('gridshot');
    expect(loadHomeDrill({ getItem: () => { throw new Error('blocked'); } })).toBe('gridshot');
  });
  it('saveHomeDrill writes the key and swallows a throw', () => {
    const set = vi.fn();
    saveHomeDrill('flicks', { setItem: set });
    expect(HOME_DRILL_KEY).toBe('aimver.home.drill.v1');
    expect(set).toHaveBeenCalledWith('aimver.home.drill.v1', 'flicks');
    expect(() => saveHomeDrill('flicks', { setItem: () => { throw new Error('full'); } })).not.toThrow();
  });
});
