/** Which of the map theme's two scenery colours a block takes. */
export type BlockKind = 'pillar' | 'low';

/** One box of arena scenery: centre x, y, z, then width, height, depth, then its kind. */
export type Block = readonly [x: number, y: number, z: number, w: number, h: number, d: number, kind: BlockKind];

// The aimver theme's scenery colours, from the approved spike; not theme tokens.
export const PILLAR = '#3b4048';
export const LOW = '#4b5263';

/**
 * Pillars and low blocks. The simulation places targets without knowing about scenery, so none of
 * these may stand in front of a place a target can be: each is either wholly outside the yaw the
 * targets use, or wholly behind them (see blocks.test.ts).
 */
export const BLOCKS: readonly Block[] = [
  [-8, 3, -5, 1.2, 6, 1.2, 'pillar'],
  [8, 3, -5, 1.2, 6, 1.2, 'pillar'],
  [-11.2, 3, -11, 1.2, 6, 1.2, 'pillar'],
  [11.2, 3, -11, 1.2, 6, 1.2, 'pillar'],
  [-8, 3, -17, 1.2, 6, 1.2, 'pillar'],
  [8, 3, -17, 1.2, 6, 1.2, 'pillar'],
  [-10, 0.5, -8, 2, 1, 2, 'low'],
  [9.6, 0.75, -6.2, 1.5, 1.5, 1.5, 'low'],
  [10.8, 0.35, -8.7, 1.4, 0.7, 3, 'low'],
];
