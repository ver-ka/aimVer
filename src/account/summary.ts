import { DRILL_IDS, type DrillId } from '../sim';
import type { RunSummary } from '../store';

const MOUSE_NAME_MAX = 64;
const GAME_ID_MAX = 32;
/** Lowercase, as crypto.randomUUID makes them and Postgres returns them, so one run has one id. */
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

const num = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);
const str = (v: unknown, max = Infinity): v is string => typeof v === 'string' && v.length <= max;

/**
 * A run summary from untrusted input (a submission, a pulled row), or null. Every field is
 * type-checked: id a lowercase UUID, `at` a date string, drill a drill id, numbers finite, mouseName
 * at most 64 and gameId at most 32 characters (or null). The optional playlistId, endedAtMs and total
 * are left out when absent or null and refused when of another type. Unknown keys and
 * `firstClusters` (set only when read from the local store) are dropped.
 */
export function parseRunSummary(v: unknown): RunSummary | null {
  if (typeof v !== 'object' || v === null || Array.isArray(v)) return null;
  const r = v as Record<string, unknown>;
  const { id, at, drill, mouseId, mouseName, gameId, raw, playlistId, endedAtMs, total } = r;
  if (!str(id) || !UUID.test(id)) return null;
  if (!str(at) || !Number.isFinite(Date.parse(at))) return null;
  if (!DRILL_IDS.includes(drill as DrillId)) return null;
  for (const k of ['durationMs', 'seed', 'score', 'hits', 'shots', 'accuracy', 'dpi', 'cm360', 'rules'] as const) if (!num(r[k])) return null;
  if (!str(mouseId) || !str(mouseName, MOUSE_NAME_MAX)) return null;
  if (gameId !== null && !str(gameId, GAME_ID_MAX)) return null;
  if (typeof raw !== 'boolean') return null;
  const absent = (x: unknown) => x === undefined || x === null;
  if (!absent(playlistId) && !str(playlistId)) return null;
  if (!absent(endedAtMs) && !num(endedAtMs)) return null;
  if (!absent(total) && !num(total)) return null;
  return {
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
    rules: r.rules as number,
    ...(absent(playlistId) ? {} : { playlistId: playlistId as string }),
    ...(absent(endedAtMs) ? {} : { endedAtMs: endedAtMs as number }),
    ...(absent(total) ? {} : { total: total as number }),
  };
}
