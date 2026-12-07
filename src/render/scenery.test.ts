import { BoxGeometry } from 'three';
import { describe, expect, it } from 'vitest';
import { BLOCKS, type Block } from './blocks';
import { sceneryGeometries } from './scenery';

describe('sceneryGeometries', () => {
  /** Every vertex (position, normal) of the boxes of one kind, translated into place, as sorted strings. */
  const reference = (kind: Block[6]) => {
    const rows: string[] = [];
    for (const [x, y, z, w, h, d, k] of BLOCKS) {
      if (k !== kind) continue;
      const g = new BoxGeometry(w, h, d).translate(x, y, z);
      const p = g.getAttribute('position');
      const n = g.getAttribute('normal');
      for (let i = 0; i < p.count; i++) rows.push([p.getX(i), p.getY(i), p.getZ(i), n.getX(i), n.getY(i), n.getZ(i)].map((v) => v.toFixed(5)).join(' '));
    }
    return rows.sort();
  };
  const rowsOf = (g: ReturnType<typeof sceneryGeometries>['low']) => {
    const p = g.getAttribute('position');
    const n = g.getAttribute('normal');
    const rows: string[] = [];
    for (let i = 0; i < p.count; i++) rows.push([p.getX(i), p.getY(i), p.getZ(i), n.getX(i), n.getY(i), n.getZ(i)].map((v) => v.toFixed(5)).join(' '));
    return rows.sort();
  };

  it('the merged scenery has the nine boxes\' vertices, normals and triangles', () => {
    const { pillars, low } = sceneryGeometries();
    expect(rowsOf(pillars)).toEqual(reference('pillar'));
    expect(rowsOf(low)).toEqual(reference('low'));
    expect(pillars.index!.count / 3).toBe(6 * 12);
    expect(low.index!.count / 3).toBe(3 * 12);
    // every index points at a vertex, and each triangle keeps its box's winding: its face normal agrees with its vertex normals
    for (const g of [pillars, low]) {
      const p = g.getAttribute('position');
      const n = g.getAttribute('normal');
      const ix = g.index!;
      for (let t = 0; t < ix.count; t += 3) {
        const [a, b, c] = [ix.getX(t), ix.getX(t + 1), ix.getX(t + 2)];
        expect(Math.max(a, b, c)).toBeLessThan(p.count);
        const ux = p.getX(b) - p.getX(a), uy = p.getY(b) - p.getY(a), uz = p.getZ(b) - p.getZ(a);
        const vx = p.getX(c) - p.getX(a), vy = p.getY(c) - p.getY(a), vz = p.getZ(c) - p.getZ(a);
        const dot = (uy * vz - uz * vy) * n.getX(a) + (uz * vx - ux * vz) * n.getY(a) + (ux * vy - uy * vx) * n.getZ(a);
        expect(dot).toBeGreaterThan(0);
      }
    }
  });
});
