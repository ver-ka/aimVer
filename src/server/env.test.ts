import { describe, expect, it } from 'vitest';
import { bearer } from './env';

const req = (authorization?: string) => new Request('http://localhost/api/tickets', { method: 'POST', headers: authorization === undefined ? {} : { authorization } });

describe('bearer', () => {
  it('reads the token of a Bearer header, the scheme in any case', () => {
    expect(bearer(req('Bearer abc.def-ghi'))).toBe('abc.def-ghi');
    expect(bearer(req('bearer abc'))).toBe('abc');
    expect(bearer(req('BEARER abc'))).toBe('abc');
  });

  it('null without a header, without a token, for another scheme, or for more than one token', () => {
    expect(bearer(req())).toBeNull();
    expect(bearer(req('Bearer'))).toBeNull();
    expect(bearer(req('Bearer '))).toBeNull();
    expect(bearer(req('Basic x'))).toBeNull();
    expect(bearer(req('Bearer a b'))).toBeNull();
    expect(bearer(req('Bearerabc'))).toBeNull();
  });
});
