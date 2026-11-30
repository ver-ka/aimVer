/** Drawing-buffer size for a canvas of the given CSS size: device pixels, capped at 2x, at least 1. */
export function renderSize(cssW: number, cssH: number, dpr: number): { w: number; h: number } {
  const scale = Math.min(dpr, 2);
  return {
    w: Math.max(1, Math.round(cssW * scale)),
    h: Math.max(1, Math.round(cssH * scale)),
  };
}

/** Camera aspect from the CSS size, so the image is never stretched. */
export function aspectOf(cssW: number, cssH: number): number {
  return Math.max(1, cssW) / Math.max(1, cssH);
}
