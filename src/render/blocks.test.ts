import { describe, expect, it } from 'vitest';
import { EYE, PARAM_BOUNDS, VIEW_YAW_DEG, type DrillId } from '../sim';
import { BLOCKS, type Block } from './blocks';

const DEG = 180 / Math.PI;
const drills = Object.keys(PARAM_BOUNDS) as DrillId[];
/** Farthest a target's centre plane, and its far side, can be from the eye under any parameters. */
const MAX_DISTANCE = Math.max(...drills.map((d) => PARAM_BOUNDS[d].distance.max));
/** Largest radius a drill's bounds allow (clusters bound a start and an end radius). */
const maxRadius = (d: DrillId): number =>
  Math.max(...Object.entries(PARAM_BOUNDS[d] as Record<string, { max: number }>).filter(([k]) => /radius/i.test(k)).map(([, b]) => b.max));
const MAX_REACH = MAX_DISTANCE + Math.max(...drills.map(maxRadius));
/**
 * A target's whole disc stays inside VIEW_YAW_DEG at the horizon; raised to the highest pitch its
 * yaw extent widens a little, so scenery keeps this much more clear.
 */
const YAW_MARGIN_DEG = 2;

/** The four floor-plan corners of a block, relative to the eye: x to the right, f forwards. */
function corners([x, , z, w, , d]: Block): { x: number; f: number }[] {
  const out: { x: number; f: number }[] = [];
  for (const sx of [-1, 1]) for (const sz of [-1, 1]) out.push({ x: x + (sx * w) / 2 - EYE.x, f: -(z + (sz * d) / 2 - EYE.z) });
  return out;
}

/** Wholly to one side of every direction a target can be in. */
function outsideTheView(b: Block): boolean {
  const cs = corners(b);
  const oneSide = cs.every((c) => c.x > 0) || cs.every((c) => c.x < 0);
  return oneSide && cs.every((c) => c.f <= 0 || Math.abs(Math.atan2(c.x, c.f)) * DEG >= VIEW_YAW_DEG + YAW_MARGIN_DEG);
}

/** Wholly behind every target: past the farthest centre plane, and farther than any target reaches. */
function behindEveryTarget(b: Block): boolean {
  return corners(b).every((c) => c.f >= MAX_DISTANCE && Math.hypot(c.x, c.f) >= MAX_REACH);
}

describe('arena scenery', () => {
  it('reads the limits it guards against from the simulation', () => {
    expect(MAX_DISTANCE).toBe(16);
    expect(MAX_REACH).toBe(17.5);
    expect(VIEW_YAW_DEG).toBe(40);
  });

  it('never stands in front of a place a target can be', () => {
    for (const b of BLOCKS) expect(outsideTheView(b) || behindEveryTarget(b), `block at ${b.slice(0, 3).join(', ')}`).toBe(true);
  });

  it('the check itself rejects a block in the target area and one that straddles the centre line', () => {
    expect(outsideTheView([5, 0.75, -12, 1.5, 1.5, 1.5, 'low'])).toBe(false);
    expect(behindEveryTarget([5, 0.75, -12, 1.5, 1.5, 1.5, 'low'])).toBe(false);
    expect(outsideTheView([0, 3, -3, 30, 6, 1, 'low'])).toBe(false);
    expect(behindEveryTarget([8, 3, -11, 1.2, 6, 1.2, 'low'])).toBe(false);
  });

  it('blocks do not overlap each other and stay inside the 24-wide back wall', () => {
    for (let i = 0; i < BLOCKS.length; i++) {
      const [x, , z, w, , d] = BLOCKS[i];
      expect(Math.abs(x) + w / 2).toBeLessThanOrEqual(12);
      for (let j = i + 1; j < BLOCKS.length; j++) {
        const [x2, , z2, w2, , d2] = BLOCKS[j];
        const apart = Math.abs(x - x2) >= (w + w2) / 2 || Math.abs(z - z2) >= (d + d2) / 2;
        expect(apart, `${i} and ${j}`).toBe(true);
      }
    }
  });
});
