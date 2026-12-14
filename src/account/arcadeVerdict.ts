// The arcade half of a room run's judging (src/server/rooms.ts judgeRoomRun, arcade rounds only): the
// run's log and the round's room_attacks rows and results must agree in both directions, or the run is
// void. A sender's rows must be sends its replay made; a victim's incoming events must be rows aimed at
// them, and every row aimed at them in time must be in their log; a last-standing stop must come after
// every other roster player is out. A forged row (one no replay sent) voids its sender at their own
// submit; a victim who played under it passes, since the row exists. Pure: no I/O.

import { EV_INCOMING, EV_STOP, replayRun, unpackIncoming, type RunLog, type Send } from '../sim';
import { STANDING_ALIVE } from '../sim/arcade/tuning';
import type { ServerStore } from '../server/store';

/**
 * How long after a row aimed at a player is inserted (its server run time, `atMs`) their log must
 * hold it. A row whose window outlasts the run (atMs + VICTIM_WINDOW_MS > the run's end) is not
 * required: the run may have ended first.
 */
export const VICTIM_WINDOW_MS = 5000;

/**
 * How long before a row aimed at a player was inserted (`atMs`) their log may hold it. An honest
 * client logs a row only after fetching it, so at t >= atMs - its clock offset's error, and ClockSync
 * keeps that error under half the lowest round trip it saw (created_at is set before the insert
 * commits, so the row is never fetched before atMs on the server's clock). Without this bound a
 * rewritten log could take every row aimed at it at t = 0, before any existed, and pick which
 * MAX_QUEUED of them to queue.
 */
export const VICTIM_EARLY_MS = 1000;

/**
 * How far past a stop another player's knockout time may read and still count as out before it: the
 * clients' clocks of go differ, and a player may submit up to TICKET_EARLY_MS before go + their end on
 * the server's clock, so a survivor can see a result while their own run time still reads below it.
 */
export const STOP_SKEW_MS = 3000;

/** A round's rows and results as the judge reads them (ServerStore.roomArcade). */
export type ArcadeRows = Awaited<ReturnType<ServerStore['roomArcade']>>;

/** Why an arcade run is void: its rows and log disagree (`attacks`), or its stop came too soon (`stop`). */
export type ArcadeVoid = 'attacks' | 'stop';

/** A row's or an incoming event's identity: its sender and seq (unique per round, room_attacks' key). */
const keyOf = (from: string, seq: number): string => `${from} ${seq}`;

/**
 * Whether the arcade run `log` of player `me` agrees with its round's rows `data`; null when it does.
 * `roster` is the round's roster (user ids by slot), `endedAtMs` the replayed run's end. The log must
 * have passed verifyRoomRun (badShape: incoming senders are valid other slots with rising seqs, at most
 * one stop, last). In order:
 * - sender: each row from `me` is the replay's send of the same seq, to `roster[send.to]`, with the
 *   same kind, level and sentMs; else `attacks`. A send with no row is allowed (its insert failed, or
 *   was refused for a target already out: the sender loses it);
 * - victim: each incoming event is exactly one row aimed at `me`, matched by sender and seq, with the
 *   same kind, level and sentMs, logged at t >= atMs - VICTIM_EARLY_MS, and no row matches two
 *   events; each row aimed at `me` with atMs + VICTIM_WINDOW_MS <= endedAtMs is logged at
 *   t <= max(atMs, startT) + VICTIM_WINDOW_MS, where startT is the t of the log's first event after 0
 *   (endedAtMs when there is none); else `attacks`;
 * - stop (a log whose last event is a stop, at t): every other roster player has a result, and each
 *   `ok` one was knocked out (a finite standing below STANDING_ALIVE, their knockout time) at or before
 *   t + STOP_SKEW_MS; void and dnf count as out; else `stop`. A null standing (a survivor's, a score
 *   race's) is `stop`.
 * Replays `log` once for its sends.
 */
