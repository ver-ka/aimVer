/// <reference lib="webworker" />
import { analyzeStored, type ReplayMessage } from './analyze';

// Replays one stored log off the page's main thread: `ready` once loaded, then gzip bytes in and the
// analysis (or its failure) out.

declare const self: DedicatedWorkerGlobalScope;

const say = (m: ReplayMessage) => self.postMessage(m);

self.onmessage = (e: MessageEvent<Uint8Array>) => {
  analyzeStored(e.data).then(
    (analysis) => say({ kind: 'done', analysis }),
    () => say({ kind: 'failed' }),
  );
};

say({ kind: 'ready' });
