import { describe, expect, it } from 'vitest';
import { HANDLE_COOLDOWN_MS, HANDLE_RE, RESERVED_HANDLES, handleChangeAllowedAt, handleError, normaliseHandle } from './handle';

describe('handles', () => {
  it.each(['abc', 'a_b_c', 'player_12345678a'])('%s passes', (h) => {
    expect(HANDLE_RE.test(h)).toBe(true);
    expect(handleError(h)).toBeNull();
  });

  it('allows 16 characters and no more', () => {
    // The plan's example `player_123456789a` is 17 characters, not the 16 it is labelled.
    expect('player_12345678a'.length).toBe(16);
    expect('player_123456789a'.length).toBe(17);
    expect(handleError('player_123456789a')).toBe('invalid');
  });

  it.each(['ab', 'a'.repeat(17), 'Abc', 'a-b', 'a b', 'ａｄｍｉｎ', 'admın', ''])('%j is invalid', (h) => {
    expect(handleError(h)).toBe('invalid');
  });

  it('normalises by trimming and lowercasing ASCII only', () => {
    expect(normaliseHandle('  AbC ')).toBe('abc');
    expect(normaliseHandle('İx')).toBe('İx');
    expect(handleError(normaliseHandle('ADMİN'))).toBe('invalid');
  });

  it.each(['admin', 'aimver', 'null', 'support', 'leaderboards'])('%s is taken', (h) => {
    expect(handleError(h)).toBe('taken');
  });

  it('every reserved entry is a valid handle', () => {
    expect(RESERVED_HANDLES.length).toBe(49);
    expect(new Set(RESERVED_HANDLES).size).toBe(49);
    for (const h of RESERVED_HANDLES) expect(HANDLE_RE.test(h)).toBe(true);
  });

  it('allows a change 30 days after the last', () => {
    expect(HANDLE_COOLDOWN_MS).toBe(30 * 86_400_000);
    expect(handleChangeAllowedAt(null)).toBe(0);
    expect(handleChangeAllowedAt('2026-12-01T00:00:00.000Z')).toBe(Date.parse('2026-12-31T00:00:00.000Z'));
  });

  it.each(['', 'not a date', '2026-13-45'])('an unreadable date %j allows the change', (d) => {
    expect(handleChangeAllowedAt(d)).toBe(0);
  });
});
