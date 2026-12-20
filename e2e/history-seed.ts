import { expect, type Page } from '@playwright/test';
import { presetHash, stepConfig, type Preset } from '../src/preset';
import { RULES_VERSION, SWITCH_RULES, isSwitchDrill, type DrillId, type RunConfig, type RunLog } from '../src/sim';
import type { PlaylistResult, RunSummary } from '../src/store';
import { K, logOf, scriptFor } from './scripts';

// Seeding the history stores straight into IndexedDB, as the app saves them: run summaries, their
// logs (typed arrays) and playlist results.

/** A log in a form page.evaluate can carry: the typed arrays as plain arrays. */
interface PlainLog {
  id: string;
  cfg: RunConfig;
  n: number;
  t: number[];
  dx: number[];
  dy: number[];
  kind: number[];
}

export interface Seed {
  runs: RunSummary[];
  logs: { id: string; log: RunLog }[];
  playlists: PlaylistResult[];
}

/**
 * A run summary with the fields a test does not care about filled in. A switching run is under today's
 * switching rules unless `over` says otherwise (`switchRules: undefined` for an older-rules run).
 */
export function summary(over: Partial<RunSummary> & { id: string; at: string }): RunSummary {
  const made: RunSummary = {
    drill: 'gridshot',
    durationMs: 30000,
    seed: 1,
    score: 1000,
    hits: 90,
    shots: 100,
    accuracy: 0.9,
    mouseId: 'm',
    mouseName: 'mouse',
    dpi: 800,
    cm360: 34,
    gameId: null,
    raw: true,
    rules: RULES_VERSION,
    ...over,
  };
  if (isSwitchDrill(made.drill) && !('switchRules' in over)) made.switchRules = SWITCH_RULES;
  return made;
}

/** A single-drill run with a realistic scripted log; its summary holds what the log replays to. */
export function runWithLog(id: string, at: string, drill: DrillId, durationMs: number, seed = 3, salt = 0): { run: RunSummary; log: RunLog } {
  const cfg: RunConfig = { drill, seed, durationMs, degPerCount: K };
  const { log, result } = logOf(cfg, scriptFor(cfg, salt).evs);
  const run = summary({ id, at, drill, durationMs, seed, score: result.score, hits: result.hits, shots: result.shots, accuracy: result.accuracy });
  // As the app saves it: when the run ended, if that was before its planned length (clusters cleared).
  if (result.endedAtMs < durationMs) run.endedAtMs = result.endedAtMs;
  return { run, log };
}

/** A played preset: the result and each step's run (marked with the playlist id), all with logs. */
export function playlistWithLogs(id: string, at: string, preset: Preset, seed = 5): { result: PlaylistResult; runs: RunSummary[]; logs: { id: string; log: RunLog }[] } {
  const runs: RunSummary[] = [];
  const logs: { id: string; log: RunLog }[] = [];
  const steps = preset.steps.map((_, i) => {
    const cfg = stepConfig(preset, i, seed, K);
    const { log, result } = logOf(cfg, scriptFor(cfg, i).evs);
    const runId = `${id}-step${i}`;
    runs.push(
      summary({ id: runId, at, drill: cfg.drill, durationMs: cfg.durationMs, seed: cfg.seed, score: result.score, hits: result.hits, shots: result.shots, accuracy: result.accuracy, playlistId: id }),
    );
    logs.push({ id: runId, log });
    return {
      runId,
      drill: cfg.drill,
      plannedMs: cfg.durationMs,
      endedAtMs: result.endedAtMs,
      score: result.score,
      hits: result.hits,
      shots: result.shots,
      accuracy: result.accuracy,
    };
  });
  const result: PlaylistResult = {
    id,
    at,
    rules: RULES_VERSION,
    presetId: preset.id,
    presetHash: presetHash(preset),
    presetName: preset.name,
    preset: structuredClone(preset),
    seed,
    steps,
    mouseId: 'm',
    mouseName: 'mouse',
    dpi: 800,
    cm360: 34,
    gameId: null,
    raw: true,
    ...(preset.steps.some((s) => isSwitchDrill(s.drill)) && { switchRules: SWITCH_RULES }),
  };
  return { result, runs, logs };
}

