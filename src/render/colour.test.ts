import { describe, expect, it } from 'vitest';
import { deltaE2000, deltaE2000Lab, relativeLuminance, simulate } from './colour';

describe('deltaE2000', () => {
  it('is zero for the same colour', () => {
    expect(deltaE2000('#ffffff', '#ffffff')).toBe(0);
  });

  it('matches Sharma et al. 2005 test data, pair 1', () => {
    expect(deltaE2000Lab([50, 2.6772, -79.7751], [50, 0, -82.7485])).toBeCloseTo(2.0425, 4);
  });

  it('is large between black and white', () => {
    expect(deltaE2000('#000000', '#ffffff')).toBeGreaterThan(99);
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
