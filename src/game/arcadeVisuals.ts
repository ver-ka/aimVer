import type { Arcade } from '../sim/arcade/layer';
import { ATTACK_KINDS } from '../sim/arcade/types';

/** The fog attack's scene fog, in world units (normal is 22 / 60). Tune by eye. */
export const FOG_ATTACK_NEAR = 6;
export const FOG_ATTACK_FAR = 16;

const FOG = ATTACK_KINDS.indexOf('fog');
const BLACKOUT = ATTACK_KINDS.indexOf('blackout');

/** Which screen attacks are on at run time `now`. */
export interface ArcadeVisuals {
  fog: boolean;
  blackout: boolean;
}

/**
 * The screen attacks active at run time `now`: an attack is on only while its `activeUntil` is above
 * `now` (a knockout leaves stale ends behind, so a nonzero end proves nothing), and none once the run is
 * over or stopped, or before the clock starts (`now` < 0). Written into `out`, which is returned: the
 * per-frame caller passes one it reuses, so nothing is allocated.
 */
export function arcadeVisuals(state: Arcade, now: number, out: ArcadeVisuals = { fog: false, blackout: false }): ArcadeVisuals {
  const live = !state.over && !state.stopped && now >= 0;
  out.fog = live && state.activeUntil[FOG] > now;
  out.blackout = live && state.activeUntil[BLACKOUT] > now;
  return out;
}

/**
 * Tells `on` each screen attack's change, once per change and never per frame. `see` is the per-frame
 * check; `clear` ends whatever is on (the run ended), saying nothing for what is already off.
 */
export function visualsWatcher(on: { fog(active: boolean): void; blackout(active: boolean): void }): { see(state: Arcade, now: number): void; clear(): void } {
  let fog = false;
  let blackout = false;
  /** `see`'s reading, reused every frame. */
  const seen: ArcadeVisuals = { fog: false, blackout: false };
  const set = (f: boolean, b: boolean): void => {
    if (f !== fog) {
      fog = f;
      on.fog(f);
    }
    if (b !== blackout) {
      blackout = b;
      on.blackout(b);
    }
  };
  return {
    see(state, now) {
      arcadeVisuals(state, now, seen);
      set(seen.fog, seen.blackout);
    },
    clear() {
      set(false, false);
    },
  };
}
