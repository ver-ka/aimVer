import { describe, expect, it } from 'vitest';
import { cm360FromSens, sensFromCm360, verticalFovDeg } from './convert';
import { GAMES, getGame } from './games';

function game(id: string) {
  const g = getGame(id);
  if (!g) throw new Error(`missing game ${id}`);
  return g;
}

describe('GAMES table', () => {
  it('has unique ids', () => {
    expect(new Set(GAMES.map((g) => g.id)).size).toBe(GAMES.length);
  });

  it('has sane yaw, source and fov for every game', () => {
    for (const g of GAMES) {
      expect(g.yaw).toBeGreaterThan(0);
      expect(g.source.startsWith('https://')).toBe(true);
      expect(g.fov.default).toBeGreaterThan(0);
      expect(g.fov.refAspect).toBeGreaterThan(0);
      if (g.fov.adjustable) {
        expect(g.fov.min).toBeDefined();
        expect(g.fov.max).toBeDefined();
        expect(g.fov.min as number).toBeLessThan(g.fov.max as number);
        expect(g.fov.default).toBeGreaterThanOrEqual(g.fov.min as number);
        expect(g.fov.default).toBeLessThanOrEqual(g.fov.max as number);
      }
    }
  });

  it('records two or more sources for every field not marked provisional', () => {
    for (const g of GAMES) {
      for (const field of ['yaw', 'fov'] as const) {
        if (g.provisional?.includes(field)) continue;
        expect(new Set(g.sources[field]).size, `${g.id} ${field}`).toBeGreaterThanOrEqual(2);
      }
      for (const url of [...g.sources.yaw, ...g.sources.fov]) {
        expect(url.startsWith('https://')).toBe(true);
      }
    }
  });

  it('marks the unverified fields as provisional', () => {
    expect(game('valorant').provisional).toEqual(['yaw']);
    expect(game('siege').provisional).toEqual(['yaw']);
    expect(game('overwatch2').provisional).toEqual(['yaw', 'fov']);
    expect(game('cs2').provisional).toBeUndefined();
    expect(game('apex').provisional).toEqual(['yaw', 'fov']);
    expect(game('fortnite').provisional).toEqual(['yaw', 'fov']);
  });

  it('looks games up by id', () => {
    expect(getGame('valorant')?.yaw).toBe(0.07);
    expect(getGame('nope')).toBeUndefined();
  });
});

// Each expectation below is a value quoted by a converter page named in the test (800 DPI),
// reached through the same physical mouse travel (see docs/sens-sources.md).
describe('source-quoted conversions', () => {
  it('Valorant 0.35 is CS2 1.11 (csdb.gg/sensitivity-converter/valorant-to-cs2/)', () => {
    const cm = cm360FromSens(game('valorant'), 0.35, 800);
    expect(sensFromCm360(game('cs2'), cm, 800)).toBeCloseTo(1.11, 2);
  });

  it('Overwatch 2 10 is CS2 3.00 (csdb.gg/sensitivity-converter/overwatch-2-to-cs2/)', () => {
    const cm = cm360FromSens(game('overwatch2'), 10, 800);
    expect(sensFromCm360(game('cs2'), cm, 800)).toBeCloseTo(3.0, 2);
  });

  it('Siege 10 is CS2 2.60 (csdb.gg/sensitivity-converter/siege-to-cs2/)', () => {
    const cm = cm360FromSens(game('siege'), 10, 800);
    expect(sensFromCm360(game('cs2'), cm, 800)).toBeCloseTo(2.6, 2);
  });

  it('CS2 yaw is the m_yaw default 0.022 quoted by totalcsgo.com/commands/myaw', () => {
    expect(game('cs2').yaw).toBe(0.022);
  });

  it('Apex uses the same yaw as CS2, so 1.5 stays 1.5 (csdb.gg/sensitivity-converter/apex-to-cs2/; not independent verification)', () => {
    const cm = cm360FromSens(game('apex'), 1.5, 800);
    expect(sensFromCm360(game('cs2'), cm, 800)).toBeCloseTo(1.5, 6);
  });

  it('Fortnite 7.92% is CS2 2.00 at 800 DPI (senslab.pro/sensitivity/fortnite-to-cs2)', () => {
    const cm = cm360FromSens(game('fortnite'), 7.92, 800);
    expect(sensFromCm360(game('cs2'), cm, 800)).toBeCloseTo(2.0, 2);
  });

  it('CS2 yaw gives 51.95 cm/360 at sens 1, 800 DPI (arithmetic from the yaw, not a quoted value)', () => {
    expect(cm360FromSens(game('cs2'), 1, 800)).toBeCloseTo(51.95, 1);
  });
});

describe('fov conventions', () => {
  it('Valorant is a fixed 103 horizontal at 16:9 (about 70.5 vertical)', () => {
    const f = game('valorant').fov;
    expect(f).toMatchObject({ axis: 'horizontal', default: 103, adjustable: false });
    expect(verticalFovDeg(f.default, f.axis, f.refAspect)).toBeCloseTo(70.5, 1);
  });

  it('CS2 is a fixed 90 horizontal at 4:3 (106.26 at 16:9)', () => {
    const f = game('cs2').fov;
    expect(f).toMatchObject({ axis: 'horizontal', default: 90, adjustable: false });
    const v = verticalFovDeg(f.default, f.axis, f.refAspect);
    expect(v).toBeCloseTo(73.74, 2);
    const h169 = 2 * Math.atan(Math.tan((v * Math.PI) / 360) * (16 / 9)) * (180 / Math.PI);
    expect(h169).toBeCloseTo(106.26, 2);
  });

  it('Siege is vertical, 60 to 90, default 60', () => {
    expect(game('siege').fov).toMatchObject({
      axis: 'vertical',
      default: 60,
      adjustable: true,
      min: 60,
      max: 90,
    });
  });

  it('Overwatch 2 is horizontal at 16:9, 80 to 103', () => {
    const f = game('overwatch2').fov;
    expect(f).toMatchObject({ axis: 'horizontal', adjustable: true, min: 80, max: 103 });
    expect(f.refAspect).toBeCloseTo(16 / 9, 10);
    expect(verticalFovDeg(103, f.axis, f.refAspect)).toBeCloseTo(70.5, 1);
  });

  it('Apex is a fixed 70 horizontal at 4:3, cl_fovScale 1.0 (Apex Aim Trainer dev: cl_fovScale = FOV / 70)', () => {
    const f = game('apex').fov;
    expect(f).toMatchObject({ axis: 'horizontal', default: 70, adjustable: false });
    expect(f.refAspect).toBeCloseTo(4 / 3, 10);
    expect(verticalFovDeg(f.default, f.axis, f.refAspect)).toBeCloseTo(55.41, 2);
  });

  it('Fortnite is a fixed 80 horizontal at 16:9, about 50.53 vertical (alphares.org)', () => {
    const f = game('fortnite').fov;
    expect(f).toMatchObject({ axis: 'horizontal', default: 80, adjustable: false });
    expect(f.refAspect).toBeCloseTo(16 / 9, 10);
    expect(verticalFovDeg(f.default, f.axis, f.refAspect)).toBeCloseTo(50.53, 2);
  });
});
