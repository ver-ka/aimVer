import { SphereGeometry } from 'three';
import { describe, expect, it } from 'vitest';
import { verticalFovDeg } from '../sens';
import { PARAM_BOUNDS } from '../sim';
import { DETAIL_ERROR_PX, DETAIL_LEVELS, edgeStretch, faceAngle, heightSegments, projectedRadiusPx, sphereDetail, type DetailLevel } from './detail';

const DEG = Math.PI / 180;
/** The probe's view: 103 degrees horizontal at 16:9, as vertical fov in radians. */
const VFOV = verticalFovDeg(103, 'horizontal', 16 / 9) * DEG;

// The spec's formulas (B2), written out here apart from detail.ts, so the bound test checks the module against them.
const specR = (r: number, d: number, vfov: number, h: number) => (d <= r ? Infinity : ((r / Math.sqrt(d * d - r * r)) / Math.tan(vfov / 2)) * (h / 2));
const specK = (vfov: number, aspect: number) => {
  const t = Math.tan(vfov / 2) * Math.sqrt(1 + aspect * aspect);
  return 1 + t * t;
};
const specGap = (n: number) => {
  const h = Math.round((2 * n) / 3);
  return 1 - Math.cos(Math.sqrt((Math.PI / n) ** 2 + (Math.PI / (2 * h)) ** 2));
};
/** Mesh-to-sphere error in drawing-buffer pixels at level n. */
const errorPx = (radiusPx: number, k: number, n: number) => radiusPx * k * specGap(n);

describe('sphere detail', () => {
  it('levels: height segments 5, 8, 11, 16, 21, 32 and triangles 64, 168, 320, 720, 1280, 2976', () => {
    expect(DETAIL_LEVELS.map(heightSegments)).toEqual([5, 8, 11, 16, 21, 32]);
    const triangles = DETAIL_LEVELS.map((n) => {
      const g = new SphereGeometry(1, n, heightSegments(n));
      const t = g.index!.count / 3;
      g.dispose();
      return t;
    });
    expect(triangles).toEqual([64, 168, 320, 720, 1280, 2976]);
    // the face angle shrinks with every finer level
    for (let i = 1; i < DETAIL_LEVELS.length; i++) expect(faceAngle(DETAIL_LEVELS[i])).toBeLessThan(faceAngle(DETAIL_LEVELS[i - 1]));
  });

  it('edge stretch at 103° horizontal, 16:9 is 3.08', () => {
    expect(edgeStretch(VFOV, 16 / 9)).toBeCloseTo(3.08, 2);
    expect(edgeStretch(VFOV, 16 / 9)).toBeCloseTo(specK(VFOV, 16 / 9), 12);
  });

  it("clusters' smallest target at 720p is 3.27 px", () => {
    expect(projectedRadiusPx(0.09, 14, VFOV, 720)).toBeCloseTo(3.27, 2);
  });

  it('a sphere round the eye is unbounded on screen', () => {
    expect(projectedRadiusPx(1, 1, VFOV, 720)).toBe(Infinity);
    expect(projectedRadiusPx(2, 1, VFOV, 720)).toBe(Infinity);
  });

  it('picks the coarsest level within half a pixel', () => {
    const rows: [number, number, DetailLevel][] = [
      [3.27, 3.08, 16],
      [10.9, 3.08, 24],
      [21.2, 3.08, 32],
      [31.8, 3.08, 48],
      [0, 3.08, 8],
      [Infinity, 3.08, 48],
    ];
    for (const [px, k, level] of rows) expect(sphereDetail(px, k), `${px} px`).toBe(level);
  });

  it('every radius and distance in the parameter bounds gets a level within half a pixel', () => {
    const { radius, distance } = PARAM_BOUNDS.gridshot;
    const STEPS = 40;
    const EPS = 1e-12;
    let checked = 0;
    const seen = new Set<DetailLevel>();
    for (const h of [360, 720, 1080, 1440, 2160]) {
      for (let fovDeg = 40; fovDeg <= 100; fovDeg += 5) {
        const vfov = fovDeg * DEG;
        for (const aspect of [4 / 3, 16 / 9, 21 / 9]) {
          const k = specK(vfov, aspect);
          const stretch = edgeStretch(vfov, aspect);
          for (let i = 0; i <= STEPS; i++) {
            const r = radius.min + ((radius.max - radius.min) * i) / STEPS;
            for (let j = 0; j <= STEPS; j++) {
              const d = distance.min + ((distance.max - distance.min) * j) / STEPS;
              const R = specR(r, d, vfov, h);
              const level = sphereDetail(projectedRadiusPx(r, d, vfov, h), stretch);
              seen.add(level);
              const at = DETAIL_LEVELS.indexOf(level);
              const where = `r ${r} d ${d} h ${h} fov ${fovDeg} aspect ${aspect.toFixed(3)}: ${level}`;
              // within the bound, unless no level is (48 is the finest there is)
              if (level !== 48) expect(errorPx(R, k, level), where).toBeLessThanOrEqual(DETAIL_ERROR_PX + EPS);
              // and the coarsest that is: the next coarser level is outside it
              if (level !== 8) expect(errorPx(R, k, DETAIL_LEVELS[at - 1]), where).toBeGreaterThan(DETAIL_ERROR_PX - EPS);
              checked++;
            }
          }
        }
      }
    }
    expect(checked).toBe(5 * 13 * 3 * 41 * 41);
    // the sweep reaches every level, so each branch above was exercised
    expect([...seen].sort((a, b) => a - b)).toEqual([...DETAIL_LEVELS]);
  });
});
