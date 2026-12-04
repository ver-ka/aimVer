import { MAX_LOG_BYTES } from '../../../../account/wire';
import type { RunAnalysis } from '../../../../stats';
import { analyzeStored, type ReplayMessage } from './analyze';

// A stored log replayed into the result view's analysis. The page runs it in a worker
// (replay.worker.ts), so a long or hostile log never holds the main thread. Only where no worker can
// be made at all, or its script never loads, does it run here, after the loading state has painted:
// a log that has reached a worker never runs on the page's thread.

/** A replay that has not answered by then is given up: the worker is stopped and the log `failed`. */
export const REPLAY_TIMEOUT_MS = 10_000;

/** The part of a Worker the replay uses, so a test can stand in for it. */
export interface ReplayWorker {
  onmessage: ((e: MessageEvent<ReplayMessage>) => void) | null;
  onerror: ((e: ErrorEvent) => void) | null;
  onmessageerror: ((e: MessageEvent) => void) | null;
  postMessage(m: Uint8Array): void;
  terminate(): void;
}

function spawnWorker(): ReplayWorker {
  return new Worker(new URL('./replay.worker.ts', import.meta.url), { type: 'module' });
}

/** On the main thread, after a frame has painted; null when the log does not decode. */
function here(gz: Uint8Array): Promise<RunAnalysis | null> {
  return new Promise<void>((resolve) => setTimeout(resolve, 0)).then(() => analyzeStored(gz)).catch(() => null);
}

/**
 * The analysis of a stored log, replayed off the main thread; null when it does not decode, is over
 * MAX_LOG_BYTES, crashes or outlasts the worker (REPLAY_TIMEOUT_MS), or the replay is aborted
 * (which stops the worker, or makes none when already aborted).
 */
export function replayStored(gz: Uint8Array, signal: AbortSignal, spawn: () => ReplayWorker = spawnWorker, timeoutMs = REPLAY_TIMEOUT_MS): Promise<RunAnalysis | null> {
  // Never more than a log may gunzip to: such a blob is no log, and is not handed on.
  if (signal.aborted || gz.length > MAX_LOG_BYTES) return Promise.resolve(null);
  let worker: ReplayWorker;
  try {
    worker = spawn();
  } catch {
    // No worker can be made here.
    return here(gz);
  }
  return new Promise((resolve) => {
    let ready = false;
    let timer: ReturnType<typeof setTimeout> | null = null;
    const stop = () => {
      if (timer !== null) clearTimeout(timer);
      timer = null;
      signal.removeEventListener('abort', aborted);
      worker.onmessage = worker.onerror = worker.onmessageerror = null;
      worker.terminate();
    };
    const end = (v: RunAnalysis | null) => {
      stop();
      resolve(v);
    };
    const aborted = () => end(null);
    signal.addEventListener('abort', aborted, { once: true });
    timer = setTimeout(() => end(null), timeoutMs);
    worker.onmessage = (e) => {
      const m = e.data;
      if (m.kind === 'ready' && !ready) {
        // The script has loaded: from here on the log is the worker's, whatever becomes of it.
        ready = true;
        worker.postMessage(gz);
      } else end(m.kind === 'done' ? m.analysis : null);
    };
    worker.onmessageerror = () => end(null);
    worker.onerror = (e) => {
      e.preventDefault();
      if (ready) end(null);
      else {
        // The script never loaded, so the log never reached it: replay here instead.
        stop();
        void here(gz).then(resolve);
      }
    };
  });
}
