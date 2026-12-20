import { DRILL_IDS, SWITCH_RULES, isSwitchDrill, type DrillId } from '../sim';
import { isTwistId } from '../daily/twists';
import type { RunSummary } from '../store';

/** mouseId, mouseName and playlistId. */
const NAME_MAX = 64;
const GAME_ID_MAX = 32;
/** Lowercase, as crypto.randomUUID makes them and Postgres returns them, so one run has one id. */
export const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

const num = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);
const str = (v: unknown, max = Infinity): v is string => typeof v === 'string' && v.length <= max;

/** Whether `at` is a time exactly as toISOString writes it. */
function isoTime(at: string): boolean {
  const ms = Date.parse(at);
  return Number.isFinite(ms) && new Date(ms).toISOString() === at;
}

/**
 * The setup fields of a summary as a public read gives them when the player hides their setup
 * (show_setup off): public_run leaves them out, and the reads put these in their place.
 */
export const HIDDEN_SETUP = { mouseId: '', mouseName: '', dpi: 0, gameId: null } as const satisfies Partial<RunSummary>;

/**
 * A run summary from untrusted input (a submission, a pulled row), or null. Every field is
 * type-checked: id a lowercase UUID, `at` exactly a toISOString time, drill a drill id, numbers
 * finite, mouseId, mouseName and playlistId at most 64 and gameId at most 32 characters (or null).
 * twist must be a twist id and daily a whole number of at least 1; room an object of a UUID id and a
 * whole round of at least 1.
 * The optional playlistId, endedAtMs, total, twist, daily and room, and rules, are left out when absent or null and
 * refused when of another type: summaries saved before RULES_VERSION existed lack rules, and the
 * stores read such a run as one of older rules (isCurrentRun is false, verifyRun refuses it).
 * `switchRules` is kept only on a switching drill's summary and only when it is SWITCH_RULES: a switching
 * summary without it is of older rules (isCurrentRun, verifyRun), and no other drill has one.
 * Unknown keys and `firstClusters` (set only when read from the local store) are dropped.
 */
export function parseRunSummary(v: unknown): RunSummary | null {
  if (typeof v !== 'object' || v === null || Array.isArray(v)) return null;
  const r = v as Record<string, unknown>;
  const { id, at, drill, mouseId, mouseName, gameId, raw, rules, playlistId, endedAtMs, total, twist, daily, room, standing } = r;
  if (!str(id) || !UUID.test(id)) return null;
  if (!str(at) || !isoTime(at)) return null;
  if (!DRILL_IDS.includes(drill as DrillId)) return null;
  for (const k of ['durationMs', 'seed', 'score', 'hits', 'shots', 'accuracy', 'dpi', 'cm360'] as const) if (!num(r[k])) return null;
  if (!str(mouseId, NAME_MAX) || !str(mouseName, NAME_MAX)) return null;
  if (gameId !== null && !str(gameId, GAME_ID_MAX)) return null;
  if (typeof raw !== 'boolean') return null;
  const absent = (x: unknown) => x === undefined || x === null;
  if (!absent(rules) && !num(rules)) return null;
  if (!absent(playlistId) && !str(playlistId, NAME_MAX)) return null;
  if (!absent(endedAtMs) && !num(endedAtMs)) return null;
  if (!absent(total) && !num(total)) return null;
  if (!absent(twist) && !isTwistId(twist)) return null;
  if (!absent(daily) && !(typeof daily === 'number' && Number.isSafeInteger(daily) && daily >= 1)) return null;
  if (!absent(room) && !roomLabel(room)) return null;
  const out = {
    id,
    at,
    drill: drill as DrillId,
    durationMs: r.durationMs as number,
    seed: r.seed as number,
    score: r.score as number,
    hits: r.hits as number,
    shots: r.shots as number,
    accuracy: r.accuracy as number,
    mouseId,
    mouseName,
    dpi: r.dpi as number,
    cm360: r.cm360 as number,
    gameId,
    raw,
    ...(absent(rules) ? {} : { rules: rules as number }),
    ...(isSwitchDrill(drill as DrillId) && r.switchRules === SWITCH_RULES ? { switchRules: SWITCH_RULES } : {}),
    ...(absent(playlistId) ? {} : { playlistId: playlistId as string }),
    ...(absent(endedAtMs) ? {} : { endedAtMs: endedAtMs as number }),
    ...(absent(total) ? {} : { total: total as number }),
    ...(absent(twist) ? {} : { twist }),
    ...(absent(daily) ? {} : { daily: daily as number }),
    ...(num(standing) ? { standing } : {}),
    ...(absent(room) ? {} : { room: { id: (room as RoomLabel).id, round: (room as RoomLabel).round } }),
  };
  // RunSummary types rules as always present; stored summaries from before it existed lack it.
  return out as RunSummary;
}

type RoomLabel = { id: string; round: number };

/** A room label: a lowercase UUID id and a whole round of at least 1. */
function roomLabel(v: unknown): v is RoomLabel {
  if (typeof v !== 'object' || v === null || Array.isArray(v)) return false;
  const { id, round } = v as Record<string, unknown>;
  return typeof id === 'string' && UUID.test(id) && typeof round === 'number' && Number.isSafeInteger(round) && round >= 1;
}
