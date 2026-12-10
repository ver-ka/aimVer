// The room page's timers, as a plain object over an injected clock, so they test under fake timers:
// the `room_seen` ping, the poll while the bus is down, and the read at a round's deadline.

import { CHANNEL_DOWN_MS, POLL_MS, SEEN_EVERY_MS } from '../../rooms/constants';

type Timer = ReturnType<typeof setTimeout>;

/**
 * The slow read while the bus is up but a member is missing from presence: their Realtime may be down
 * while their pings keep them present on the server, and only a read brings their `seenAt` here.
 */
export const SLOW_READ_MS = 10000;

export interface RoomScheduleDeps {
  /** The corrected server clock (epoch ms). */
  now(): number;
  setTimeout(f: () => void, ms: number): Timer;
  clearTimeout(t: Timer): void;
  read(): void;
  seen(): void;
}

export interface RoomSchedule {
  /** The bus's state. Down for CHANNEL_DOWN_MS starts a read every POLL_MS until it is up again. */
  busUp(up: boolean): void;
  /** Whether to read every SLOW_READ_MS (a member missing from presence); only while the bus is not down. */
  slow(on: boolean): void;
  /** The open round's deadline (server epoch ms), or null: one read once it passes. The same deadline again is not read again. */
  deadline(at: number | null): void;
  stop(): void;
}

/** `seen()` runs every SEEN_EVERY_MS from the start until `stop`. */
export function roomSchedule(deps: RoomScheduleDeps): RoomSchedule {
  let stopped = false;
  let seenTimer: Timer | null = null;
  let downTimer: Timer | null = null;
  let pollTimer: Timer | null = null;
  let down = false;
  let deadlineTimer: Timer | null = null;
  let deadlineAt: number | null = null;
  let deadlineDone: number | null = null;
  let slowOn = false;
  let slowTimer: Timer | null = null;

  const clear = (t: Timer | null): null => {
    if (t !== null) deps.clearTimeout(t);
    return null;
  };

  const seenLoop = (): void => {
    seenTimer = deps.setTimeout(() => {
      if (stopped) return;
      seenLoop();
      deps.seen();
    }, SEEN_EVERY_MS);
  };

  const pollLoop = (): void => {
    pollTimer = deps.setTimeout(() => {
      if (stopped || !down) return;
      pollLoop();
      deps.read();
    }, POLL_MS);
  };

  const slowLoop = (): void => {
    slowTimer = clear(slowTimer);
    if (stopped || !slowOn || down) return;
    slowTimer = deps.setTimeout(() => {
      slowTimer = null;
      if (stopped || !slowOn || down) return;
      slowLoop();
      deps.read();
    }, SLOW_READ_MS);
  };

  const armDeadline = (): void => {
    deadlineTimer = clear(deadlineTimer);
    const at = deadlineAt;
    if (at === null || stopped) return;
    deadlineTimer = deps.setTimeout(() => {
      deadlineTimer = null;
      if (stopped || deadlineAt !== at) return;
      // The corrected clock may have moved since this was set: wait out the rest.
      if (deps.now() < at) return armDeadline();
      deadlineDone = at;
      deadlineAt = null;
      deps.read();
    }, Math.max(0, at - deps.now()));
  };

  seenLoop();

  return {
    busUp(up) {
      if (stopped) return;
      if (up) {
        down = false;
        downTimer = clear(downTimer);
        pollTimer = clear(pollTimer);
        if (slowTimer === null) slowLoop();
        return;
      }
      if (down) return;
      down = true;
      slowTimer = clear(slowTimer);
      downTimer = deps.setTimeout(() => {
        downTimer = null;
        if (!stopped && down) pollLoop();
      }, CHANNEL_DOWN_MS);
    },
    slow(on) {
      if (stopped || on === slowOn) return;
      slowOn = on;
      slowLoop();
    },
    deadline(at) {
      if (stopped || at === deadlineAt) return;
      if (at !== null && at === deadlineDone) return;
      deadlineAt = at;
      armDeadline();
    },
    stop() {
      stopped = true;
      seenTimer = clear(seenTimer);
      downTimer = clear(downTimer);
      pollTimer = clear(pollTimer);
      deadlineTimer = clear(deadlineTimer);
      slowTimer = clear(slowTimer);
    },
  };
}
