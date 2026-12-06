import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { cssBlocks } from '../cssBlocks';
import { ICE } from './ice';

describe('ICE', () => {
  it('equals the ice block of globals.css', () => {
    const css = readFileSync(join(__dirname, '..', 'globals.css'), 'utf8');
    const block = cssBlocks(css).find((b) => b.selectors.includes(':root') && b.selectors.includes('[data-sky]'));
    expect(block).toBeDefined();
    const vars = Object.entries(block!.props).filter(([k]) => k.startsWith('--'));
    for (const [k, v] of Object.entries(ICE)) expect(block!.props[`--${k}`], k).toBe(v);
    expect(vars.map(([k]) => k.slice(2)).sort()).toEqual(Object.keys(ICE).sort());
  });
});
