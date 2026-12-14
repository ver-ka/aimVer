// room_attack's answers, as one table both implementations run: supabase/tests/arcade.test.ts on the
// SQL (20261204000025_arcade.sql) and src/account/fake/rooms.test.ts on the fake, as PLACE_CASES is.
// A case names players by index into the round's roster (0..players - 1, in roster order), or
// STRANGER for a player with an account who is not on it; `setup` is the round's state and `input`
// the call, as the player at `as`. Both runners start a score-race arcade round of
// ATTACK_ROUND_MS (a classic round for `classic`), put it where `setup` says, and call.

import { ARCADE_SENDS_MAX, ARCADE_SENDS_PER_SEC, ARCADE_RECEIVED_PER_SEC, ROOM_REPLAY_CLAIM_MS } from './constants';

export type AttackWant = 'ok' | 'banned' | 'not_found' | 'closed' | 'done' | 'judging' | 'bad_target' | 'bad_seq' | 'bad_time' | 'too_fast';

/** A player with an account who is not on the roster. */
export const STRANGER = -1;

/** The round's length, durationMs of the score race both runners start. */
export const ATTACK_ROUND_MS = 60_000;
/** How long the round has run at the call unless a case says otherwise. */
export const ATTACK_RUN_MS = 10_000;

export interface AttackSetup {
  /** Roster size. */
  players: number;
  /** A classic round (its config has no arcade key). */
  classic?: boolean;
  /** How long the round has run at the call, on the server's clock; below 0 is before go. */
  runMs?: number;
  /** The round has closed_at set. */
  closed?: boolean;
  /** Players with a result for the round. */
  results?: number[];
  /** Players banned at the call (their profile's banned set). */
  banned?: number[];
  /** A replay claim (room_round's) on the round, taken `agoMs` before the call. */
  claim?: { player: number; agoMs: number };
  /** Rows already sent in the round: `seqs` from `from` to `to`, created `agoMs` before the call. */
  rows?: { from: number; to: number; seqs: number[]; agoMs: number }[];
}

export interface AttackInput {
  as: number;
  /** A roster index, STRANGER, or null. */
  to: number | null;
  seq: number | null;
  /** Default 'tiny'. */
  kind?: string | null;
  /** Default 1. */
  level?: number | null;
  /** The run time sent_ms is: absolute (null sends null); default the setup's run time plus `sentOff`. */
  sentMs?: number | null;
  /** Added to the run time when `sentMs` is not given. */
  sentOff?: number;
  /** The round called; default 1. */
  round?: number;
}

export interface AttackCase { name: string; setup: AttackSetup; input: AttackInput; want: AttackWant }

const seqs = (from: number, to: number): number[] => Array.from({ length: to - from + 1 }, (_, i) => from + i);
const send = (as: number, to: number | null, seq: number | null, over: Partial<AttackInput> = {}): AttackInput => ({ as, to, seq, ...over });
const ago = (from: number, to: number, list: number[], agoMs: number) => ({ from, to, seqs: list, agoMs });

