import { describe, expect, it } from 'vitest';
import { isLight, MODE_KEY, MODE_SCRIPT, parseMode } from './mode';

describe('mode', () => {
  it('reads dark and light, and anything else as the system choice', () => {
    expect(parseMode('dark')).toBe('dark');
    expect(parseMode('light')).toBe('light');
    expect(parseMode(null)).toBe('system');
    expect(parseMode('frost')).toBe('system');
  });

  it('shows light for light, and for system when the system prefers it', () => {
    expect(isLight('light', false)).toBe(true);
    expect(isLight('dark', true)).toBe(false);
    expect(isLight('system', true)).toBe(true);
    expect(isLight('system', false)).toBe(false);
  });

  it('reads its own key in the pre-paint script', () => {
    expect(MODE_SCRIPT).toContain(JSON.stringify(MODE_KEY));
  });
});
