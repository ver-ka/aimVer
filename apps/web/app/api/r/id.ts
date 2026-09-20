import { randomBytes } from "crypto";

const ALPHABET = "0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz";
const ID_LENGTH = 10;

export function generateId(): string {
  const bytes = randomBytes(ID_LENGTH);
  let out = "";
  for (let i = 0; i < ID_LENGTH; i++) out += ALPHABET[bytes[i] % ALPHABET.length];
  return out;
}

// The id lands directly in a filesystem path (see store.ts) and in a public
// URL, so anything reaching loadShare/notFound logic must pass this check
// first — it's the only thing standing between a URL segment and a path
// traversal / arbitrary file read.
const ID_PATTERN = /^[0-9A-Za-z]{6,16}$/;

export function isValidId(id: string): boolean {
  return ID_PATTERN.test(id);
}
