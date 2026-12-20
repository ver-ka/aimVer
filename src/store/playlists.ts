import { firstClustersParams, playlistTotal, stepRating, stepTotal, type Preset } from '../preset';
import { RULES_VERSION, SWITCH_RULES, isSwitchDrill, type DrillId, type RunLog } from '../sim';
import { LOGS, PLAYLISTS, RUNS, done, wrap, withDb } from './db';
import { pruneLogs, putRun, verifiedLogs, type RunSummary } from './history';

export interface PlaylistStepResult {
  runId: string;
  drill: DrillId;
  plannedMs: number;
  endedAtMs: number;
  score: number;
  hits: number;
  shots: number;
  accuracy: number;
}

export interface PlaylistResult {
  id: string;
  at: string;
  rules: number;
  /** The SWITCH_RULES it was played under; set only when a step is a switching drill. */
  switchRules?: number;
  presetId: string;
  presetHash: string;
  presetName: string;
  preset: Preset;
  seed: number;
  steps: PlaylistStepResult[];
  mouseId: string;
  mouseName: string;
  dpi: number;
  cm360: number;
  gameId: string | null;
  raw: boolean;
}

const newestFirst = (a: PlaylistResult, b: PlaylistResult): number =>
  a.at < b.at ? 1 : a.at > b.at ? -1 : a.id < b.id ? 1 : a.id > b.id ? -1 : 0;

/** Saves the result and every step's run (marked with the playlist id) in one transaction; any failure leaves nothing. */
export function savePlaylist(result: PlaylistResult, runs: readonly { summary: RunSummary; log: RunLog }[]): Promise<boolean> {
  // A playlist must never point at missing runs.
  if (!Array.isArray(result.steps) || runs.length !== result.steps.length) return Promise.resolve(false);
  if (result.steps.some((s, i) => s.runId !== runs[i].summary.id)) return Promise.resolve(false);
  return withDb(false, async (db) => {
    // Read first: a transaction must not wait on another database.
    const verified = await verifiedLogs(db);
    const tx = db.transaction([RUNS, LOGS, PLAYLISTS], 'readwrite');
    const finished = done(tx);
    finished.catch(() => undefined);
    try {
      tx.objectStore(PLAYLISTS).put(result);
      for (const r of runs) putRun(tx, { ...r.summary, playlistId: result.id }, r.log);
      await pruneLogs(tx, verified);
    } catch (e) {
      try {
        tx.abort();
      } catch {
        // already finished
      }
      throw e;
    }
    await finished;
    return true;
  });
}

/**
 * Writes playlists pulled from the account into the playlists store only. An id already stored is
 * left alone. A playlist any of whose step runs is not stored is skipped: a playlist never points at
 * missing runs (preflight N20), so pull the runs in first. Answers the ids skipped for that reason
 * (to try again once their runs land), or null when nothing could be written.
 */
export function putPlaylists(list: readonly PlaylistResult[]): Promise<string[] | null> {
  if (list.length === 0) return Promise.resolve([]);
  return withDb<string[] | null>(null, async (db) => {
    const tx = db.transaction([RUNS, PLAYLISTS], 'readwrite');
    const finished = done(tx);
    finished.catch(() => undefined);
    const skipped: string[] = [];
    try {
      const playlists = tx.objectStore(PLAYLISTS);
      const [runIds, stored] = await Promise.all([wrap(tx.objectStore(RUNS).getAllKeys()), wrap(playlists.getAllKeys())]);
      const runs = new Set(runIds);
      const have = new Set(stored);
      for (const p of list) {
        if (have.has(p.id)) continue;
        if (!Array.isArray(p.steps) || !p.steps.every((s) => runs.has(s.runId))) {
          skipped.push(p.id);
          continue;
        }
        have.add(p.id);
        playlists.put(p);
      }
    } catch (e) {
      try {
        tx.abort();
      } catch {
        // already finished
      }
      throw e;
    }
    await finished;
    return skipped;
  });
}

export function listPlaylists(): Promise<PlaylistResult[]> {
  return withDb<PlaylistResult[]>([], async (db) => {
    const all = (await wrap(db.transaction(PLAYLISTS).objectStore(PLAYLISTS).getAll())) as PlaylistResult[];
    return all.sort(newestFirst);
  });
}

/**
 * Whether a playlist result is of the current rules: its RULES_VERSION, and no clusters step of the
 * preset as played made for clusters' first rules (which the same version covered).
 */
export function isCurrentPlaylist(r: Pick<PlaylistResult, 'rules' | 'preset' | 'switchRules'>): boolean {
  const steps: unknown = r.preset?.steps;
  const switching = Array.isArray(steps) && steps.some((s: { drill?: unknown } | null) => typeof s?.drill === 'string' && isSwitchDrill(s.drill));
  if (switching && r.switchRules !== SWITCH_RULES) return false;
  return countsForRoutine(r);
}

/**
 * What isCurrentPlaylist was before the switching rules: the rules match and no clusters step of the
 * preset as played was made for clusters' first rules. Routine levels and done today use this, so a
 * routine holding a switching step keeps its level (the result is not rated or compared).
 */
export function countsForRoutine(r: Pick<PlaylistResult, 'rules' | 'preset'>): boolean {
  if (r.rules !== RULES_VERSION) return false;
  const steps: unknown = r.preset?.steps;
  return !Array.isArray(steps) || !steps.some((s: { drill?: unknown; params?: unknown } | null) => s?.drill === 'clusters' && firstClustersParams(s.params));
}

/**
 * Highest total per preset hash under the current rules, rated now from the stored raw scores, in one
 * read of the store. A hash with no result has no entry.
 */
export async function bestPlaylistTotals(): Promise<Map<string, number>> {
  const all = await listPlaylists();
  const bests = new Map<string, number>();
  for (const r of all) {
    try {
      if (!isCurrentPlaylist(r) || typeof r.presetHash !== 'string') continue;
      const played = Array.isArray(r.preset?.steps) ? r.preset.steps : [];
      const total = playlistTotal(
        r.steps.map((s, i) => ({
          rating: stepRating(s.drill, s.score, s.plannedMs, stepTotal(s.drill, played[i]?.params)),
          plannedMs: s.plannedMs,
          warmup: played[i]?.warmup === true,
        })),
      );
      const best = bests.get(r.presetHash);
      if (best === undefined || total > best) bests.set(r.presetHash, total);
    } catch {
      // skip a corrupt stored result; the valid ones still count
    }
  }
  return bests;
}

/** Highest total for this exact preset content under the current rules, or null with none. */
export async function bestPlaylistTotal(presetHash: string): Promise<number | null> {
  return (await bestPlaylistTotals()).get(presetHash) ?? null;
}
