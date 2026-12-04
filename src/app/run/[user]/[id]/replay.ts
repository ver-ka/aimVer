import { gunzipCapped } from '../../../../account/gzip';
import { MAX_LOG_BYTES, decodeLog } from '../../../../account/wire';
import { analyzeRun, type RunAnalysis } from '../../../../stats';

// A stored log (gzip of the wire format) replayed into the result view's analysis. The page runs it
// in a worker (replay.worker.ts), so a long log never holds the main thread; where no worker can
// start, it runs here after the loading state has painted.

/** The analysis of a stored log, gunzipped to at most MAX_LOG_BYTES; rejects when it does not decode. */
export async function analyzeStored(gz: Uint8Array): Promise<RunAnalysis> {
  return analyzeRun(decodeLog(await gunzipCapped(gz, MAX_LOG_BYTES)));
}

/** What the worker answers. */
export type ReplayAnswer = { ok: true; analysis: RunAnalysis } | { ok: false };

/** On the main thread, after a frame has painted; null when the log does not decode. */
function here(gz: Uint8Array): Promise<RunAnalysis | null> {
  return new Promise<void>((resolve) => setTimeout(resolve, 0)).then(() => analyzeStored(gz)).catch(() => null);
}

/**
 * The analysis of a stored log, replayed off the main thread; null when it does not decode. Aborting
 * stops the worker; the promise then never settles.
 */
export function replayStored(gz: Uint8Array, signal: AbortSignal): Promise<RunAnalysis | null> {
  let worker: Worker;
  try {
    worker = new Worker(new URL('./replay.worker.ts', import.meta.url), { type: 'module' });
  } catch {
    return here(gz);
  }
  return new Promise((resolve) => {
    const stop = () => worker.terminate();
    signal.addEventListener('abort', stop, { once: true });
    worker.onmessage = (e: MessageEvent<ReplayAnswer>) => {
      stop();
      signal.removeEventListener('abort', stop);
      resolve(e.data.ok ? e.data.analysis : null);
    };
    // The worker could not run at all (its script failed to load): replay here instead.
    worker.onerror = (e) => {
      e.preventDefault();
      stop();
      signal.removeEventListener('abort', stop);
      if (!signal.aborted) void here(gz).then(resolve);
    };
    worker.postMessage(gz);
  });
}
