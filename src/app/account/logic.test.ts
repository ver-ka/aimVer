import { describe, expect, it } from 'vitest';
import { safeReturnTo } from './logic';

describe('safeReturnTo', () => {
  it('keeps a path on this site', () => {
    expect(safeReturnTo('/u/a')).toBe('/u/a');
    expect(safeReturnTo('/leaderboards/gridshot/30?period=week')).toBe('/leaderboards/gridshot/30?period=week');
  });

  it('sends anything else home', () => {
    for (const v of ['//evil.com', 'https://evil.com', '/\\evil', '', null, 'u/a', '/a//b', '/a\\b', '/\t/evil.com', '/\n/evil.com']) expect(safeReturnTo(v)).toBe('/');
  });
});
