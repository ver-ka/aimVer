import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { DRILL_IDS, EYE, anglesTo, trackingAim, type Aim, type Target } from '../../../sim';
import { DEFAULT_DISPLAY } from '../../../store';
import { POP_MS } from '../../../render/pop';
import { CARD_MARKER, EXTRA_STILLS, MAP_STILL, STILL_BYTES_MAX, STILL_HEIGHT, STILL_LOOKS, STILL_NAMES, STILL_WIDTH, isStillLook, extraDisplay, isStillName, lookDisplay, stillScene, cardDisplay } from './scene';

const DEG = Math.PI / 180;

/**
 * Whether a target's whole silhouette is within a frame of vertical fov `fov` (16:9) looking along
 * `aim`, vertically and horizontally, and how far in front of the eye it is along the view axis.
 * The camera turns by yaw, then pitch (three's 'YXZ'), so undoing them in reverse gives camera space.
 */
function inView(t: Target, aim: Aim, fov: number): { vertical: boolean; horizontal: boolean; depth: number } {
  const x = t.x - EYE.x;
  const y = t.y - EYE.y;
  const z = t.z - EYE.z;
  const cy = Math.cos(aim.yaw * DEG);
  const sy = Math.sin(aim.yaw * DEG);
  const x1 = cy * x - sy * z;
  const z1 = sy * x + cy * z;
  const cp = Math.cos(aim.pitch * DEG);
  const sp = Math.sin(aim.pitch * DEG);
  const y2 = cp * y + sp * z1;
  const z2 = -sp * y + cp * z1;
  const depth = -z2;
  const ang = Math.asin(t.r / Math.hypot(x, y, z)) / DEG;
  const halfV = fov / 2;
  const halfH = Math.atan(Math.tan(halfV * DEG) * (STILL_WIDTH / STILL_HEIGHT)) / DEG;
  return {
    vertical: Math.abs(Math.atan2(y2, depth) / DEG) + ang <= halfV,
    horizontal: Math.abs(Math.atan2(x1, depth) / DEG) + ang <= halfH,
    depth,
  };
}

