import { analyzeStored, type ReplayAnswer } from './replay';

// Replays one stored log off the page's main thread: gzip bytes in, the analysis (or its failure) out.

const scope = self as unknown as { onmessage: ((e: MessageEvent<Uint8Array>) => void) | null; postMessage(m: ReplayAnswer): void };

scope.onmessage = (e) => {
  analyzeStored(e.data).then(
    (analysis) => scope.postMessage({ ok: true, analysis }),
    () => scope.postMessage({ ok: false }),
  );
};
