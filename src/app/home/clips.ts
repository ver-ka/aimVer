import type { DrillId } from '../../sim';

// The home drill cards' hover clips: one short loop per drill, recorded from aimVer's own arena by
// /dev/clip/<drill> and scripts/clips.mts (npm run clips), committed as public/previews/<drill>.mp4.
// No three.js here: the home imports this module.

/** The clip's frame in pixels: the stills' (a drill card shows the clip in place of its still, centred, cover). */
export const CLIP_WIDTH = 640;
export const CLIP_HEIGHT = 360;
export const CLIP_FPS = 60;
/** Most bytes a clip file may have: 600 KiB. */
export const CLIP_BYTES_MAX = 614_400;

/** A clip's length: 4 s, or 5 s for the drills that need longer to read (tracking's path, clusters' sweep). */
export function clipMs(drill: DrillId): number {
  return drill === 'tracking' || drill === 'clusters' ? 5000 : 4000;
}

/** Where the home loads a drill's clip from. */
export function clipSrc(drill: DrillId): string {
  return `/previews/${drill}.mp4`;
}
