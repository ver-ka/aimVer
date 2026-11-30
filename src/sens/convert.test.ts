import { describe, expect, it } from 'vitest';
import {
  cm360FromSens,
  degPerCount,
  isValidPositive,
  sensFromCm360,
  verticalFovDeg,
} from './convert';
import type { GameDef } from './games';

const fov: GameDef['fov'] = {
  axis: 'horizontal',
  refAspect: 16 / 9,
  default: 103,
  adjustable: false,
};
const valorant: GameDef = { id: 'v', name: 'v', yaw: 0.07, fov, source: 'https://example.com', sources: { yaw: [], fov: [] } };
const cs2: GameDef = { id: 'c', name: 'c', yaw: 0.022, fov, source: 'https://example.com', sources: { yaw: [], fov: [] } };

describe('degPerCount', () => {
  it('turns cm/360 and dpi into degrees per count', () => {
    expect(degPerCount(34, 800)).toBeCloseTo(0.033618, 5);
  });
});

describe('cm360FromSens / sensFromCm360', () => {
  it('matches known Valorant and CS2 values', () => {
    expect(cm360FromSens(valorant, 0.35, 800)).toBeCloseTo(46.65, 1);
    expect(cm360FromSens(cs2, 1, 800)).toBeCloseTo(51.95, 1);
  });

  it('round-trips', () => {
    for (const g of [valorant, cs2]) {
      for (const s of [0.2, 0.35, 1, 2.5, 8]) {
        for (const dpi of [400, 800, 1600, 3200]) {
          expect(sensFromCm360(g, cm360FromSens(g, s, dpi), dpi)).toBeCloseTo(s, 6);
        }
      }
    }
  });
});

describe('verticalFovDeg', () => {
  it('converts horizontal to vertical', () => {
    expect(verticalFovDeg(103, 'horizontal', 16 / 9)).toBeCloseTo(70.53, 1);
    expect(verticalFovDeg(90, 'horizontal', 4 / 3)).toBeCloseTo(73.74, 1);
  });

  it('returns vertical values unchanged', () => {
    expect(verticalFovDeg(60, 'vertical', 16 / 9)).toBe(60);
  });
});

describe('invalid input', () => {
  const bad = [0, -1, NaN, Infinity];
  for (const b of bad) {
    it(`throws RangeError for ${b}`, () => {
      expect(() => degPerCount(b, 800)).toThrow(RangeError);
      expect(() => degPerCount(34, b)).toThrow(RangeError);
      expect(() => cm360FromSens(valorant, b, 800)).toThrow(RangeError);
      expect(() => cm360FromSens(valorant, 1, b)).toThrow(RangeError);
      expect(() => sensFromCm360(valorant, b, 800)).toThrow(RangeError);
      expect(() => sensFromCm360(valorant, 30, b)).toThrow(RangeError);
      expect(() => verticalFovDeg(b, 'horizontal', 16 / 9)).toThrow(RangeError);
      expect(() => verticalFovDeg(90, 'horizontal', b)).toThrow(RangeError);
      expect(() => verticalFovDeg(b, 'vertical', 16 / 9)).toThrow(RangeError);
      expect(isValidPositive(b)).toBe(false);
    });
  }

  it('accepts positive finite numbers only', () => {
    expect(isValidPositive(1)).toBe(true);
    expect(isValidPositive('1')).toBe(false);
  });
});
