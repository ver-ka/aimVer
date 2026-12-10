import { describe, expect, it } from 'vitest';
import { FREE_FOV_MAX, FREE_FOV_MIN, verticalFovDeg } from '../../sens/convert';
import { GAMES } from '../../sens/games';
import { VIEW_PITCH_DEG } from '../../sim';
import { HUD_BAND_PX } from './live';

// Where the highest spawnable target can show at 1440 × 900, at the crosshair's rest direction, against
// the HUD row's band (HUD_BAND_PX). A target's top edge is at most VIEW_PITCH_DEG above the rest direction
// (its centre is held VIEW_PITCH_DEG less its angular radius). The room's live place is one more entry
// in that row (RoomArena), so it reaches no lower than the solo HUD (the e2e measures both).

const H = 900;
const rad = Math.PI / 180;
/** The y of a point `pitch` degrees above the view's centre, for this vertical fov. */
const yAt = (vfov: number, pitch: number) => H / 2 - (H / 2) * (Math.tan(pitch * rad) / Math.tan((vfov / 2) * rad));

/** Every vertical fov the settings allow: the free fov's range, and each game's (its default when fixed). */
function vfovs(): number[] {
  const out = [verticalFovDeg(FREE_FOV_MIN, 'horizontal', 16 / 9), verticalFovDeg(FREE_FOV_MAX, 'horizontal', 16 / 9)];
  for (const g of GAMES) {
    const f = g.fov;
    const values = f.adjustable ? [f.min ?? f.default, f.max ?? f.default, f.default] : [f.default];
    for (const v of values) out.push(verticalFovDeg(v, f.axis, f.refAspect));
  }
  return out;
}

describe('the HUD band and the spawn area', () => {
  it('at the widest fov the settings allow, the highest target top is well below the band', () => {
    const widest = Math.max(...vfovs());
    expect(yAt(widest, VIEW_PITCH_DEG)).toBeGreaterThan(HUD_BAND_PX + 300);
  });

  it('at the default fov (103 horizontal) it is below the band', () => {
    expect(yAt(verticalFovDeg(103, 'horizontal', 16 / 9), VIEW_PITCH_DEG)).toBeGreaterThan(HUD_BAND_PX);
  });

  it('below about 95 horizontal the solo HUD band is already inside the spawn area (the narrowest fov puts targets above the view)', () => {
    const narrowest = Math.min(...vfovs());
    expect(yAt(narrowest, VIEW_PITCH_DEG)).toBeLessThan(0);
    expect(yAt(verticalFovDeg(90, 'horizontal', 16 / 9), VIEW_PITCH_DEG)).toBeLessThan(HUD_BAND_PX);
    expect(yAt(verticalFovDeg(96, 'horizontal', 16 / 9), VIEW_PITCH_DEG)).toBeGreaterThan(HUD_BAND_PX);
  });
});
