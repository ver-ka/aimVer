// The rooms' server cores (POST /api/rooms and /api/rooms/[code]/join, settings, start and submit): the
// player is checked here (a session, a profile, not banned), settings are resolved here (a custom
// code is decoded only on the server), and a room run is replayed and judged here before the database
// stores its result once (room_submit). Places, points and the phase are the database's. A room run
// writes nothing to runs, daily_runs, submissions or the logs bucket, and has no inhuman-log check
// (owner, 2026-12-09): it reaches no board. The round's seed never leaves the server here: room_round
// is read only to judge a run; members get the seed from room_state, which gives it to the roster alone.
// Nothing here holds a secret, so the fake may import this file.

import { arcadeVerdict } from '../account/arcadeVerdict';
import { parseRunSummary } from '../account/summary';
import type { RunSummary } from '../store';
import { roomTiming, verifyRoomRun } from '../account/verify';
import { MAX_SUBMIT_BYTES } from '../account/wire';
import { repairName } from '../preset/repair';
import { newRoomCode, parseRoomCode } from '../rooms/code';
import type { RoomStatus } from '../rooms/score';
import { resolveRoomSettings, type StoredRoomSettings } from '../rooms/settings';
import { isUint32, logOf } from './runs';
import type { Reply, RoomResultRow, RoomRoundRow, ServerDeps } from './store';

export type RoomSubmitResult = { status: RoomStatus };
/** A retry's answer (409): the result stored first. */
export type RoomSubmitDone = { error: 'done'; status: RoomStatus };

/** How many codes a create tries before it answers 503 busy. */
const CODE_TRIES = 5;

/**
 * The name a custom code's settings are stored under: the preset default (repairName of nothing), never
 * the code's own name, so no words a player chose reach another player through a room's settings.
 */
const ROOM_CODE_NAME = repairName(null);

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const fail = (status: number, error: string): Reply<never> => ({ status, body: { error } });

/** The signed-in player of `token`: 401 `unauthorised` without one, 403 `no_handle` without a profile; the caller decides on `banned`. */
export async function roomPlayer(deps: ServerDeps, token: string | null): Promise<{ user: string; banned: boolean } | Reply<never>> {
  const user = token === null ? null : await deps.store.userOf(token);
  if (user === null) return fail(401, 'unauthorised');
  const profile = await deps.store.profileOf(user);
  if (profile === null) return fail(403, 'no_handle');
  return { user, banned: profile.banned };
}

/** roomPlayer, then 403 `banned` for a banned player. */
async function allowedPlayer(deps: ServerDeps, token: string | null): Promise<string | Reply<never>> {
  const p = await roomPlayer(deps, token);
  if ('status' in p) return p;
  return p.banned ? fail(403, 'banned') : p.user;
}

/** `{ settings }` resolved for storage (a code's name replaced by ROOM_CODE_NAME), or the 400 that refuses it. */
function settingsOf(deps: ServerDeps, body: unknown): StoredRoomSettings | Reply<never> {
  if (!isObject(body)) return fail(400, 'bad_request');
  const s = resolveRoomSettings(body.settings, new Date(deps.now()).toISOString());
  if (s === null) return fail(400, 'bad_request');
  if (s === 'one_drill') return fail(400, 'one_drill');
  return s.drill.kind === 'code' ? { ...s, drill: { ...s.drill, name: ROOM_CODE_NAME } } : s;
}

/**
 * POST /api/rooms: 403 `banned`; 400 `bad_request` or `one_drill` for the settings; up to CODE_TRIES
 * codes drawn from deps.seed, a taken one retried (503 `busy` after the last); 429 `busy` (rooms open
 * server-wide) or `too_fast`; 409 `have_room` with the code of the open room the player hosts or is in.
 */
export async function handleRoomCreate(
  deps: ServerDeps,
  token: string | null,
  body: unknown,
): Promise<Reply<{ code: string; id: string } | { error: 'have_room'; code: string }>> {
  const user = await allowedPlayer(deps, token);
  if (typeof user !== 'string') return user;
  const settings = settingsOf(deps, body);
  if ('status' in settings) return settings;
  for (let i = 0; i < CODE_TRIES; i++) {
    const code = newRoomCode(() => deps.seed() / 2 ** 32);
    const r = await deps.store.roomCreate(user, code, settings);
    if ('id' in r) return { status: 200, body: { code, id: r.id } };
    switch (r.error) {
      case 'taken':
        continue;
      case 'have_room':
        return { status: 409, body: { error: 'have_room', code: r.code } };
      case 'busy':
      case 'too_fast':
        return fail(429, r.error);
    }
  }
  return fail(503, 'busy');
}

