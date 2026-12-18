import { describe, expect, it } from 'vitest';
import { BOARDS } from '../../account/boards';
import { NAME_COLOURS } from '../../account/nameColours';
import { relativeLuminance } from '../../render/colour';
import { theme } from '../../theme';
import type { OgData } from '../../server/og';
import { ogModel, profileMetadata } from './og';

const [, grid30, grid60, flicks15, , , , , , , tracking30, , clusters] = BOARDS;

function data(over: Partial<OgData> = {}): OgData {
  return {
    handle: 'demo',
    country: 'us',
    cm360: 34,
    nameColour: null,
    bests: [
      { board: grid30, score: 41250, rank: 3 },
      { board: grid60, score: 79800, rank: 12 },
      { board: flicks15, score: 4.1234, rank: 1 },
      { board: tracking30, score: 71.26, rank: 40 },
      { board: clusters, score: 18230, rank: 7 },
    ],
    ...over,
  };
}

describe('ogModel', () => {
  it('keeps the four best-ranked boards, lowest rank first', () => {
    const m = ogModel(data());
    expect(m.cells).toEqual([
      { drill: 'flicks', label: 'flicks 15 s', figure: '4.12 bits/s', rank: '#1' },
      { drill: 'gridshot', label: 'gridshot 30 s', figure: '41250', rank: '#3' },
      { drill: 'clusters', label: 'clusters 150 kills', figure: '18230', rank: '#7' },
      { drill: 'gridshot', label: 'gridshot 60 s', figure: '79800', rank: '#12' },
    ]);
  });

  it('equal ranks keep the boards in their listed order', () => {
    const m = ogModel(data({ bests: [{ board: grid30, score: 100, rank: 2 }, { board: tracking30, score: 50.04, rank: 2 }] }));
    expect(m.cells.map((c) => c.label)).toEqual(['gridshot 30 s', 'tracking 30 s']);
    expect(m.cells[1].figure).toBe('50.0%');
  });

  it('the switching boards: named in words, switch tracking with its kills', () => {
    const m = ogModel(data({ bests: [{ board: { drill: 'switchtrack', durationMs: 30000 }, score: 41, rank: 1 }, { board: { drill: 'switchflick', durationMs: 15000 }, score: 3650, rank: 2 }] }));
    expect(m.cells).toEqual([
      { drill: 'switchtrack', label: 'switch tracking 30 s', figure: '41 kills', rank: '#1' },
      { drill: 'switchflick', label: 'switch flicking 15 s', figure: '3650', rank: '#2' },
    ]);
  });

  it('fewer bests give fewer cells, none give none', () => {
    expect(ogModel(data({ bests: [{ board: grid30, score: 300, rank: 1 }] })).cells).toEqual([{ drill: 'gridshot', label: 'gridshot 30 s', figure: '300', rank: '#1' }]);
    expect(ogModel(data({ bests: [] })).cells).toEqual([]);
  });

  it('cm/360 to one decimal, or null', () => {
    expect(ogModel(data()).cm360).toBe('34.0');
    expect(ogModel(data({ cm360: 41.66 })).cm360).toBe('41.7');
    expect(ogModel(data({ cm360: null })).cm360).toBeNull();
  });

  it('carries no banner, even from a read that still has one', () => {
    expect(ogModel(data())).not.toHaveProperty('banner');
    expect(ogModel({ ...data(), banner: 'podium' } as ReturnType<typeof data>)).not.toHaveProperty('banner');
  });

  it("a supporter's name colour as its dark value (the card is dark), or none", () => {
    expect(ogModel(data()).nameColour).toBeNull();
    expect(ogModel(data({ nameColour: 'teal' })).nameColour).toBe('#4fd2cc');
    for (const c of NAME_COLOURS) expect(ogModel(data({ nameColour: c.id })).nameColour).toBe(c.dark);
  });

  it("every dark value clears 4.5:1 on the card's ground", () => {
    const ratio = (a: string, b: string) => {
      const [hi, lo] = [relativeLuminance(a), relativeLuminance(b)].sort((x, y) => y - x);
      return (hi + 0.05) / (lo + 0.05);
    };
    for (const c of NAME_COLOURS) expect(ratio(c.dark, theme.bg), c.id).toBeGreaterThanOrEqual(4.5);
  });

  it('the handle as given; a country only when it has a flag', () => {
    const m = ogModel(data());
    expect(m.handle).toBe('demo');
    expect(m.country).toBe('us');
    expect(ogModel(data({ country: null })).country).toBeNull();
    expect(ogModel(data({ country: 'zz' })).country).toBeNull();
  });
});

describe('profileMetadata', () => {
  const asked: string[] = [];
  const load = async (h: string) => {
    asked.push(h);
    if (h === 'down') throw new Error('failed');
    return h === 'demo' ? data() : null;
  };

  it("a player's title, open graph and twitter card, from any case", async () => {
    expect(await profileMetadata('DEMO', load)).toEqual({
      title: 'demo · aimVer',
      openGraph: { title: 'demo · aimVer', type: 'profile', url: '/u/demo' },
      twitter: { card: 'summary_large_image' },
    });
  });

  it('not found for no player, and for a malformed handle without a read', async () => {
    asked.length = 0;
    expect(await profileMetadata('nobody', load)).toEqual({ title: 'not found · aimVer' });
    for (const h of ['ab', '<b>', 'd\u0131mo', 'a'.repeat(17)]) expect(await profileMetadata(h, load)).toEqual({ title: 'not found · aimVer' });
    expect(asked).toEqual(['nobody']);
  });

  it('a failed read is not "not found": plain aimVer, no share tags', async () => {
    expect(await profileMetadata('down', load)).toEqual({ title: 'aimVer' });
  });
});
