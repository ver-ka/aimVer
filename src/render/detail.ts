// Sphere detail that fits the screen (spec B2): a target's sphere is the coarsest of six meshes
// whose silhouette lies within DETAIL_ERROR_PX drawing-buffer pixels of a true sphere anywhere on
// the screen. Pure functions, nothing allocated per call.

/** Width segments of each level. The last is the sphere every target had before (48 × 32). */
export const DETAIL_LEVELS = [8, 12, 16, 24, 32, 48] as const;
export type DetailLevel = (typeof DETAIL_LEVELS)[number];

/** The largest gap allowed between a level's mesh and a true sphere, in drawing-buffer pixels. */
export const DETAIL_ERROR_PX = 0.5;

/** Height segments of a level: round(2n / 3). */
export function heightSegments(n: DetailLevel): number {
  return Math.round((2 * n) / 3);
}

/**
 * The angular circumradius of a face triangle at level n, in radians. The mesh's vertices lie on the
 * sphere, so its widest gap from the sphere is at a face's centre: 1 − cos of this angle, in radii.
 */
export function faceAngle(n: DetailLevel): number {
  const a = Math.PI / n;
  const b = Math.PI / (2 * heightSegments(n));
  return Math.sqrt(a * a + b * b);
}

/**
 * How much larger a flat projection draws a sphere at the frame's corner than at its centre:
 * 1 + tan²θ, with θ the angle from the view axis to the corner.
 */
export function edgeStretch(vfovRad: number, aspect: number): number {
  const t = Math.tan(vfovRad / 2) * Math.sqrt(1 + aspect * aspect);
  return 1 + t * t;
}

/** On-screen radius, in drawing-buffer pixels, of a sphere of radius r at distance d from the eye, seen at the centre. Infinity when the eye is inside it. */
export function projectedRadiusPx(r: number, d: number, vfovRad: number, bufferHeight: number): number {
  // Number.POSITIVE_INFINITY, not the global Infinity: V8's optimizing compiler keeps the global's value as a
  // boxed number, and then boxes every radius below as well, one heap number per target written.
  if (d <= r) return Number.POSITIVE_INFINITY;
  return ((r / Math.sqrt(d * d - r * r)) / Math.tan(vfovRad / 2)) * (bufferHeight / 2);
}

/** 1 − cos(faceAngle) per level, in DETAIL_LEVELS order. */
const GAP = DETAIL_LEVELS.map((n) => 1 - Math.cos(faceAngle(n)));

/**
 * The coarsest level whose mesh is within DETAIL_ERROR_PX of a true sphere of `radiusPx` anywhere on
 * the screen (`stretch` from edgeStretch); 48 when none is, or when the radius is not a number.
 */
export function sphereDetail(radiusPx: number, stretch: number): DetailLevel {
  const px = radiusPx * stretch;
  for (let i = 0; i < DETAIL_LEVELS.length; i++) if (px * GAP[i] <= DETAIL_ERROR_PX) return DETAIL_LEVELS[i];
  return 48;
}
