import { describe, expect, it } from 'vitest';
import { theme } from './theme';

describe('theme', () => {
  it('holds the One Dark Pro tokens', () => {
    expect(theme.bg).toBe('#282c34');
    expect(theme.blue).toBe('#61afef');
    expect(Object.keys(theme)).toHaveLength(14);
  });
});
