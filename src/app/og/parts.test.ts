import { describe, expect, it } from 'vitest';
import { DRILL_IDS } from '../../sim';
import { theme } from '../../theme';
import { DRILL_COLOR } from '../components/DrillCard';
import { drillColour, rankColour, splitFigure } from './parts';
import { ICE } from './ice';

describe('share card parts', () => {
  it("each drill in its drill card's colour, in any palette", () => {
    // The site's drill cards name a palette variable (`var(--green)`); a card names the same token.
    for (const d of DRILL_IDS) {
      const token = /^var\(--(\w+)\)$/.exec(DRILL_COLOR[d])![1] as keyof typeof ICE;
      expect(drillColour(d, ICE), d).toBe(ICE[token]);
      expect(drillColour(d, theme), d).toBe(theme[token as keyof typeof theme]);
    }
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
