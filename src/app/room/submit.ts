// A room run's (or forfeit's) way to the submit route: sent at once, then after 1 s and 3 s, then every
// 5 s while the round's deadline allows, on `failed` and `offline`; `pending` (another call of this run
// is being judged) is asked again after 1 s. Never more than SUBMIT_SENDS_MAX sends that were not
// answered `pending` for one run (the server's ROOM_REPLAYS_SLOT_MAX); a `pending` takes no claim, so it
// is bounded by the deadline only (a claim lasts 10 s, the grace 20 s). `done` (the stored status), `too_fast` and every other refusal are final.

import type { Res, RoomRun, RoomSubmitError } from '../../account/backend';
import { MAX_SUBMIT_BYTES } from '../../account/wire';
import { ROOM_REPLAYS_SLOT_MAX } from '../../rooms/constants';
import type { RoomStatus } from '../../rooms/score';

/** The waits after the first and second failed sends; every later one is SUBMIT_RETRY_EVERY_MS. */
export const SUBMIT_RETRY_MS = [1000, 3000] as const;
export const SUBMIT_RETRY_EVERY_MS = 5000;
/** The wait after a `pending`. */
export const SUBMIT_PENDING_MS = 1000;
export const SUBMIT_SENDS_MAX = ROOM_REPLAYS_SLOT_MAX;

export interface SubmitDeps {
  /** The backend's roomSubmit; null with no backend (counted as `failed`). */
  send(run: RoomRun): Promise<Res<{ status: RoomStatus }, RoomSubmitError> | null>;
  /** The corrected clock is still before the round's deadline. */
  beforeDeadline(): boolean;
  sleep(ms: number): Promise<void>;
  /** One read of the room, after a final refusal or the last try. */
  refresh(): void;
}

/**
 * The stored status (`ok` and 409 `done` both carry it), or `dnf` when the round is gone (`closed`,
 * `not_roster`, `no_round`), the server refused for good (`too_fast`) or no try answered before the
 * deadline. A log over MAX_SUBMIT_BYTES, which the route refuses (`too_large`, final), goes as a forfeit
 * so the round need not wait for its deadline.
 */
export async function submitRoomRun(run: RoomRun, d: SubmitDeps): Promise<RoomStatus> {
  const body: RoomRun = run !== 'forfeit' && run.logGz.length > MAX_SUBMIT_BYTES ? 'forfeit' : run;
  let fails = 0;
  // `pending` takes no replay on the server, so it does not count toward SUBMIT_SENDS_MAX: only the deadline bounds it
  let sent = 0;
  for (;;) {
    const r = await d.send(body);
    if (r !== null && r.ok) return r.data.status;
    const error = r === null ? 'failed' : r.error;
    if (error !== 'failed' && error !== 'offline' && error !== 'pending') break;
    if (error !== 'pending' && ++sent >= SUBMIT_SENDS_MAX) break;
    const wait = error === 'pending' ? SUBMIT_PENDING_MS : (SUBMIT_RETRY_MS[fails] ?? SUBMIT_RETRY_EVERY_MS);
    if (error !== 'pending') fails++;
    await d.sleep(wait);
    if (!d.beforeDeadline()) break;
  }
  d.refresh();
  return 'dnf';
}
