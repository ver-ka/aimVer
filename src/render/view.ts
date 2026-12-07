/**
 * Drawing-buffer size for a canvas of the given CSS size: device pixels, capped at 2x, times the render
 * scale (spec C, after the cap), at least 1.
 */
export function renderSize(cssW: number, cssH: number, dpr: number, scale = 1): { w: number; h: number } {
  const cap = Math.min(dpr, 2);
  return {
    w: Math.max(1, Math.round(cssW * cap * scale)),
    h: Math.max(1, Math.round(cssH * cap * scale)),
  };
}

/** Camera aspect from the CSS size, so the image is never stretched. */
export function aspectOf(cssW: number, cssH: number): number {
  return Math.max(1, cssW) / Math.max(1, cssH);
}
