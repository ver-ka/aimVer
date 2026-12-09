// Room codes: 4 symbols from an alphabet without look-alikes (no I, L, O, 0, 1).

export const ROOM_CODE_ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
export const ROOM_CODE_LENGTH = 4;

export function newRoomCode(rand: () => number): string {
  let out = '';
  for (let i = 0; i < ROOM_CODE_LENGTH; i++) out += ROOM_CODE_ALPHABET[Math.floor(rand() * ROOM_CODE_ALPHABET.length)];
  return out;
}

/** A room code typed or taken from a URL, upper-cased; null unless it is exactly 4 alphabet symbols (no trimming). */
export function parseRoomCode(input: string): string | null {
  if (typeof input !== 'string' || input.length !== ROOM_CODE_LENGTH) return null;
  const up = input.toUpperCase();
  if (up.length !== ROOM_CODE_LENGTH) return null; // upper-casing can lengthen (ß → SS)
  for (const ch of up) if (!ROOM_CODE_ALPHABET.includes(ch)) return null;
  return up;
}
