import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { theme } from '../../theme';
import { cssBlocks } from '../cssBlocks';
import { drillInk, rankColour, splitFigure } from './parts';
import { ICE } from './ice';

describe('share card parts', () => {
  it("a drill in the palette's blue, as the site's ice wears its accent", () => {
    // The run card draws in ice: the site's ice accent (globals.css, on the root) must be its blue.
    const css = cssBlocks(readFileSync(join(__dirname, '..', 'globals.css'), 'utf8'));
    const root = css.filter((b) => '--accent' in b.props && b.selectors.includes(':root'));
    expect(root.map((b) => b.props['--accent'])).toEqual(['var(--blue)']);
    expect(drillInk(ICE)).toBe(ICE.blue);
    expect(drillInk(theme)).toBe(theme.blue);
  });

  it('the podium gold, silver and bronze; any other rank in the text colour', () => {
    expect([1, 2, 3, 4, 12].map((r) => rankColour(r, ICE))).toEqual([ICE.yellow, ICE.silver, ICE.orange, ICE.fg, ICE.fg]);
    const oneDark = { ...theme, silver: '#c8ccd4' };
    expect([1, 2, 3, 4].map((r) => rankColour(r, oneDark))).toEqual([theme.yellow, '#c8ccd4', theme.orange, theme.fg]);
    for (const r of [0, -1, 1.5, NaN]) expect(rankColour(r, ICE), String(r)).toBe(ICE.fg);
  });

  it('a figure and its unit apart', () => {
    expect(['4.82 bits/s', '81.6%', '41250', '-'].map(splitFigure)).toEqual([
      ['4.82', 'bits/s'],
      ['81.6', '%'],
      ['41250', ''],
      ['-', ''],
    ]);
  });
});