const JOIN_STATUS = { not_found: 404, full: 409, kicked: 403, locked: 403, too_fast: 429 } as const;

/** POST /api/rooms/[code]/join: 403 `banned`; 404 `not_found` for a code that is no code; then room_join's answer. */
export async function handleRoomJoin(deps: ServerDeps, token: string | null, code: string): Promise<Reply<{ id: string }>> {
  const user = await allowedPlayer(deps, token);
  if (typeof user !== 'string') return user;
  const c = parseRoomCode(code);
  if (c === null) return fail(404, 'not_found');
  const r = await deps.store.roomJoin(user, c);
  return 'id' in r ? { status: 200, body: { id: r.id } } : fail(JOIN_STATUS[r.error], r.error);
}

const SETTINGS_STATUS = { not_found: 404, not_host: 403, busy: 409, banned: 403 } as const;

/** POST /api/rooms/[code]/settings: 403 `banned`; 400 `bad_request` or `one_drill`; 404 `not_found` (also for a non-member); 403 `not_host`; 409 `busy` outside the lobby. */
export async function handleRoomSettings(deps: ServerDeps, token: string | null, code: string, body: unknown): Promise<Reply<{ ok: true }>> {
  const user = await allowedPlayer(deps, token);
  if (typeof user !== 'string') return user;
  const settings = settingsOf(deps, body);
  if ('status' in settings) return settings;
  const c = parseRoomCode(code);
  if (c === null) return fail(404, 'not_found');
  const r = await deps.store.roomSettings(user, c, settings);
  return r === 'ok' ? { status: 200, body: { ok: true } } : fail(SETTINGS_STATUS[r], r);
}

const START_STATUS = { not_found: 404, not_host: 403, banned: 403, busy: 409, not_ready: 409, need_2: 409, over: 409, too_fast: 429 } as const;

/** POST /api/rooms/[code]/start, body `{ force?: boolean }`: 403 `banned`; 400 `bad_request`; then room_start's answer (429 `too_fast` past ROOM_STARTS_HOUR_MAX an hour), with deps.seed as the round's seed. */
export async function handleRoomStart(deps: ServerDeps, token: string | null, code: string, body: unknown): Promise<Reply<{ round: number; goAt: number }>> {
  const user = await allowedPlayer(deps, token);
  if (typeof user !== 'string') return user;
  if (!isObject(body) || (body.force !== undefined && typeof body.force !== 'boolean')) return fail(400, 'bad_request');
  const c = parseRoomCode(code);
  if (c === null) return fail(404, 'not_found');
  const r = await deps.store.roomStart(user, c, deps.seed(), body.force === true);
  return 'round' in r ? { status: 200, body: { round: r.round, goAt: r.goAt } } : fail(START_STATUS[r.error], r.error);
}

/**
 * A round's seed as the number the client played: the driver may give a bigint column as a string or
 * a BigInt. Null for anything that is not exactly a uint32.
 */
function seedOf(v: unknown): number | null {
  const n = typeof v === 'number' ? v : typeof v === 'bigint' || (typeof v === 'string' && /^\d{1,10}$/.test(v)) ? Number(v) : NaN;
  return isUint32(n) ? n : null;
}

const zero = (status: 'void' | 'dnf', reason: string): RoomResultRow => ({ status, reason, score: 0, hits: 0, shots: 0, accuracy: 0, standing: null });

/**
 * The longest an arcade judge may take from its replay claim (just after room_round answered) to the
 * end of its read of the round's rows, on the server's clock: inside the claim's 10 s, which is all
 * that keeps the player's own late inserts out of the read, with a margin.
 */
export const JUDGE_CLAIM_MS = 9000;

/**
 * A judging that could not be finished fairly now: a read of the store failed, or the claim's window
 * (JUDGE_CLAIM_MS) passed first. Nothing is stored: the submit answers 500 `failed`, which the client
 * retries; a retry is `pending` until the claim lapses, then claims and reads afresh.
 */
class JudgeRetry extends Error {}

/** The largest round room_submit's integer parameter takes; a round past it is no round (404). */
const ROUND_MAX = 2 ** 31 - 1;

