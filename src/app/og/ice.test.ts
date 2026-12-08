import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { cssBlocks } from '../cssBlocks';
import { CARD_CACHE, ICE, WORDMARK_CACHE } from './ice';

describe('ICE', () => {
  it('equals the ice block of globals.css', () => {
    const css = readFileSync(join(__dirname, '..', 'globals.css'), 'utf8');
    const block = cssBlocks(css).find((b) => b.selectors.includes(':root') && b.selectors.includes("[data-theme='ice']"));
    expect(block).toBeDefined();
    const vars = Object.entries(block!.props).filter(([k]) => k.startsWith('--'));
    for (const [k, v] of Object.entries(ICE)) expect(block!.props[`--${k}`], k).toBe(v);
    expect(vars.map(([k]) => k.slice(2)).sort()).toEqual(Object.keys(ICE).sort());
  });
});

describe('the card cache', () => {
  it('a card is kept ten minutes at the CDN and never served stale', () => {
    expect(CARD_CACHE).toBe('public, max-age=0, s-maxage=600');
    expect(WORDMARK_CACHE).toBe('public, max-age=0, s-maxage=86400, stale-while-revalidate=86400');
  });
});
