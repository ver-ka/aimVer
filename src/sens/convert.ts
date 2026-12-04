import type { GameDef } from './games';

export const DEFAULT_FOV = { axis: 'horizontal', refAspect: 16 / 9, value: 103 } as const;
/** Field of view range when no game is selected, on DEFAULT_FOV's axis. */
export const FREE_FOV_MIN = 30;
export const FREE_FOV_MAX = 170;

export function isValidPositive(n: unknown): n is number {
  return typeof n === 'number' && Number.isFinite(n) && n > 0;
}

function positive(name: string, n: unknown): number {
  if (!isValidPositive(n)) throw new RangeError(`${name} must be a finite number greater than 0`);
  return n;
}

/** Degrees turned per mouse count for a given cm per 360 and DPI. */
export function degPerCount(cm360: number, dpi: number): number {
  positive('cm360', cm360);
  positive('dpi', dpi);
  return 360 / ((cm360 / 2.54) * dpi);
}

/** Centimetres of mouse travel for a full turn at the game's in-game sens. */
export function cm360FromSens(game: GameDef, sens: number, dpi: number): number {
  positive('yaw', game.yaw);
  positive('sens', sens);
  positive('dpi', dpi);
  return (360 / (game.yaw * sens * dpi)) * 2.54;
}

/** In-game sens that gives the requested cm per 360. Inverse of cm360FromSens. */
export function sensFromCm360(game: GameDef, cm360: number, dpi: number): number {
  positive('yaw', game.yaw);
  positive('cm360', cm360);
  positive('dpi', dpi);
  return degPerCount(cm360, dpi) / game.yaw;
}

/** Vertical field of view in degrees from a horizontal or vertical value at refAspect (width / height). */
export function verticalFovDeg(
  fov: number,
  axis: 'horizontal' | 'vertical',
  refAspect: number,
): number {
  positive('fov', fov);
  positive('refAspect', refAspect);
  if (axis === 'vertical') return fov;
  const half = (fov * Math.PI) / 360;
  return (2 * Math.atan(Math.tan(half) / refAspect) * 180) / Math.PI;
}

/** In-game sens as the app shows it: three decimals, trailing zeros trimmed. */
export function formatSens(v: number): string {
  return String(Number(v.toFixed(3)));
}
