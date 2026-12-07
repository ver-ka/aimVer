import { BoxGeometry, type BufferGeometry } from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { BLOCKS, type BlockKind } from './blocks';

/** The nine boxes translated into place and merged per kind: two geometries in world space, drawn by meshes at the origin. */
export function sceneryGeometries(): { pillars: BufferGeometry; low: BufferGeometry } {
  const merged = (kind: BlockKind): BufferGeometry => {
    const boxes = BLOCKS.filter((b) => b[6] === kind).map(([x, y, z, w, h, d]) => new BoxGeometry(w, h, d).translate(x, y, z));
    const g = mergeGeometries(boxes, false);
    for (const b of boxes) b.dispose();
    return g;
  };
  return { pillars: merged('pillar'), low: merged('low') };
}
