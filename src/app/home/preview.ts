/**
 * Whether a home drill card may play its clip: not with reduced motion, nor on a device that cannot
 * hover (a touch screen keeps the still). `match` answers a media query, `(q) => matchMedia(q).matches`
 * in the page.
 */
export function previewAllowed(match: (query: string) => boolean): boolean {
  return !match('(prefers-reduced-motion: reduce)') && !match('(hover: none)');
}
