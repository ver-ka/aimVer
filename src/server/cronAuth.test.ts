import { describe, expect, it } from 'vitest';
import { CRON_SECRET_MIN, cronAuthorized } from './cronAuth';

const S16 = 'a'.repeat(16);
const S40 = 'b1'.repeat(20);

describe('cronAuthorized', () => {
  it('the minimum secret length is 16', () => {
    expect(CRON_SECRET_MIN).toBe(16);
  });

  it('accepts exactly "Bearer <secret>" for a 16 and a 40 character secret', () => {
    expect(cronAuthorized(`Bearer ${S16}`, S16)).toBe(true);
    expect(cronAuthorized(`Bearer ${S40}`, S40)).toBe(true);
  });

  it('refuses whatever the header says when the secret is unset, empty or shorter than 16', () => {
    for (const secret of [undefined, '', 'a', 'a'.repeat(15)]) {
      expect(cronAuthorized(`Bearer ${secret ?? ''}`, secret)).toBe(false);
      expect(cronAuthorized('Bearer ', secret)).toBe(false);
      expect(cronAuthorized(null, secret)).toBe(false);
    }
  });

  it('refuses a missing header and every wrong form of the right value', () => {
    for (const header of [
      null,
      '',
      S16,
      `bearer ${S16}`,
      `BEARER ${S16}`,
      `Bearer  ${S16}`,
      `Bearer ${S16} `,
      ` Bearer ${S16}`,
      `Bearer${S16}`,
      `Basic ${S16}`,
      `Bearer ${S16}x`,
      `Bearer ${S16.slice(1)}`,
      `Bearer ${'c'.repeat(16)}`,
    ]) {
      expect(cronAuthorized(header, S16)).toBe(false);
    }
  });

  it('refuses a right-length wrong secret and a different-length one', () => {
    expect(cronAuthorized(`Bearer ${'z'.repeat(40)}`, S40)).toBe(false);
    expect(cronAuthorized(`Bearer ${S16}`, S40)).toBe(false);
  });
});
