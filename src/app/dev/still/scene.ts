import { FinderBlock, blockConfig } from '../../../finder';
import { DRILL_IDS, Run, anglesTo, resolveParams, type Aim, type DrillId, type DrillParamsOf, type Target } from '../../../sim';

// The home cards' stills: one scene per drill, the finder and custom mode, drawn by the arena on
// /dev/still/<name> and saved as WebP by scripts/stills.mts. Pure: the same scene every call.
//
// The cards show a still at low opacity behind their text, so each scene is framed for large,
// plain silhouettes: a narrow fov on the targets that say what the drill is, aimed a little off
// them, with the targets kept inside the middle of the frame (a card crops its sides).

export type StillName = DrillId | 'finder' | 'custom';

export const STILL_NAMES: readonly StillName[] = [...DRILL_IDS, 'finder', 'custom'];
/** The still's size in pixels (drawn at devicePixelRatio 1). */
export const STILL_WIDTH = 640;
export const STILL_HEIGHT = 360;
/** WebP quality the page encodes at. */
export const STILL_QUALITY = 0.6;
/** Most bytes a still file may have: 24 KiB. */
export const STILL_BYTES_MAX = 24_576;

/** What one still draws: these targets, seen along `aim` with a vertical fov of `fov` degrees. */
export interface StillScene {
  targets: readonly Target[];
  aim: Aim;
  fov: number;
}

const SEED = 0x5717;
const RUN_MS = 30000;
/** The turn per mouse count of the clicks below; small, so a turn lands on a target's centre. */
const DEG_PER_COUNT = 0.022;
/** Between two clicks: past the finder's anticipation window. */
const CLICK_MS = 400;

/** A Run or a FinderBlock: driven by mouse moves and clicks at run times. */
interface Driven {
  readonly aim: Aim;
  move(t: number, dx: number, dy: number): void;
  down(t: number): boolean;
  targets(): readonly Target[];
}

/**
 * `clicks` hits, turned onto with whole mouse counts as a player would, on the targets up in turn
 * (the first, then the second, ...); then a copy of the targets up (a drill moves and reuses its own).
 */
function play(d: Driven, clicks: number): Target[] {
  for (let k = 0; k < clicks; k++) {
    const up = d.targets();
    const t = up[k % up.length];
    const a = anglesTo(t.x, t.y, t.z);
    const ms = (k + 1) * CLICK_MS;
    d.move(ms, Math.round((d.aim.yaw - a.yaw) / DEG_PER_COUNT), Math.round((d.aim.pitch - a.pitch) / DEG_PER_COUNT));
    d.down(ms);
  }
  return d.targets().map((t) => ({ ...t }));
}

function run<D extends DrillId>(drill: D, params?: Partial<DrillParamsOf[D]>): Run {
  return new Run({ drill, seed: SEED, durationMs: RUN_MS, degPerCount: DEG_PER_COUNT, params });
}

const finderBlock = () => new FinderBlock(blockConfig(SEED, DEG_PER_COUNT));

export function stillScene(name: StillName): StillScene {
  switch (name) {
    // One hit in: the three targets make an L on the grid's cells (at the start they stand in a line).
    case 'gridshot':
      return { targets: play(run('gridshot'), 1), aim: { yaw: -1.5, pitch: 2.5 }, fov: 18 };
    // The drill's two places at once: the centre target and its sixth outer target, a long flick to the left.
    case 'flicks':
      return { targets: [...play(run('flicks'), 0), ...play(run('flicks'), 11)], aim: { yaw: 9.1, pitch: -1.2 }, fov: 18 };
    // Fifteen hits in, four of the six small targets stand apart in the middle of the arena: close on
    // them, so they read as small against the wall's grid (the other two are out of frame).
    case 'precision':
      return { targets: play(run('precision'), 15).slice(1, 5), aim: { yaw: -0.7, pitch: 0.6 }, fov: 14 };
    // 1.2 s in, close on the target, a little off it, with a pillar behind it.
    case 'tracking': {
      const r = run('tracking');
      r.advance(1200);
      return { targets: play(r, 0), aim: { yaw: 23.5, pitch: -3 }, fov: 14 };
    }
    // The whole first wave.
    case 'clusters':
      return { targets: play(run('clusters'), 0), aim: { yaw: 0.3, pitch: 3.2 }, fov: 28 };
    // The centre target and one flick target: the fifth, larger than the centre, just to its left.
    case 'finder':
      return { targets: [...play(finderBlock(), 0), ...play(finderBlock(), 9)], aim: { yaw: 3.3, pitch: 0.5 }, fov: 12 };
    // A preset of gridshot that is not the default: five live targets of radius 0.35.
    case 'custom':
      return { targets: play(run('gridshot', resolveParams('gridshot', { live: 5, radius: 0.35 })), 0), aim: { yaw: 1, pitch: 0 }, fov: 20 };
  }
}

export function isStillName(v: string): v is StillName {
  return (STILL_NAMES as readonly string[]).includes(v);
}
