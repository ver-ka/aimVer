import { describe, expect, it } from 'vitest';
import { deltaE2000, deltaE2000Lab, deltaE76, relativeLuminance, simulate } from './colour';

describe('deltaE2000', () => {
  it('is zero for the same colour', () => {
    expect(deltaE2000('#ffffff', '#ffffff')).toBe(0);
  });

  it('matches Sharma et al. 2005 test data, pair 1', () => {
    expect(deltaE2000Lab([50, 2.6772, -79.7751], [50, 0, -82.7485])).toBeCloseTo(2.0425, 4);
  });

  // 13 and 15 cross the hue wrap (mean hue and hue difference branches), 17 the a/b axis swap, 25 a typical pair.
  it.each([
    [13, [50, 2.49, -0.001], [50, -2.49, 0.0009], 7.1792],
    [15, [50, 2.49, -0.001], [50, -2.49, 0.0011], 7.2195],
    [17, [50, -0.001, 2.49], [50, 0.0009, -2.49], 4.8045],
    [25, [60.2574, -34.0099, 36.2677], [60.4626, -34.1751, 39.4387], 1.2644],
  ] as const)('matches Sharma et al. 2005 test data, pair %i', (_pair, a, b, want) => {
    expect(deltaE2000Lab(a, b)).toBeCloseTo(want, 4);
    expect(deltaE2000Lab(b, a)).toBeCloseTo(want, 4);
  });

  it('is large between black and white', () => {
    expect(deltaE2000('#000000', '#ffffff')).toBeGreaterThan(99);
  });
});

describe('deltaE76', () => {
  it('is the straight distance in CIELAB: zero for one colour, 100 from black to white', () => {
    expect(deltaE76('#5cc2ff', '#5cc2ff')).toBe(0);
    expect(deltaE76('#000000', '#ffffff')).toBeCloseTo(100, 2);
    expect(deltaE76('#e5c07b', '#c3d0df')).toBeCloseTo(deltaE76('#c3d0df', '#e5c07b'), 10);
  });

  it("measures ice's podium as the plan does: its closest pair, gold and bronze, 16.1 apart", () => {
    expect(deltaE76('#e5c07b', '#d19a66')).toBeCloseTo(16.1, 1);
  });
});

describe('simulate', () => {
  for (const m of ['protanopia', 'deuteranopia', 'tritanopia'] as const) {
    it(`${m} keeps grey grey`, () => {
      const out = simulate('#808080', m);
      expect(out).toMatch(/^#[0-9a-f]{6}$/);
      for (const i of [1, 3, 5]) expect(Math.abs(parseInt(out.slice(i, i + 2), 16) - 0x80)).toBeLessThanOrEqual(2);
    });
  }

  it('protanopia and deuteranopia pull red and green together', () => {
    for (const m of ['protanopia', 'deuteranopia'] as const) {
      expect(deltaE2000(simulate('#e06c75', m), simulate('#98c379', m))).toBeLessThan(deltaE2000('#e06c75', '#98c379'));
    }
  });
});

describe('relativeLuminance', () => {
  it('is the WCAG relative luminance', () => {
    expect(relativeLuminance('#000000')).toBe(0);
    expect(relativeLuminance('#ffffff')).toBeCloseTo(1, 12);
    expect(relativeLuminance('#808080')).toBeCloseTo(0.2159, 4);
    expect(relativeLuminance('#ff0000')).toBeCloseTo(0.2126, 4);
  });
});