/**
 * Writes the records into the app's database, creating its stores as the app would if it does not
 * exist yet. Call on a page of the app's origin; reload or navigate afterwards to read them.
 */
export async function seedHistory(page: Page, seed: Partial<Seed>): Promise<void> {
  const logs: PlainLog[] = (seed.logs ?? []).map(({ id, log }) => ({
    id,
    cfg: log.cfg,
    n: log.n,
    t: Array.from(log.t),
    dx: Array.from(log.dx),
    dy: Array.from(log.dy),
    kind: Array.from(log.kind),
  }));
  await page.evaluate(
    ({ runs, logs, playlists }) =>
      new Promise<void>((resolve, reject) => {
        const req = indexedDB.open('aimver', 2);
        req.onupgradeneeded = () => {
          for (const name of ['runs', 'logs', 'playlists']) {
            if (!req.result.objectStoreNames.contains(name)) req.result.createObjectStore(name, { keyPath: 'id' });
          }
        };
        req.onerror = () => reject(req.error);
        req.onsuccess = () => {
          const db = req.result;
          const tx = db.transaction(['runs', 'logs', 'playlists'], 'readwrite');
          for (const r of runs) tx.objectStore('runs').put(r);
          for (const p of playlists) tx.objectStore('playlists').put(p);
          for (const l of logs) {
            tx.objectStore('logs').put({
              id: l.id,
              cfg: l.cfg,
              n: l.n,
              t: Float64Array.from(l.t),
              dx: Int32Array.from(l.dx),
              dy: Int32Array.from(l.dy),
              kind: Uint8Array.from(l.kind),
            });
          }
          tx.oncomplete = () => {
            db.close();
            resolve();
          };
          tx.onerror = () => reject(tx.error);
        };
      }),
    { runs: seed.runs ?? [], logs, playlists: seed.playlists ?? [] },
  );
}

/** Opens the history page once the seed is in, and waits for the store to have been read. */
export async function openHistory(page: Page): Promise<void> {
  await page.goto('/history');
  await expect(page.getByTestId('hist-runs')).not.toHaveText('-');
}

/**
 * Saves a run's board status on the device as the sync engine does (database `aimver-sync`, store
 * `status`), under `userId`'s account. Call on a page of the app's origin, before the page that reads it.
 */
export async function seedStatus(page: Page, runId: string, userId: string, status: unknown): Promise<void> {
  await page.evaluate(
    ({ runId, userId, status }) =>
      new Promise<void>((resolve, reject) => {
        const req = indexedDB.open('aimver-sync', 1);
        req.onupgradeneeded = () => {
          const db = req.result;
          if (!db.objectStoreNames.contains('queue')) db.createObjectStore('queue', { keyPath: 'key' }).createIndex('byUser', ['userId', 'seq']);
          if (!db.objectStoreNames.contains('meta')) db.createObjectStore('meta', { keyPath: 'key' });
          if (!db.objectStoreNames.contains('status')) db.createObjectStore('status', { keyPath: 'id' }).createIndex('ofUser', 'userId');
          if (!db.objectStoreNames.contains('synced')) db.createObjectStore('synced', { keyPath: 'id' }).createIndex('ofUser', 'userId');
        };
        req.onerror = () => reject(req.error);
        req.onsuccess = () => {
          const db = req.result;
          const tx = db.transaction('status', 'readwrite');
          tx.objectStore('status').put({ id: runId, userId, status });
          tx.oncomplete = () => {
            db.close();
            resolve();
          };
          tx.onerror = () => reject(tx.error);
        };
      }),
    { runId, userId, status },
  );
}
