import { readFileSync } from 'node:fs';
import { describe, expect, test } from 'vitest';
import { DRILL_IDS, anglesTo, type Target } from '../../../sim';
import { POP_MS } from '../../../render/pop';
import { stillScene } from '../still/scene';
import { CLIP_BYTES_MAX, CLIP_FPS, CLIP_HEIGHT, CLIP_WIDTH, clipAimEnds, clipFov, clipFrames, clipInput, clipMs, clipPlayer, trackingSeamError, type ClipFrame } from './scene';

const CLICKERS = DRILL_IDS.filter((d) => d !== 'tracking');
const FRAME_MS = 1000 / CLIP_FPS;

const places = (l: readonly Target[]) => l.map(({ x, y, z, r }) => ({ x, y, z, r })).sort((a, b) => a.x - b.x || a.y - b.y || a.z - b.z);

/** Every frame of a drill's clip, each with a copy of its targets. */
function frames(d: (typeof DRILL_IDS)[number]): ClipFrame[] {
  const player = clipPlayer(clipInput(d));
  const out: ClipFrame[] = [];
  for (let k = 0; k < player.frames; k++) {
    const f = player.step();
    out.push({ ...f, targets: f.targets.map((t) => ({ ...t })) });
  }
  return out;
}

describe('clip scenes', () => {
  test('every drill has a clip length of 4 or 5 s and a whole number of frames', () => {
    for (const d of DRILL_IDS) {
      expect([4000, 5000]).toContain(clipMs(d));
      expect(((clipMs(d) * CLIP_FPS) / 1000) % 1).toBe(0);
      expect(clipFrames(d)).toBe((clipMs(d) * CLIP_FPS) / 1000);
    }
  });

  test('a clip scene is the same every call (seeded input)', () => {
    for (const d of DRILL_IDS) expect(clipInput(d)).toEqual(clipInput(d));
  });

  test('the aim ends within 2 degrees of where it starts, so the loop seam is soft', () => {
    for (const d of DRILL_IDS) {
      const { start, end } = clipAimEnds(d);
      expect(Math.hypot(end.yaw - start.yaw, end.pitch - start.pitch)).toBeLessThanOrEqual(2);
    }
  });

  test("a clip is the still's size and fov, so a card can swap one for the other", () => {
    expect([CLIP_WIDTH, CLIP_HEIGHT]).toEqual([640, 360]);
    for (const d of DRILL_IDS) expect(clipFov(d)).toBe(stillScene(d).fov);
  });

  test.each(DRILL_IDS)('%s: targets are up from the first frame to the last, and the input is whole mouse counts in time order', (d) => {
    const input = clipInput(d);
    let last = -Infinity;
    for (const [t, kind, dx, dy] of input.evs) {
      expect(t).toBeGreaterThanOrEqual(last);
      last = t;
      expect([0, 1]).toContain(kind);
      expect(Number.isInteger(dx) && Number.isInteger(dy)).toBe(true);
    }
    const all = frames(d);
    expect(all).toHaveLength(clipFrames(d));
    for (const f of all) expect(f.targets.length).toBeGreaterThan(0);
  });

  // The clicking drills open on their still: the still's run played up to it, the aim on its camera.
  test.each(['gridshot', 'precision', 'clusters'] as const)("%s: the first frame is the still: its camera, its targets up, no hit ring", (d) => {
    const input = clipInput(d);
    const still = stillScene(d);
    const [first] = frames(d);
    expect(first.t).toBe(input.fromMs);
    expect(Math.abs(first.aim.yaw - still.aim.yaw)).toBeLessThanOrEqual(input.cfg.degPerCount / 2);
    expect(Math.abs(first.aim.pitch - still.aim.pitch)).toBeLessThanOrEqual(input.cfg.degPerCount / 2);
    const up = places(first.targets).map((t) => JSON.stringify(t));
    for (const t of places(still.targets)) expect(up).toContain(JSON.stringify(t));
    // no click within a ring's life before the first frame
    expect(input.evs.some(([t, kind]) => kind === 1 && t > input.fromMs - POP_MS && t <= input.fromMs)).toBe(false);
  });

  test("flicks: the first frame is the still's camera on its centre target, whose click brings the still's outer target", () => {
    const input = clipInput('flicks');
    const [centre, outer] = stillScene('flicks').targets;
    const { aim } = stillScene('flicks');
    const all = frames('flicks');
    expect(Math.abs(all[0].aim.yaw - aim.yaw)).toBeLessThanOrEqual(input.cfg.degPerCount / 2);
    expect(Math.abs(all[0].aim.pitch - aim.pitch)).toBeLessThanOrEqual(input.cfg.degPerCount / 2);
    expect(places(all[0].targets)).toEqual(places([centre]));
    const hit = all.findIndex((f) => f.pops.length > 0);
    expect(hit).toBeGreaterThan(0);
    expect(hit * FRAME_MS).toBeLessThan(500);
    expect(places(all[hit].targets)).toEqual(places([outer]));
  });

  test.each(CLICKERS)('%s: every click in the clip lands (competent play), several of them, none ringing at the seam', (d) => {
    const input = clipInput(d);
    const end = input.fromMs + clipMs(d);
    const clicks = input.evs.filter(([t, kind]) => kind === 1 && t > input.fromMs && t <= end).map(([t]) => t);
    const pops = frames(d).reduce((n, f) => n + f.pops.length, 0);
    expect(clicks.length).toBeGreaterThanOrEqual(5);
    expect(pops).toBe(clicks.length);
    // the last click's ring is over by the last frame, as the first frame has none
    expect(Math.max(...clicks)).toBeLessThanOrEqual(end - FRAME_MS - POP_MS);
  });

  // The loop's last frame is the frame before its first: the same targets where the run's own state
  // allows it (gridshot's grid and flicks' centre come round again), and the aim on the same spot.
  test.each(['gridshot', 'flicks'] as const)('%s: the last frame shows the targets the clip opened on', (d) => {
    const all = frames(d);
    expect(places(all[all.length - 1].targets)).toEqual(places(all[0].targets));
  });

  test('tracking: the target ends within a degree of where it starts, moving the same way', () => {
    const input = clipInput('tracking');
    expect(trackingSeamError(input.cfg.seed, input.fromMs)).toBeLessThanOrEqual(0.15);
    const at = frames('tracking').map((f) => anglesTo(f.targets[0].x, f.targets[0].y, f.targets[0].z));
    const [first, second] = at;
    const [before, last] = at.slice(-2);
    expect(Math.hypot(last.yaw - first.yaw, last.pitch - first.pitch)).toBeLessThanOrEqual(1);
    // The step into the seam (last frame to first) is like the step out of it (first to second).
    const into = { yaw: first.yaw - last.yaw, pitch: first.pitch - last.pitch };
    const out = { yaw: second.yaw - first.yaw, pitch: second.pitch - first.pitch };
    expect(Math.hypot(into.yaw - out.yaw, into.pitch - out.pitch)).toBeLessThanOrEqual(0.2);
    expect(Math.hypot(last.yaw - before.yaw, last.pitch - before.pitch)).toBeGreaterThan(0);
  });

  // Node runs scripts/clips.mts by type stripping, so it imports nothing from the app and writes the
  // names and the cap out itself: they must stay what the app says.
  test("scripts/clips.mts has the drills and this module's byte cap", () => {
    const text = readFileSync('scripts/clips.mts', 'utf8');
    const names = /const DRILLS = \[([^\]]*)\]/.exec(text)?.[1];
    const cap = /const BYTES_MAX = ([\d_]+);/.exec(text)?.[1];
    expect(names && [...names.matchAll(/'([^']+)'/g)].map((m) => m[1])).toEqual(DRILL_IDS);
    expect(cap && Number(cap.replaceAll('_', ''))).toBe(CLIP_BYTES_MAX);
  });
});
