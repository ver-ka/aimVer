/**
 * The finder's own endpoint measure, kept apart from the flicks drill's (a drill change under a new
 * RULES_VERSION must not change the finder). Angles in degrees, in the (yaw, pitch) plane.
 */

/** An angle difference wrapped to [-180, 180). */
export function wrapDeg(d: number): number {
  return d - 360 * Math.floor((d + 180) / 360);
}

/**
 * Distance from the start aim to the target centre, and the click's signed offset from the centre
 * along that axis (overshoot positive). Yaw differences are wrapped, so a hit after a full turn
 * measures as the hit it is.
 */
export function measureFlick(
  fromYaw: number, fromPitch: number, tYaw: number, tPitch: number, clickYaw: number, clickPitch: number,
  out: { distanceDeg: number; errDeg: number },
): void {
  const ay = wrapDeg(tYaw - fromYaw);
  const ap = tPitch - fromPitch;
  const d = Math.hypot(ay, ap);
  out.distanceDeg = d;
  out.errDeg = d === 0 ? 0 : (wrapDeg(clickYaw - tYaw) * ay + (clickPitch - tPitch) * ap) / d;
}
