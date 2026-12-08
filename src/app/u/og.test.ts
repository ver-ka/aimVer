import { describe, expect, it } from 'vitest';
import { BOARDS } from '../../account/boards';
import type { OgData } from '../../server/og';
import { ogModel, profileMetadata } from './og';

const [, grid30, grid60, flicks15, , , , , , , tracking30, , clusters] = BOARDS;

function data(over: Partial<OgData> = {}): OgData {
  return {
    handle: 'demo',
    country: 'us',
    cm360: 34,
    bests: [
      { board: grid30, score: 41250, rank: 3 },
      { board: grid60, score: 79800, rank: 12 },
      { board: flicks15, score: 4.1234, rank: 1 },
      { board: tracking30, score: 71.26, rank: 40 },
      { board: clusters, score: 18230, rank: 7 },
    ],
    banner: null,
    ...over,
  };
}

describe('ogModel', () => {
  it('keeps the four best-ranked boards, lowest rank first', () => {
    const m = ogModel(data());
    expect(m.cells).toEqual([
      { drill: 'flicks', label: 'Flicks 15 s', figure: '4.12 bits/s', rank: '#1' },
      { drill: 'gridshot', label: 'Gridshot 30 s', figure: '41250', rank: '#3' },
      { drill: 'clusters', label: 'Clusters 150 kills', figure: '18230', rank: '#7' },
      { drill: 'gridshot', label: 'Gridshot 60 s', figure: '79800', rank: '#12' },
    ]);
  });

  it('equal ranks keep the boards in their listed order', () => {
    const m = ogModel(data({ bests: [{ board: grid30, score: 100, rank: 2 }, { board: tracking30, score: 50.04, rank: 2 }] }));
    expect(m.cells.map((c) => c.label)).toEqual(['Gridshot 30 s', 'Tracking 30 s']);
    expect(m.cells[1].figure).toBe('50.0%');
  });

  it('fewer bests give fewer cells, none give none', () => {
    expect(ogModel(data({ bests: [{ board: grid30, score: 300, rank: 1 }] })).cells).toEqual([{ drill: 'gridshot', label: 'Gridshot 30 s', figure: '300', rank: '#1' }]);
    expect(ogModel(data({ bests: [] })).cells).toEqual([]);
  });

  it('cm/360 to one decimal, or null', () => {
    expect(ogModel(data()).cm360).toBe('34.0');
    expect(ogModel(data({ cm360: 41.66 })).cm360).toBe('41.7');
    expect(ogModel(data({ cm360: null })).cm360).toBeNull();
  });

  it('the banner the profile shows; never a custom one', () => {
    expect(ogModel(data()).banner).toBeNull();
    expect(ogModel(data({ banner: 'podium' })).banner).toBe('podium');
    expect(ogModel(data({ banner: 'custom' })).banner).toBeNull();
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
    expect(await profileMetadata('nobody', load)).toEqual({ title: 'Not found · aimVer' });
    for (const h of ['ab', '<b>', 'd\u0131mo', 'a'.repeat(17)]) expect(await profileMetadata(h, load)).toEqual({ title: 'Not found · aimVer' });
    expect(asked).toEqual(['nobody']);
  });

  it('a failed read is not "not found": plain aimVer, no share tags', async () => {
    expect(await profileMetadata('down', load)).toEqual({ title: 'aimVer' });
  });
});