export function arcadeVerdict(log: RunLog, me: string, roster: readonly string[], data: ArcadeRows, endedAtMs: number): ArcadeVoid | null {
  // Sender.
  const sends = new Map<number, Send>();
  for (const s of replayRun(log).arcade?.sends ?? []) sends.set(s.seq, s);
  for (const r of data.attacks) {
    if (r.from !== me) continue;
    const s = sends.get(r.seq);
    if (s === undefined || roster[s.to] !== r.to || s.kind !== r.kind || s.level !== r.level || s.sentMs !== r.sentMs) return 'attacks';
  }

  // Victim. Rows aimed at me may still be inserted while this runs (the target has no result yet).
  // None of them is ever required: the judge reads the rows after the database's clock has passed
  // go + endedAtMs - TICKET_EARLY_MS (2000 ms; handleRoomSubmit's check before any unzip), so a row
  // inserted later has atMs + VICTIM_WINDOW_MS > endedAtMs. One the log holds was fetched before the
  // submit, so it was read. The judge reads the rows within JUDGE_CLAIM_MS of its replay claim
  // (src/server/rooms.ts), or stores nothing and the client retries.
  const aimed = new Map<string, (typeof data.attacks)[number]>();
  for (const r of data.attacks) {
    if (r.to !== me) continue;
    const key = keyOf(r.from, r.seq);
    // Never two rows of one sender and seq (the table's key); if there were, neither could be matched exactly.
    if (aimed.has(key)) return 'attacks';
    aimed.set(key, r);
  }
  const logged = new Map<string, number>();
  for (let i = 0; i < log.n; i++) {
    if (log.kind[i] !== EV_INCOMING) continue;
    const a = unpackIncoming(log.dx[i], log.dy[i]);
    const from = a === null ? undefined : roster[a.from];
    if (a === null || from === undefined || from === me) return 'attacks';
    const key = keyOf(from, a.seq);
    const r = aimed.get(key);
    if (r === undefined || logged.has(key) || r.kind !== a.kind || r.level !== a.level || r.sentMs !== a.sentMs) return 'attacks';
    // Logged before the row existed. startT never loosens this: a late start only delays the deadline.
    if (log.t[i] < r.atMs - VICTIM_EARLY_MS) return 'attacks';
    logged.set(key, log.t[i]);
  }
  // A player who locks in late opens their run after go, so rows aimed at them before then can only be
  // logged once it opens: their deadline runs from startT, the run's first event after 0 (any move,
  // down, target or incoming sets it). No row stops being required (which rows are is unchanged), but
  // the slack is not free: a client that delays startT can hold every row that arrived before it until
  // startT + VICTIM_WINDOW_MS, 5 s into its own play; and events at t = 0 (which never set startT) still
  // play, bounded only by badShape's peak caps. Accepted, and documented in the spec's fairness section.
  let startT = endedAtMs;
  for (let i = 0; i < log.n; i++) {
    if (log.t[i] > 0) {
      startT = log.t[i];
      break;
    }
  }
  for (const [key, r] of aimed) {
    if (r.atMs + VICTIM_WINDOW_MS > endedAtMs) continue;
    const t = logged.get(key);
    if (t === undefined || t > Math.max(r.atMs, startT) + VICTIM_WINDOW_MS) return 'attacks';
  }

  // Stop.
  const last = log.n - 1;
  if (last >= 0 && log.kind[last] === EV_STOP) {
    const stopT = log.t[last];
    for (const user of roster) {
      if (user === me) continue;
      const res = data.results.find((x) => x.userId === user);
      if (res === undefined) return 'stop';
      if (res.status === 'void' || res.status === 'dnf') continue;
      const s = res.standing;
      // Skew is safe: each one is already out (stored, knocked out), and alive outranks every knockout, so stopping early gains no place.
      if (s === null || !Number.isFinite(s) || s >= STANDING_ALIVE || s > stopT + STOP_SKEW_MS) return 'stop';
    }
  }
  return null;
}
