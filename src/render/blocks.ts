/** One box of arena scenery: centre x, y, z, then width, height, depth, then its colour. */
export type Block = readonly [x: number, y: number, z: number, w: number, h: number, d: number, colour: string];

// Colours from the approved spike; not theme tokens.
export const PILLAR = '#3b4048';
export const LOW = '#4b5263';

/**
 * Pillars and low blocks. The simulation places targets without knowing about scenery, so none of
 * these may stand in front of a place a target can be: each is either wholly outside the yaw the
 * targets use, or wholly behind them (see blocks.test.ts).
 */
export const BLOCKS: readonly Block[] = [
  [-8, 3, -5, 1.2, 6, 1.2, PILLAR],
  [8, 3, -5, 1.2, 6, 1.2, PILLAR],
  [-11.2, 3, -11, 1.2, 6, 1.2, PILLAR],
  [11.2, 3, -11, 1.2, 6, 1.2, PILLAR],
  [-8, 3, -17, 1.2, 6, 1.2, PILLAR],
  [8, 3, -17, 1.2, 6, 1.2, PILLAR],
  [-10, 0.5, -8, 2, 1, 2, LOW],
  [9.6, 0.75, -6.2, 1.5, 1.5, 1.5, LOW],
  [10.8, 0.35, -8.7, 1.4, 0.7, 3, LOW],
];
