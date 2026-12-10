// A room run's (or forfeit's) way to the submit route: only `failed` and `offline` are tried again,
// after 1 s and then 3 s, while the round's deadline allows; every other answer is final.

import type { Res, RoomRun, RoomSubmitError } from '../../account/backend';
import { MAX_SUBMIT_BYTES } from '../../account/wire';
import type { RoomStatus } from '../../rooms/score';

export const SUBMIT_RETRY_MS = [1000, 3000] as const;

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
 * `not_roster`, `no_round`) or no try answered. A log over MAX_SUBMIT_BYTES, which the route refuses
 * (`too_large`, final), goes as a forfeit so the round need not wait for its deadline.
 */
export async function submitRoomRun(run: RoomRun, d: SubmitDeps): Promise<RoomStatus> {
  const body: RoomRun = run !== 'forfeit' && run.logGz.length > MAX_SUBMIT_BYTES ? 'forfeit' : run;
  for (let i = 0; ; i++) {
    const r = await d.send(body);
    if (r !== null && r.ok) return r.data.status;
    if (r !== null && r.error !== 'failed' && r.error !== 'offline') break;
    if (i >= SUBMIT_RETRY_MS.length) break;
    await d.sleep(SUBMIT_RETRY_MS[i]);
    if (!d.beforeDeadline()) break;
  }
  d.refresh();
  return 'dnf';
}
