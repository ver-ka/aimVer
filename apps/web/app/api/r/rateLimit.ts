// In-memory sliding window, per process. Resets on restart and doesn't
// coordinate across multiple instances — good enough for a single-process
// self-hosted deployment; swap for a shared store (Redis, etc.) if this
// ever runs behind a load balancer.
const WINDOW_MS = 60 * 60 * 1000;
const MAX_PER_WINDOW = 20;

const hits = new Map<string, number[]>();

export function checkRateLimit(key: string): boolean {
  const now = Date.now();
  const timestamps = (hits.get(key) ?? []).filter((t) => now - t < WINDOW_MS);
  if (timestamps.length >= MAX_PER_WINDOW) {
    hits.set(key, timestamps);
    return false;
  }
  timestamps.push(now);
  hits.set(key, timestamps);
  return true;
}
