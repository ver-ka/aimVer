import { gunzipCapped } from '../../../../account/gzip';
import { MAX_LOG_BYTES, decodeLog } from '../../../../account/wire';
import { analyzeRun, type RunAnalysis } from '../../../../stats';

// A stored log (gzip of the wire format) into the result view's analysis, and what the replay worker
// says. Shared by the worker (replay.worker.ts) and the page (replay.ts); it never names the worker,
// so the worker's module graph does not contain itself.

/** The analysis of a stored log, gunzipped to at most MAX_LOG_BYTES; rejects when it does not decode. */
export async function analyzeStored(gz: Uint8Array): Promise<RunAnalysis> {
  return analyzeRun(decodeLog(await gunzipCapped(gz, MAX_LOG_BYTES)));
}

/** What the worker says: `ready` once its script has loaded, then the one answer. */
export type ReplayMessage = { kind: 'ready' } | { kind: 'done'; analysis: RunAnalysis } | { kind: 'failed' };