/** `{ round, summary }` or `{ round, forfeit: true }` with a whole round of at least 1, else null (the summary is parsed later). */
function metaOf(meta: unknown): { round: number; forfeit: boolean; summary: unknown } | null {
  if (!isObject(meta) || !Number.isInteger(meta.round) || (meta.round as number) < 1) return null;
  if (meta.forfeit !== undefined) return meta.forfeit === true ? { round: meta.round as number, forfeit: true, summary: undefined } : null;
  return meta.summary === undefined ? null : { round: meta.round as number, forfeit: false, summary: meta.summary };
}

/**
 * The judging of a run of round `row` (step 7): void with the reason, or ok with the replayed numbers
 * (and a knockout's standing). An arcade round's run is then checked against the round's rows
 * (arcadeVerdict): void `attacks` or `stop` when they disagree. `claimedAt` is the server's clock just
 * after room_round took the replay claim. Throws JudgeRetry when the rows cannot be read in time.
 */
async function judgeRoomRun(deps: ServerDeps, row: RoomRoundRow, user: string, summary: RunSummary, logGz: Uint8Array, claimedAt: number): Promise<RoomResultRow> {
  const log = await logOf(logGz);
  if (log === null) return zero('void', 'bad_log');
  if (!isUint32(log.cfg.seed)) return zero('void', 'ineligible:room');
  const seed = seedOf(row.seed);
  if (seed === null) throw new Error(`room round ${row.roomId}/${row.round}: no uint32 seed`);
  // An arcade round names the player's seat: their roster index, which is -1 (never a match) for one off the roster.
  const seat = row.config.arcade ? { slot: row.roster.indexOf(user), roster: row.roster.length } : null;
  const v = verifyRoomRun(summary, log, { roomId: row.roomId, round: row.round, config: row.config, seed, seat });
  if (!v.ok) {
    const f = v.failure;
    return zero('void', f.kind === 'mismatch' ? 'mismatch' : f.kind === 'ineligible' ? `ineligible:${f.why}` : `shape:${f.why}`);
  }
  // The replayed end, the server's go time, deadline and clock: room_submit would store a late run if no read had closed the round.
  const timing = roomTiming(row.goAt, v.result.endedAtMs, row.deadline, deps.now());
  if (timing !== 'ok') return zero('void', timing);
  if (row.config.arcade) {
    // Read only now, once: after the replay, and under the replay claim room_round took before this
    // judge ran. room_attack refuses the player's own inserts while the claim is younger than 10 s
    // ('judging'), so no row of theirs lands after this read unseen by the sender check, as long as
    // the read ends within JUDGE_CLAIM_MS of the claim. Rows aimed at them still may land later;
    // arcadeVerdict's victim window never requires one (see there). A failed read, or one that ends
    // too late, is JudgeRetry: nothing is stored, and the client's retry judges afresh.
    let rows: Awaited<ReturnType<ServerDeps['store']['roomArcade']>>;
    try {
      rows = await deps.store.roomArcade(row.roomId, row.round);
    } catch (e) {
      throw new JudgeRetry(`room ${row.roomId}/${row.round}: the rows did not read: ${e instanceof Error ? e.message : String(e)}`);
    }
    const took = deps.now() - claimedAt;
    if (took > JUDGE_CLAIM_MS) throw new JudgeRetry(`room ${row.roomId}/${row.round}: the rows were read ${took} ms after the claim`);
    const verdict = arcadeVerdict(log, user, row.roster, rows, v.result.endedAtMs);
    if (verdict !== null) return zero('void', verdict);
  }
  const { score, hits, shots, accuracy } = v.summary;
  // A knockout round's replayed standing; none for a classic round or a score race.
  return { status: 'ok', reason: null, score, hits, shots, accuracy, standing: v.result.standing ?? null };
}

/** room_submit's answer as the reply: 200 for a fresh result, 409 `done` with the stored status, 404 `no_round`. */
async function store(deps: ServerDeps, user: string, roomId: string, round: number, result: RoomResultRow): Promise<Reply<RoomSubmitResult | RoomSubmitDone>> {
  const r = await deps.store.roomSubmit(user, roomId, round, result);
  if ('error' in r) return fail(404, 'no_round');
  return r.fresh ? { status: 200, body: { status: r.result.status } } : { status: 409, body: { error: 'done', status: r.result.status } };
}

