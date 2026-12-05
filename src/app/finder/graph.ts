// The finder dashboard's graph, the parts that are plain geometry (EstimateGraph draws them). Pure.

/** A found or flat result's dot, px. */
export const DOT_R = 4.5;
/**
 * A result whose neighbours do not share its band (a run of one: alone, or beside an edge) draws its
 * range as a bar this wide, wider than its dot, so the range still shows around it.
 */
export const LONE_BAND_W = 14;
/** Room a session number needs from the one before it on the x axis, px. */
export const X_TICK_GAP = 24;

/** A lone result's range bar: centred on its dot at `cx`, from `yHigh` (top) to `yLow`, at least 1 px tall. */
export function loneBand(cx: number, yHigh: number, yLow: number): { x: number; y: number; width: number; height: number } {
  return { x: cx - LONE_BAND_W / 2, y: yHigh, width: LONE_BAND_W, height: Math.max(1, yLow - yHigh) };
}

/**
 * The session numbers the x axis marks: only sessions that have a point (another setup's session keeps
 * its place on the axis, as a gap, but no number), oldest first, each at least `gap` px from the one
 * before; the newest is always marked, in place of a neighbour too close to it. `ns` ascending, `x` maps
 * a session number to px.
 */
export function sessionTicks(ns: readonly number[], x: (n: number) => number, gap = X_TICK_GAP): number[] {
  const out: number[] = [];
  for (const n of ns) {
    if (out.length === 0 || x(n) - x(out[out.length - 1]) >= gap) out.push(n);
  }
  const last = ns[ns.length - 1];
  if (last !== undefined && out[out.length - 1] !== last) {
    while (out.length > 1 && x(last) - x(out[out.length - 1]) < gap) out.pop();
    out.push(last);
  }
  return out;
}
