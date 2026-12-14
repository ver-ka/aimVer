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
 * over or stopped, or before the clock starts (`now` < 0).
 */
export function arcadeVisuals(state: Arcade, now: number): ArcadeVisuals {
  if (state.over || state.stopped || now < 0) return { fog: false, blackout: false };
  return { fog: state.activeUntil[FOG] > now, blackout: state.activeUntil[BLACKOUT] > now };
}

/**
 * Tells `on` each screen attack's change, once per change and never per frame. `see` is the per-frame
 * check; `clear` ends whatever is on (the run ended), saying nothing for what is already off.
 */
export function visualsWatcher(on: { fog(active: boolean): void; blackout(active: boolean): void }): { see(state: Arcade, now: number): void; clear(): void } {
  let fog = false;
  let blackout = false;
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
      const v = arcadeVisuals(state, now);
      set(v.fog, v.blackout);
    },
    clear() {
      set(false, false);
    },
  };
}
