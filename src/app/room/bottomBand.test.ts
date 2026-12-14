import { describe, expect, it } from 'vitest';
import { FREE_FOV_MAX, FREE_FOV_MIN, verticalFovDeg } from '../../sens/convert';
import { GAMES } from '../../sens/games';
import { DEFAULT_PARAMS, VIEW_PITCH_DEG } from '../../sim';
import { MOVE_RANGE_DEG, angularRadiusDeg, minPitchDeg, waveRadius, waveRoom, type WaveRoom } from '../../sim/params';
import { EYE } from '../../sim/types';
import { BIG_MUL, DESPERATE_HEALTH } from '../../sim/arcade/tuning';
import { hpDanger, recapText } from './arcadeBand';
import { BOTTOM_BAND_PX, HUD_BAND_PX } from './live';

// The bottom band against the lowest spawnable target at 1440 x 900, as hudBand.test.ts does for the top:
// at every fov where the top band already clears the highest target, the lowest target's bottom edge
// (every arcade drill at default params, with drift and the big power-up's radius) stays above the band.

const H = 900;
const rad = Math.PI / 180;
const yAt = (vfov: number, pitch: number) => H / 2 - (H / 2) * (Math.tan(pitch * rad) / Math.tan((vfov / 2) * rad));

function vfovs(): number[] {
  const out = [verticalFovDeg(FREE_FOV_MIN, 'horizontal', 16 / 9), verticalFovDeg(FREE_FOV_MAX, 'horizontal', 16 / 9)];
  for (const g of GAMES) {
    const f = g.fov;
    const values = f.adjustable ? [f.min ?? f.default, f.max ?? f.default, f.default] : [f.default];
    for (const v of values) out.push(verticalFovDeg(v, f.axis, f.refAspect));
  }
  return out;
}

// Arcade rounds always play the built-in drill's default params (rooms/settings.ts builtin(): resolveParams(drill); a code drill refuses arcade), so default params are the whole space.
/** How far below the rest direction a target's bottom edge can reach (degrees), per arcade drill: the lowest centre, less the angular radius at the big power-up's size, less a drift's slide. */
function lowestEdges(): Record<string, number> {
  const g = DEFAULT_PARAMS.gridshot;
  const f = DEFAULT_PARAMS.flicks;
  const p = DEFAULT_PARAMS.precision;
  const t = DEFAULT_PARAMS.tracking;
  const c = DEFAULT_PARAMS.clusters;
  const edge = (centre: number, r: number, d: number, mul: number, drift: number) => -centre + angularRadiusDeg(r * mul, d) + drift;
  const gridLow = Math.atan(((g.rows - 1) / 2 * g.spacingY) / g.distance) / rad;
  const room: WaveRoom = { ang: 0, yaw: 0, low: 0, high: 0 };
  let clusters = 0;
  for (let k = 0; k < 3; k++) {
    waveRoom(c, k, room);
    clusters = Math.max(clusters, edge(room.low, waveRadius(c, k), c.distance, BIG_MUL, 0));
  }
  return {
    gridshot: edge(-gridLow, g.radius, g.distance, BIG_MUL, MOVE_RANGE_DEG),
    flicks: edge(Math.max(-f.maxPitchDeg, minPitchDeg(f.radius, f.distance)), f.radius, f.distance, BIG_MUL, MOVE_RANGE_DEG),
    precision: edge(Math.max(-p.spreadPitchDeg, minPitchDeg(p.radius, p.distance)), p.radius, p.distance, BIG_MUL, MOVE_RANGE_DEG),
    tracking: edge(-Math.min(t.rangePitchDeg, -minPitchDeg(t.radius, t.distance)), t.radius, t.distance, BIG_MUL, 0),
    clusters,
  };
}

describe('the bottom band and the spawn area', () => {
  it('sits within its bound: 16 px up and at most BOTTOM_BAND_PX in all', () => {
    expect(BOTTOM_BAND_PX).toBeLessThanOrEqual(HUD_BAND_PX);
    expect(BOTTOM_BAND_PX).toBeGreaterThan(16);
  });

  it('where the top band clears the highest target, the bottom band clears the lowest', () => {
    const deepest = Math.max(...Object.values(lowestEdges()));
    expect(deepest).toBeGreaterThan(0);
    const clear = vfovs().filter((v) => yAt(v, VIEW_PITCH_DEG) > HUD_BAND_PX);
    expect(clear.length).toBeGreaterThan(0);
    for (const v of clear) expect(yAt(v, -deepest)).toBeLessThan(H - BOTTOM_BAND_PX);
  });

  it('the floor still limits every drill (EYE height is the bound the numbers rest on)', () => {
    expect(EYE.y).toBeGreaterThan(0);
  });
});

describe('recapText', () => {
  it('reads the run from the arcade state', () => {
    const state = { bestCombo: 24, counts: { sends: 7, blocks: 2, lands: 3, golds: 2 } };
    expect(recapText(state)).toBe('best combo 24 · sent 7 · blocked 2 · took 3 · golds 2');
  });
});

describe('hpDanger', () => {
  it('is true only in knockout below DESPERATE_HEALTH', () => {
    expect(hpDanger('knockout', DESPERATE_HEALTH - 1)).toBe(true);
    expect(hpDanger('knockout', DESPERATE_HEALTH)).toBe(false);
    expect(hpDanger('knockout', 100)).toBe(false);
    expect(hpDanger('score', 1)).toBe(false);
  });
});
