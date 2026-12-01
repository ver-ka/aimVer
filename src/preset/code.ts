import { RULES_VERSION } from '../sim';
import { repairPreset } from './repair';
import type { Preset } from './types';

export const CODE_MAX_LENGTH = 16384;
const PREFIX = 'aimver1.';
const ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';
const LOOKUP = new Int8Array(128).fill(-1);
for (let i = 0; i < ALPHABET.length; i++) LOOKUP[ALPHABET.charCodeAt(i)] = i;

function toBase64Url(bytes: Uint8Array): string {
  let out = '';
  for (let i = 0; i < bytes.length; i += 3) {
    const n = (bytes[i] << 16) | ((bytes[i + 1] ?? 0) << 8) | (bytes[i + 2] ?? 0);
    out += ALPHABET[(n >> 18) & 63] + ALPHABET[(n >> 12) & 63];
    if (i + 1 < bytes.length) out += ALPHABET[(n >> 6) & 63];
    if (i + 2 < bytes.length) out += ALPHABET[n & 63];
  }
  return out;
}

/** Strict, unpadded base64url; null for any other character or an impossible length. */
function fromBase64Url(text: string): Uint8Array | null {
  if (text.length % 4 === 1) return null;
  const out = new Uint8Array(Math.floor((text.length * 3) / 4));
  let acc = 0;
  let bits = 0;
  let o = 0;
  for (let i = 0; i < text.length; i++) {
    const c = text.charCodeAt(i);
    const v = c < 128 ? LOOKUP[c] : -1;
    if (v < 0) return null;
    acc = (acc << 6) | v;
    bits += 6;
    if (bits >= 8) {
      bits -= 8;
      out[o++] = (acc >> bits) & 255;
      acc &= (1 << bits) - 1;
    }
  }
  return out;
}

export function encodePreset(p: Preset): string {
  const json = JSON.stringify({ v: 1, rules: RULES_VERSION, name: p.name, steps: p.steps });
  return PREFIX + toBase64Url(new TextEncoder().encode(json));
}

export function decodePreset(code: string, id: string, now: string): Preset | null {
  try {
    if (typeof code !== 'string' || code.length > CODE_MAX_LENGTH || !code.startsWith(PREFIX)) return null;
    const bytes = fromBase64Url(code.slice(PREFIX.length));
    if (!bytes) return null;
    const parsed: unknown = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes));
    if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) return null;
    // Dates come from the caller, never from the code.
    const { name, steps } = parsed as { name?: unknown; steps?: unknown };
    return repairPreset({ name, steps }, id, now);
  } catch {
    return null;
  }
}