describe('still scenes', () => {
  it('names the drills in their order, then finder and custom', () => {
    expect(STILL_NAMES).toEqual([...DRILL_IDS, 'finder', 'custom']);
  });

  it.each(STILL_NAMES)('%s: at least one target, every one in front of the eye and wholly in frame', (name) => {
    const { targets, aim, fov } = stillScene(name);
    expect(targets.length).toBeGreaterThan(0);
    for (const t of targets) {
      expect(t.z).toBeLessThan(EYE.z);
      const v = inView(t, aim, fov);
      expect(v.depth).toBeGreaterThan(0);
      expect(v.vertical).toBe(true);
      expect(v.horizontal).toBe(true);
    }
  });

  it.each(STILL_NAMES)('%s: the same scene every time', (name) => {
    expect(stillScene(name)).toEqual(stillScene(name));
  });

  it('custom shows five live gridshot targets of radius 0.35', () => {
    const { targets } = stillScene('custom');
    expect(targets).toHaveLength(5);
    for (const t of targets) expect(t.r).toBe(0.35);
  });

  it('finder shows its centre target and one flick target', () => {
    const { targets } = stillScene('finder');
    expect(targets).toHaveLength(2);
    expect(targets[0]).toMatchObject({ x: EYE.x, y: EYE.y });
    expect(Math.hypot(targets[1].x - EYE.x, targets[1].y - EYE.y)).toBeGreaterThan(0);
  });

  it('tracking shows its target where the drill has it 1.2 s in, with seed 0x5717', () => {
    const { targets } = stillScene('tracking');
    expect(targets).toHaveLength(1);
    const at = anglesTo(targets[0].x, targets[0].y, targets[0].z);
    const want = trackingAim(0x5717, 1200);
    expect(at.yaw).toBeCloseTo(want.yaw, 9);
    expect(at.pitch).toBeCloseTo(want.pitch, 9);
    // Off its start (straight ahead): it has moved.
    expect(Math.hypot(want.yaw, want.pitch)).toBeGreaterThan(2);
  });

  it('the switching drills: three targets at one distance; switch tracking one in each lane and part drained, switch flicking spread over its area', () => {
    for (const name of ['switchtrack', 'switchflick'] as const) {
      const { targets, health } = stillScene(name);
      expect(targets).toHaveLength(3);
      for (const t of targets) expect(Math.hypot(t.x - EYE.x, t.y - EYE.y, t.z - EYE.z)).toBeCloseTo(14, 6);
      if (name === 'switchflick') expect(health).toBeUndefined();
    }
    // switch tracking: a target in each of the three lanes (6 degrees apart, centred on eye level), the yaws apart so no two touch
    const { targets, health } = stillScene('switchtrack');
    const at = targets.map((t) => anglesTo(t.x, t.y, t.z));
    expect(at.map((a) => Math.round(a.pitch)).sort((a, b) => a - b)).toEqual([-6, 0, 6]);
    const yaws = at.map((a) => a.yaw).sort((a, b) => a - b);
    expect(yaws[1] - yaws[0]).toBeGreaterThan(4);
    expect(yaws[2] - yaws[1]).toBeGreaterThan(4);
    expect(health).toHaveLength(3);
    const middle = [...targets].sort((p, q) => anglesTo(p.x, p.y, p.z).yaw - anglesTo(q.x, q.y, q.z).yaw)[1];
    const k = targets.indexOf(middle);
    // held 300 ms of its 500: 0.4 left
    expect(health![k]).toBeCloseTo(0.4, 9);
    expect(health!.filter((_, i) => i !== k)).toEqual([1, 1]);
    // switch flicking: inside the 40 by 15 degree area (half-extents 20 and 7.5), no two touching, at different heights and yaws
    const flick = stillScene('switchflick').targets.map((t) => anglesTo(t.x, t.y, t.z));
    for (const a of flick) {
      expect(Math.abs(a.yaw)).toBeLessThanOrEqual(20);
      expect(Math.abs(a.pitch)).toBeLessThanOrEqual(7.5);
    }
    for (let i = 0; i < 3; i++) for (let j = i + 1; j < 3; j++) expect(Math.hypot(flick[i].yaw - flick[j].yaw, flick[i].pitch - flick[j].pitch)).toBeGreaterThan(4);
    const fp = flick.map((a) => a.pitch);
    expect(Math.max(...fp) - Math.min(...fp)).toBeGreaterThan(5);
    const fy = flick.map((a) => a.yaw);
    expect(Math.max(...fy) - Math.min(...fy)).toBeGreaterThan(6);
  });

  it('isStillName', () => {
    for (const n of STILL_NAMES) expect(isStillName(n)).toBe(true);
    for (const n of ['', 'Gridshot', 'replay', 'gridshot ', '__proto__', 'toString']) expect(isStillName(n)).toBe(false);
  });

  // Node runs scripts/stills.mts by type stripping, so it imports nothing from the app and writes the
  // names and the cap out itself (pre-flight P24): they must stay what this module says.
  it("scripts/stills.mts has this module's names and byte cap", () => {
    const text = readFileSync('scripts/stills.mts', 'utf8');
    const names = /const NAMES = \[([^\]]*)\]/.exec(text)?.[1];
    const cap = /const BYTES_MAX = ([\d_]+);/.exec(text)?.[1];
    expect(names && [...names.matchAll(/'([^']+)'/g)].map((m) => m[1])).toEqual(STILL_NAMES);
    expect(cap && Number(cap.replaceAll('_', ''))).toBe(STILL_BYTES_MAX);
    const map = /const MAP = \{ file: '([^']+)', scene: '([^']+)', look: '([^']+)' \} as const;/.exec(text);
    expect(map?.slice(1)).toEqual([MAP_STILL.file, MAP_STILL.scene, MAP_STILL.look]);
  });

  it("MAP_STILL: the gridshot scene in the game's own look, under a file name no card's still has", () => {
    expect(isStillName(MAP_STILL.scene)).toBe(true);
    expect(isStillLook(MAP_STILL.look)).toBe(true);
    expect(lookDisplay(MAP_STILL.look)).toEqual(DEFAULT_DISPLAY);
    expect((STILL_NAMES as readonly string[]).includes(MAP_STILL.file)).toBe(false);
  });
  it('lookDisplay: default is DEFAULT_DISPLAY; outlined turns the outline on and nothing else; flat sets flat shading and nothing else', () => {
    expect(lookDisplay('default')).toEqual(DEFAULT_DISPLAY);
    const outlined = structuredClone(DEFAULT_DISPLAY);
    outlined.target.outline.on = true;
    expect(lookDisplay('outlined')).toEqual(outlined);
    expect(outlined).not.toEqual(DEFAULT_DISPLAY);
    const flat = structuredClone(DEFAULT_DISPLAY);
    flat.target.shading = 'flat';
    expect(lookDisplay('flat')).toEqual(flat);
    expect(flat).not.toEqual(DEFAULT_DISPLAY);
    // The shared default is not touched.
    expect(DEFAULT_DISPLAY.target.outline.on).toBe(false);
    expect(DEFAULT_DISPLAY.target.shading).toBe('lit');
  });

  it("cardDisplay: flat targets in the pure red marker over an arena of pure greys (the tint's k = R - G is 0 on each), the rest the defaults", () => {
    const d = cardDisplay();
    expect(CARD_MARKER).toBe('#ff0000');
    expect(d.target.shading).toBe('flat');
    expect(d.target.colour).toBe(CARD_MARKER);
    expect(d.target.outline.on).toBe(false);
    for (const k of ['walls', 'floor', 'grid', 'accent'] as const) {
      const c = d.map[k]!;
      expect(c, k).toMatch(/^#([0-9a-f]{2})\1\1$/);
    }
    expect(d.map.theme).toBe('dark');
    const rest = structuredClone(DEFAULT_DISPLAY);
    rest.target.shading = 'flat';
    rest.target.colour = CARD_MARKER;
    rest.map = { ...rest.map, theme: 'dark', walls: d.map.walls, floor: d.map.floor, grid: d.map.grid, accent: d.map.accent };
    expect(d).toEqual(rest);
    expect(DEFAULT_DISPLAY.target.colour).not.toBe(CARD_MARKER);
  });

  it('isStillLook', () => {
    for (const l of STILL_LOOKS) expect(isStillLook(l)).toBe(true);
    for (const l of ['', 'Default', 'flat ', '__proto__', 'toString', 3, null, undefined]) expect(isStillLook(l)).toBe(false);
  });

  // scripts/look.mts, like stills.mts, imports nothing from the app (pre-flight P24).
  it("scripts/look.mts has this module's names and looks", () => {
    const text = readFileSync('scripts/look.mts', 'utf8');
    const names = /const NAMES = \[([^\]]*)\]/.exec(text)?.[1];
    const looks = /const LOOKS = \[([^\]]*)\]/.exec(text)?.[1];
    expect(names && [...names.matchAll(/'([^']+)'/g)].map((m) => m[1])).toEqual(STILL_NAMES);
    expect(looks && [...looks.matchAll(/'([^']+)'/g)].map((m) => m[1])).toEqual([...STILL_LOOKS]);
  });
  it('extra stills: unique names that clash with no name-look file, rings at frozen ages inside the pop, early and late, lit and flat, outlined with a ring, and a white room', () => {
    const names = EXTRA_STILLS.map((e) => e.name);
    expect(new Set(names).size).toBe(names.length);
    const stems = new Set(STILL_NAMES.flatMap((n) => STILL_LOOKS.map((l) => `${n}-${l}`)));
    for (const e of EXTRA_STILLS) {
      expect(stems.has(e.name)).toBe(false);
      expect(isStillName(e.scene)).toBe(true);
      if (e.ringAge !== undefined) {
        expect(e.ringAge).toBeGreaterThan(0);
        expect(e.ringAge).toBeLessThan(POP_MS);
      }
    }
    const rings = EXTRA_STILLS.filter((e) => e.ringAge !== undefined);
    expect(rings.some((e) => e.look === 'default' && e.ringAge! <= 40)).toBe(true);
    expect(rings.some((e) => e.look === 'default' && e.ringAge! >= 80)).toBe(true);
    expect(rings.some((e) => e.look === 'flat' && e.ringAge! <= 40)).toBe(true);
    expect(rings.some((e) => e.look === 'flat' && e.ringAge! >= 80)).toBe(true);
    expect(rings.some((e) => e.look === 'outlined')).toBe(true);
    expect(EXTRA_STILLS.some((e) => e.theme === 'white room')).toBe(true);
    // Every ring still has targets to put a ring on, and the ring is over one of them.
    for (const e of rings) expect(stillScene(e.scene).targets.length).toBeGreaterThan(0);
  });

  it('extraDisplay: the look, and the extra map theme when it has one', () => {
    for (const e of EXTRA_STILLS) {
      const d = extraDisplay(e);
      const want = lookDisplay(e.look);
      want.map.theme = e.theme ?? want.map.theme;
      expect(d).toEqual(want);
    }
    expect(lookDisplay('default').map.theme).toBe('aimver');
  });

  it("scripts/look.mts has this module's extra stills", () => {
    const text = readFileSync('scripts/look.mts', 'utf8');
    const list = /const EXTRAS = \[([^\]]*)\]/.exec(text)?.[1];
    expect(list && [...list.matchAll(/'([^']+)'/g)].map((m) => m[1])).toEqual(EXTRA_STILLS.map((e) => `${e.name}:${e.scene}`));
  });
});
