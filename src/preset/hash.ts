import { DEFAULT_PARAMS, RULES_VERSION, type Modifiers } from '../sim';
import type { Preset } from './types';

const MODIFIER_ORDER: (keyof Modifiers)[] = ['lifetimeMs', 'shrinkTo', 'moveDegPerSec', 'suddenDeath'];

/** cyrb53: a deterministic, non-cryptographic 53-bit string hash. */
function cyrb53(str: string): number {
  let h1 = 0xdeadbeef;
  let h2 = 0x41c6ce57;
  for (let i = 0; i < str.length; i++) {
    const c = str.charCodeAt(i);
    h1 = Math.imul(h1 ^ c, 2654435761);
    h2 = Math.imul(h2 ^ c, 1597334677);
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  return 4294967296 * (2097151 & h2) + (h1 >>> 0);
}

/** Hash of the rules version and every step field; not the name, id or dates. */
export function presetHash(p: Pick<Preset, 'steps'>): string {
  const steps = p.steps.map((s) => {
    const params = s.params as unknown as Record<string, number>;
    return {
      drill: s.drill,
      durationMs: s.durationMs,
      params: Object.keys(DEFAULT_PARAMS[s.drill]).map((k) => [k, params[k]]),
      modifiers: MODIFIER_ORDER.map((k) => [k, s.modifiers[k]]),
      // Only when set, so the hash of a step without a warm-up flag never moves.
      ...(s.warmup === true ? { warmup: true } : {}),
    };
  });
  return cyrb53(JSON.stringify({ rules: RULES_VERSION, steps })).toString(16).padStart(14, '0');
}
