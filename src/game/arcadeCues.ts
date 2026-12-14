// The arcade sound cues of a running arcade run: each frame the session shows the layer to `see`,
// which plays a cue for what changed since the frame before.

import type { RunSound } from '../audio/sfx';
import type { Arcade } from '../sim/arcade/layer';

/** What the cues read of the layer: its counts, its queue, and whether it has ended. */
export type ArcadeView = Pick<Arcade, 'counts' | 'queue' | 'over' | 'stopped'>;

export interface ArcadeCues {
  /**
   * The layer as it is now. Plays one cue per kind that grew since the last call: send, block,
   * incoming (the queue grew), land, gold, tier, break, ko (`over` turned true) and win (`stopped`
   * turned true); shrugs and absorbs have none. The first call only records where things stand, and
   * a call with no sound (or one without cues) still moves that record on, so nothing plays late.
   * Allocation-free.
   */
  see(a: ArcadeView, sfx: RunSound | null): void;
}

export function createArcadeCues(): ArcadeCues {
  let seen = false;
  let sends = 0;
  let blocks = 0;
  let queued = 0;
  let lands = 0;
  let golds = 0;
  let tierUps = 0;
  let breaks = 0;
  let over = false;
  let stopped = false;
  return {
    see(a, sfx) {
      const c = a.counts;
      const q = a.queue.length;
      if (seen && sfx?.cue) {
        if (c.sends > sends) sfx.cue('send');
        if (c.blocks > blocks) sfx.cue('block');
        if (q > queued) sfx.cue('incoming');
        if (c.lands > lands) sfx.cue('land');
        if (c.golds > golds) sfx.cue('gold');
        if (c.tierUps > tierUps) sfx.cue('tier');
        if (c.breaks > breaks) sfx.cue('break');
        if (a.over && !over) sfx.cue('ko');
        if (a.stopped && !stopped) sfx.cue('win');
      }
      seen = true;
      sends = c.sends;
      blocks = c.blocks;
      queued = q;
      lands = c.lands;
      golds = c.golds;
      tierUps = c.tierUps;
      breaks = c.breaks;
      over = a.over;
      stopped = a.stopped;
    },
  };
}
