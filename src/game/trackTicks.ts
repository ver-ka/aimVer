/** Gap between tracking ticks while the aim stays on the target. */
export const TRACK_TICK_MS = 100;
/** A re-entry this soon after the last tick waits for the next due time, so flicking on and off cannot machine-gun. */
export const TRACK_REENTRY_MS = 50;

/**
 * When the tracking tick sounds: at once on landing on the target, then every TRACK_TICK_MS while on.
 * Driven by frames, so at most one tick per `step` and a long gap queues nothing. One per run.
 */
export function createTrackTicks(): { step(t: number, on: boolean): boolean } {
  let lastTick = -Infinity;
  let due = -Infinity;
  let wasOn = false;
  return {
    step(t, on) {
      let tick = false;
      if (on) {
        if (!wasOn) {
          tick = t - lastTick >= TRACK_REENTRY_MS;
          due = (tick ? t : lastTick) + TRACK_TICK_MS;
        } else if (t >= due) {
          tick = true;
          due += TRACK_TICK_MS;
          if (due <= t) due = t + TRACK_TICK_MS;
        }
        if (tick) lastTick = t;
      }
      wasOn = on;
      return tick;
    },
  };
}
