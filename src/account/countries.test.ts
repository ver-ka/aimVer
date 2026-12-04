import { existsSync, readdirSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { COUNTRY_CODES, countryName } from './countries';

describe('countries', () => {
  it('lists at least 240 unique lowercase codes', () => {
    expect(COUNTRY_CODES.length).toBeGreaterThanOrEqual(240);
    for (const c of COUNTRY_CODES) expect(c).toMatch(/^[a-z]{2}$/);
    expect(new Set(COUNTRY_CODES).size).toBe(COUNTRY_CODES.length);
  });

  it('has one flag file per code, and no other', () => {
    for (const c of COUNTRY_CODES) expect(existsSync(`public/flags/${c}.svg`), c).toBe(true);
    const files = readdirSync('public/flags').filter((f) => f.endsWith('.svg')).map((f) => f.slice(0, -4));
    expect(files.sort()).toEqual([...COUNTRY_CODES].sort());
  });

  it('names every code', () => {
    expect(countryName('us')).toBe('united states');
    for (const c of COUNTRY_CODES) expect(countryName(c), c).not.toBe(c);
  });

  it('a name is a label: no full stops', () => {
    expect(countryName('lc')).toBe('st lucia');
    expect(countryName('vi')).toBe('us virgin islands');
    for (const c of COUNTRY_CODES) expect(countryName(c), c).not.toContain('.');
  });

  it('leaves out exceptionally reserved codes and keeps kosovo', () => {
    for (const c of ['cp', 'dg', 'ic', 'eu', 'un']) expect(COUNTRY_CODES, c).not.toContain(c);
    expect(COUNTRY_CODES).toContain('xk');
  });

  it('answers the code itself when unknown', () => {
    expect(countryName('xx')).toBe('xx');
    expect(countryName('')).toBe('');
    expect(countryName('not a code')).toBe('not a code');
  });
});