/**
 * POST /api/rooms/[code]/submit: a roster player's result of the round, judged and stored once. Meta is
 * `{ round, summary }` or `{ round, forfeit: true }`. In order: 401/403 `no_handle`; 413 `too_large`;
 * 400 `bad_request` for meta of no such shape; the round (404 `no_round`; a player who is no longer a
 * current member, whose summary names a room, gets their stored result of that round from room_submit);
 * a round past int32 is 404 `no_round`; 403 `not_roster`; another round than the latest is 409 `closed`; a result already
 * stored for the round (open or closed) is 409 `done` with its status, before any judging; a closed
 * round with none is 409 `closed`; banned → void; forfeit → dnf (neither asks a replay claim); a summary
 * that does not parse is 400 `bad_request` (and asked no claim); else the
 * read asked room_round for a replay claim on the slot: 503 `pending` while another call holds it, 429
 * `too_fast` past the replay limits; then `too_soon` and `late` on the database's clock (the read's
 * `now`) are stored void before any unzip; else the run is judged, a throw while judging storing void
 * `error`, except an arcade judge's failed or late read of the round's rows (JudgeRetry), which stores
 * nothing and answers 500 `failed` (the route's answer to a throw; the client retries);
 * then room_submit: 200 `{ status }`, or 409 `{ error: 'done', status }` with the result stored first.
 * The reason is stored, never answered.
 */
export async function handleRoomSubmit(deps: ServerDeps, token: string | null, code: string, meta: unknown, logGz: Uint8Array): Promise<Reply<RoomSubmitResult | RoomSubmitDone>> {
  const p = await roomPlayer(deps, token);
  if ('status' in p) return p;
  if (logGz.length > MAX_SUBMIT_BYTES) return fail(413, 'too_large');
  const m = metaOf(meta);
  if (m === null) return fail(400, 'bad_request');
  // Parsed before the read, so a claim is never taken for a summary that cannot be judged.
  const summary = m.forfeit ? null : parseRunSummary(m.summary);
  const c = parseRoomCode(code);
  if (c === null || m.round > ROUND_MAX) return fail(404, 'no_round');
  // A replay is claimed only for a run that would be judged (not a forfeit, not a banned player).
  const replays = summary !== null && !p.banned;
  const row = await deps.store.roomRound(p.user, c, replays ? m.round : null);
  // The replay claim (when one was asked) is taken: the judge's window runs from here.
  const claimedAt = deps.now();
  if (row === null) {
    // Kicked, left or removed by the tidy: a roster player of an open round got a dnf then, which stands (F14).
    // So a banned member the tidy removed before their submit ends with that dnf, not void `banned`;
    // both score 0. A label naming a round the caller is not on is room_submit's `no_round`.
    const label = summary?.room;
    if (label === undefined || label.round !== m.round) return fail(404, 'no_round');
    return store(deps, p.user, label.id, m.round, zero('dnf', 'removed'));
  }
  if (!row.roster.includes(p.user)) return fail(403, 'not_roster');
  if (m.round !== row.round) return fail(409, 'closed');
  // A result already stored answers before any judging, open round or closed: a retry never unzips or replays again.
  if (row.mine !== null) return { status: 409, body: { error: 'done', status: row.mine } };
  if (row.closed) return fail(409, 'closed');

  let result: RoomResultRow;
  if (p.banned) result = zero('void', 'banned');
  else if (m.forfeit) result = zero('dnf', 'forfeit');
  else if (summary === null) return fail(400, 'bad_request');
  else {
    if (row.claim === 'pending') return fail(503, 'pending');
    if (row.claim === 'too_fast') return fail(429, 'too_fast');
    // Before any unzip, on the database's clock: too soon to have played the run the summary claims (its
    // end, or its length), or past the deadline. The check after the replay, on the replayed end, stays.
    const early = roomTiming(row.goAt, summary.endedAtMs ?? summary.durationMs, row.deadline, row.now);
    if (early !== 'ok') result = zero('void', early);
    else {
      try {
        result = await judgeRoomRun(deps, row, p.user, summary, logGz, claimedAt);
      } catch (e) {
        console.error('room-submit', e instanceof Error ? e.message : String(e));
        if (e instanceof JudgeRetry) return fail(500, 'failed');
        result = zero('void', 'error');
      }
    }
  }
  return store(deps, p.user, row.roomId, row.round, result);
}
