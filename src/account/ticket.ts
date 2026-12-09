// A ticket: the server's signed, single-use permission to submit one ranked run. It holds the seed the
// run plays, its board, the player and the issue time, under an HMAC-SHA-256 signature. The server
// (src/server/tickets.ts) signs and later verifies it; the browser only holds it (src/sync/tickets.ts).

import { isBoard } from './boards';
import type { Ticket } from './backend';

/** A ticket's run may be submitted until 2 hours after its issue. */
export const TICKET_TTL_MS = 7_200_000;
/** A run may be submitted this much before its issue time plus the time it played. */
export const TICKET_EARLY_MS = 2000;
/** Tickets the browser keeps per player and board. */
export const TICKET_POOL = 3;
/** The browser starts a run with a ticket only while it is younger than this, so the run ends well inside TICKET_TTL_MS. */
export const TICKET_FRESH_MS = 5_400_000;

/** Lowercase, as crypto.randomUUID makes them and Postgres returns them. */
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const BASE64URL = /^[A-Za-z0-9_-]+$/;
const UINT32_MAX = 2 ** 32 - 1;
/** An HMAC-SHA-256 signature, 32 bytes, in base64url without padding. */
const SIG_LENGTH = 43;

const utf8 = (s: string) => new TextEncoder().encode(s);

/** The HMAC-SHA-256 key over the UTF-8 of `aimver-ticket-v1:<secret>`. */
export function ticketKey(secret: string): Promise<CryptoKey> {
  return crypto.subtle.importKey('raw', utf8(`aimver-ticket-v1:${secret}`), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign', 'verify']);
}

/**
 * The signed text. Every field is a UUID, a drill id or an integer, so none holds the `.` that
 * separates them. A board ticket signs the v1 text; a daily's signs v2, which adds its day number, so
 * neither text is ever the other's and a day cannot be added to, changed on or removed from a ticket.
 */
export function ticketMessage(t: Omit<Ticket, 'sig'>): string {
  const v1 = `${t.id}.${t.uid}.${t.drill}.${t.durationMs}.${t.seed}.${t.iat}`;
  return t.daily === undefined ? `v1.${v1}` : `v2.${v1}.${t.daily}`;
}

function base64url(bytes: Uint8Array): string {
  return btoa(String.fromCharCode(...bytes)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

/** The bytes of a canonical base64url text (the one base64url gives back for them), else null. */
function fromBase64url(s: string): Uint8Array<ArrayBuffer> | null {
  if (!BASE64URL.test(s)) return null;
  try {
    const bytes = Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0));
    return base64url(bytes) === s ? bytes : null;
  } catch {
    return null;
  }
}

/** Signs a ticket. A daily that is not a whole number of at least 1 throws: no ticket parseTicket would refuse is ever minted. */
export async function signTicket(key: CryptoKey, t: Omit<Ticket, 'sig'>): Promise<Ticket> {
  const { id, uid, drill, durationMs, seed, iat, daily } = t;
  if (daily !== undefined && (!Number.isSafeInteger(daily) || daily < 1)) throw new Error(`signTicket: a bad daily ${JSON.stringify(daily)}`);
  const sig = new Uint8Array(await crypto.subtle.sign('HMAC', key, utf8(ticketMessage(t))));
  return { id, uid, drill, durationMs, seed, iat, ...(daily !== undefined && { daily }), sig: base64url(sig) };
}

/**
 * A ticket of the right shape, its fields alone (unsigned: the browser keeps tickets it cannot
 * verify): UUID id and uid, a board, a uint32 seed, an integer iat (neither -0), a base64url sig and,
 * when present, a daily that is a whole number of at least 1. Else null.
 */
export function parseTicket(v: unknown): Ticket | null {
  if (typeof v !== 'object' || v === null || Array.isArray(v)) return null;
  const { id, uid, drill, durationMs, seed, iat, daily, sig } = v as Record<keyof Ticket, unknown>;
  if (typeof id !== 'string' || !UUID.test(id) || typeof uid !== 'string' || !UUID.test(uid)) return null;
  if (typeof drill !== 'string' || typeof durationMs !== 'number') return null;
  const board = { drill, durationMs };
  if (!isBoard(board)) return null;
  if (!Number.isInteger(seed) || Object.is(seed, -0) || (seed as number) < 0 || (seed as number) > UINT32_MAX) return null;
  if (!Number.isSafeInteger(iat) || Object.is(iat, -0) || typeof sig !== 'string' || !BASE64URL.test(sig)) return null;
  if (daily !== undefined && (!Number.isSafeInteger(daily) || (daily as number) < 1)) return null;
  return { id, uid, drill: board.drill, durationMs, seed: seed as number, iat: iat as number, ...(daily !== undefined && { daily: daily as number }), sig };
}

/** The ticket when its shape holds and `key` signed it, its signature written the one way signTicket writes it; else null. */
export async function verifyTicket(key: CryptoKey, v: unknown): Promise<Ticket | null> {
  const t = parseTicket(v);
  const sig = t && t.sig.length === SIG_LENGTH ? fromBase64url(t.sig) : null;
  if (!t || !sig) return null;
  return (await crypto.subtle.verify('HMAC', key, sig, utf8(ticketMessage(t)))) ? t : null;
}

/**
 * Whether real time allows a run of `playedMs` on this ticket to be submitted at `now`: not before
 * its issue time plus the run less TICKET_EARLY_MS, not after its issue time plus TICKET_TTL_MS.
 */
export function ticketTiming(t: Ticket, playedMs: number, now: number): 'ok' | 'too_soon' | 'expired' {
  if (now > t.iat + TICKET_TTL_MS) return 'expired';
  if (now < t.iat + playedMs - TICKET_EARLY_MS) return 'too_soon';
  return 'ok';
}