export const ATTACK_CASES: readonly AttackCase[] = [
  { name: 'a plain attack', setup: { players: 3 }, input: send(0, 1, 1), want: 'ok' },
  { name: 'every kind and level the table takes', setup: { players: 2 }, input: send(0, 1, 1, { kind: 'fog', level: 4 }), want: 'ok' },

  // 0. banned, as every member call answers a banned caller first
  { name: 'a banned caller is banned', setup: { players: 3, banned: [0] }, input: send(0, 1, 1), want: 'banned' },
  {
    name: 'banned comes before not_found and every other rule',
    setup: { players: 3, classic: true, banned: [0], runMs: 70_000, results: [0] },
    input: send(0, 0, 0, { kind: 'nuke', sentMs: -5 }),
    want: 'banned',
  },
  { name: "another player's ban holds nobody else", setup: { players: 3, banned: [2] }, input: send(0, 1, 1), want: 'ok' },

  // 1. not_found
  { name: 'a stranger is not_found', setup: { players: 3 }, input: send(STRANGER, 1, 1), want: 'not_found' },
  { name: 'an unknown round is not_found', setup: { players: 3 }, input: send(0, 1, 1, { round: 2 }), want: 'not_found' },
  { name: 'a classic round takes no attacks: not_found', setup: { players: 3, classic: true }, input: send(0, 1, 1), want: 'not_found' },
  {
    name: 'a classic round answers not_found before every other rule',
    setup: { players: 3, classic: true, runMs: 70_000, results: [0] },
    input: send(0, 0, 0, { kind: 'nuke', sentMs: -5 }),
    want: 'not_found',
  },

  // 2. closed
  { name: 'before go is closed', setup: { players: 3, runMs: -1 }, input: send(0, 1, 1, { sentMs: 0 }), want: 'closed' },
  { name: 'at go is open', setup: { players: 3, runMs: 0 }, input: send(0, 1, 1), want: 'ok' },
  { name: 'at the round length is open', setup: { players: 3, runMs: ATTACK_ROUND_MS }, input: send(0, 1, 1), want: 'ok' },
  { name: 'a ms past the round length is closed', setup: { players: 3, runMs: ATTACK_ROUND_MS + 1 }, input: send(0, 1, 1, { sentMs: ATTACK_ROUND_MS }), want: 'closed' },
  { name: 'a closed round is closed', setup: { players: 3, closed: true }, input: send(0, 1, 1), want: 'closed' },

  // 3. done
  { name: 'a caller with a result is done', setup: { players: 3, results: [0] }, input: send(0, 1, 1), want: 'done' },

  // 4. judging
  {
    name: `a replay claim younger than ${ROOM_REPLAY_CLAIM_MS} ms is judging`,
    setup: { players: 3, claim: { player: 0, agoMs: ROOM_REPLAY_CLAIM_MS - 1 } },
    input: send(0, 1, 1),
    want: 'judging',
  },
  {
    name: `a replay claim ${ROOM_REPLAY_CLAIM_MS} ms old has lapsed`,
    setup: { players: 3, claim: { player: 0, agoMs: ROOM_REPLAY_CLAIM_MS } },
    input: send(0, 1, 1),
    want: 'ok',
  },
  { name: "another player's claim holds nobody else", setup: { players: 3, claim: { player: 1, agoMs: 0 } }, input: send(0, 1, 1), want: 'ok' },

  // 5. bad_target
  { name: 'a target off the roster is bad_target', setup: { players: 3 }, input: send(0, STRANGER, 1), want: 'bad_target' },
  { name: 'attacking oneself is bad_target', setup: { players: 3 }, input: send(0, 0, 1), want: 'bad_target' },
  { name: 'a target with a result is bad_target', setup: { players: 3, results: [1] }, input: send(0, 1, 1), want: 'bad_target' },
  { name: 'a null target is bad_target', setup: { players: 3 }, input: send(0, null, 1), want: 'bad_target' },
  { name: 'another target with no result is fine', setup: { players: 3, results: [1] }, input: send(0, 2, 1), want: 'ok' },

  // 6. bad_seq
  { name: 'seq 0 is bad_seq', setup: { players: 2 }, input: send(0, 1, 0), want: 'bad_seq' },
  { name: 'a negative seq is bad_seq', setup: { players: 2 }, input: send(0, 1, -1), want: 'bad_seq' },
  { name: 'seq 1024 is bad_seq', setup: { players: 2 }, input: send(0, 1, 1024), want: 'bad_seq' },
  { name: 'seq 1023 is accepted', setup: { players: 2 }, input: send(0, 1, 1023), want: 'ok' },
  { name: 'a null seq is bad_seq', setup: { players: 2 }, input: send(0, 1, null), want: 'bad_seq' },
  { name: 'a seq equal to the highest sent is bad_seq', setup: { players: 3, rows: [ago(0, 2, [3], 5000)] }, input: send(0, 1, 3), want: 'bad_seq' },
  { name: 'a seq below the highest sent is bad_seq', setup: { players: 3, rows: [ago(0, 2, [3], 5000)] }, input: send(0, 1, 2), want: 'bad_seq' },
  { name: 'a gap in seq is accepted (1 then 5)', setup: { players: 3, rows: [ago(0, 2, [1], 5000)] }, input: send(0, 1, 5), want: 'ok' },
  { name: "seq rises per sender: another's rows do not count", setup: { players: 3, rows: [ago(2, 1, [7], 5000)] }, input: send(0, 1, 1), want: 'ok' },

  // 7. bad_time
  { name: 'sent_ms 3001 after the run time is bad_time', setup: { players: 2 }, input: send(0, 1, 1, { sentOff: 3001 }), want: 'bad_time' },
  { name: 'sent_ms 3001 before the run time is bad_time', setup: { players: 2 }, input: send(0, 1, 1, { sentOff: -3001 }), want: 'bad_time' },
  { name: 'sent_ms exactly 3000 after the run time is accepted', setup: { players: 2 }, input: send(0, 1, 1, { sentOff: 3000 }), want: 'ok' },
  { name: 'sent_ms exactly 3000 before the run time is accepted', setup: { players: 2 }, input: send(0, 1, 1, { sentOff: -3000 }), want: 'ok' },
  { name: 'a negative sent_ms is bad_time', setup: { players: 2, runMs: 0 }, input: send(0, 1, 1, { sentMs: -1 }), want: 'bad_time' },
  { name: 'a null sent_ms is bad_time', setup: { players: 2 }, input: send(0, 1, 1, { sentMs: null }), want: 'bad_time' },
  { name: 'an unknown kind is bad_time', setup: { players: 2 }, input: send(0, 1, 1, { kind: 'nuke' }), want: 'bad_time' },
  { name: 'a kind in the wrong case is bad_time', setup: { players: 2 }, input: send(0, 1, 1, { kind: 'TINY' }), want: 'bad_time' },
  { name: 'a null kind is bad_time', setup: { players: 2 }, input: send(0, 1, 1, { kind: null }), want: 'bad_time' },
  { name: 'level 0 is bad_time', setup: { players: 2 }, input: send(0, 1, 1, { level: 0 }), want: 'bad_time' },
  { name: 'level 5 is bad_time', setup: { players: 2 }, input: send(0, 1, 1, { level: 5 }), want: 'bad_time' },
  { name: 'a null level is bad_time', setup: { players: 2 }, input: send(0, 1, 1, { level: null }), want: 'bad_time' },

  // 8. too_fast
  {
    name: `${ARCADE_SENDS_PER_SEC} sent in the last second: the next is too_fast`,
    setup: { players: 4, rows: [ago(0, 2, [1, 2, 3], 0)] },
    input: send(0, 1, 4),
    want: 'too_fast',
  },
  {
    name: `${ARCADE_SENDS_PER_SEC - 1} sent in the last second: the next is accepted`,
    setup: { players: 4, rows: [ago(0, 2, [1, 2], 0)] },
    input: send(0, 1, 3),
    want: 'ok',
  },
  {
    name: 'sends 999 ms old still count',
    setup: { players: 4, rows: [ago(0, 2, [1, 2, 3], 999)] },
    input: send(0, 1, 4),
    want: 'too_fast',
  },
  {
    name: 'sends 1000 ms old no longer count',
    setup: { players: 4, rows: [ago(0, 2, [1, 2, 3], 1000)] },
    input: send(0, 1, 4),
    want: 'ok',
  },
  {
    name: `${ARCADE_RECEIVED_PER_SEC} received by the target in the last second: a third is too_fast`,
    setup: { players: 4, rows: [ago(1, 0, [1], 0), ago(2, 0, [1], 0)] },
    input: send(3, 0, 1),
    want: 'too_fast',
  },
  {
    name: `${ARCADE_RECEIVED_PER_SEC - 1} received by the target in the last second: a second is accepted`,
    setup: { players: 4, rows: [ago(1, 0, [1], 0)] },
    input: send(3, 0, 1),
    want: 'ok',
  },
  {
    name: 'received 1000 ms ago no longer counts',
    setup: { players: 4, rows: [ago(1, 0, [1], 1000), ago(2, 0, [1], 1000)] },
    input: send(3, 0, 1),
    want: 'ok',
  },
  {
    name: `${ARCADE_SENDS_MAX} sent in the round: the next is too_fast, whenever they were sent`,
    setup: { players: 3, rows: [ago(0, 1, seqs(1, ARCADE_SENDS_MAX), 10_000)] },
    input: send(0, 2, ARCADE_SENDS_MAX + 1),
    want: 'too_fast',
  },
  {
    name: `${ARCADE_SENDS_MAX - 1} sent in the round: one more is accepted`,
    setup: { players: 3, rows: [ago(0, 1, seqs(1, ARCADE_SENDS_MAX - 1), 10_000)] },
    input: send(0, 2, ARCADE_SENDS_MAX),
    want: 'ok',
  },
  {
    name: "others' rows do not count toward a sender's round cap",
    setup: { players: 3, rows: [ago(1, 0, seqs(1, ARCADE_SENDS_MAX), 10_000)] },
    input: send(0, 2, 1),
    want: 'ok',
  },

  // the order of the refusals
  {
    name: 'closed comes before done, judging, bad_target, bad_seq, bad_time and too_fast',
    setup: { players: 3, runMs: ATTACK_ROUND_MS + 1, results: [0], claim: { player: 0, agoMs: 0 }, rows: [ago(0, 2, [1, 2, 3], 0)] },
    input: send(0, 0, 2, { sentOff: 5000 }),
    want: 'closed',
  },
  {
    name: 'done comes before judging and the rest',
    setup: { players: 3, results: [0], claim: { player: 0, agoMs: 0 }, rows: [ago(0, 2, [1, 2, 3], 0)] },
    input: send(0, 0, 2, { sentOff: 5000 }),
    want: 'done',
  },
  {
    name: 'judging comes before bad_target and the rest',
    setup: { players: 3, claim: { player: 0, agoMs: 0 }, rows: [ago(0, 2, [1, 2, 3], 0)] },
    input: send(0, 0, 2, { sentOff: 5000 }),
    want: 'judging',
  },
  {
    name: 'bad_target comes before bad_seq, bad_time and too_fast',
    setup: { players: 3, rows: [ago(0, 2, [1, 2, 3], 0)] },
    input: send(0, 0, 2, { sentOff: 5000 }),
    want: 'bad_target',
  },
  {
    name: 'bad_seq comes before bad_time and too_fast',
    setup: { players: 3, rows: [ago(0, 2, [1, 2, 3], 0)] },
    input: send(0, 1, 2, { sentOff: 5000 }),
    want: 'bad_seq',
  },
  {
    name: 'bad_time comes before too_fast',
    setup: { players: 3, rows: [ago(0, 2, [1, 2, 3], 0)] },
    input: send(0, 1, 4, { sentOff: 5000 }),
    want: 'bad_time',
  },
  { name: 'too_fast last', setup: { players: 3, rows: [ago(0, 2, [1, 2, 3], 0)] }, input: send(0, 1, 4), want: 'too_fast' },
];
