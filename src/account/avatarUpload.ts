// A custom avatar: the player's own picture, at most one per player, stored at
// `<user id>/avatar.<ext>` in the public `avatars` bucket (supabase/migrations/
// 20261204000013_avatars.sql). Only the server writes it (POST /api/avatar, src/server/avatar.ts),
// after holding the bytes to avatarRule: WebP or JPEG by the file's first bytes (never its name or
// its declared type), not animated, exactly AVATAR_SIDE × AVATAR_SIDE pixels read from the image's own
// header (imageInfo, src/account/image.ts), at most AVATAR_BYTES_MAX bytes. The client first
// checks the player's file against avatarOriginalRule (PNG, JPEG or WebP; larger limits, for a quick
// answer), then re-encodes it (encodeAvatar: the centre square drawn at 256 × 256, always a JPEG at
// AVATAR_QUALITY, since a share card's renderer draws no WebP; a WebP stored before still passes
// avatarRule, and a card draws the initial for it), which drops its metadata, any animation
// and any bytes after the image, and sends that; the server's answer is the one that counts.
//
// Once stored, the server sets profiles.avatar_url to storageAvatarUrl: the project's own origin (its
// NEXT_PUBLIC_SUPABASE_URL, never one a client sent), the player's id and one of AVATAR_EXTS alone,
// with `?v=` its upload time so a replaced picture shows at once. isStorageAvatar is that shape and
// nothing else; the database's profiles_avatar_url_check says the same.

import { IMAGE_TYPES, encodeDrawn, imageInfo } from './image';

export const AVATAR_BUCKET = 'avatars';
export const AVATAR_EXTS = ['webp', 'jpg'] as const;
export type AvatarExt = (typeof AVATAR_EXTS)[number];
/** The content type each is stored with: the bucket's allowed_mime_types. */
export const AVATAR_TYPES: Readonly<Record<AvatarExt, string>> = { webp: 'image/webp', jpg: 'image/jpeg' };
/** A stored avatar's width and height, exactly. */
export const AVATAR_SIDE = 256;
/** What the server stores at most: the bucket's file_size_limit and the route's body limit, 64 KiB. */
export const AVATAR_BYTES_MAX = 65_536;
/** The player's own file, before the client re-encodes it: 8 MiB at most, 6000 pixels a side (a phone photo fits). */
export const AVATAR_ORIGINAL_BYTES_MAX = 8_388_608;
export const AVATAR_ORIGINAL_SIDE_MAX = 6000;
/** The quality the client re-encodes at. */
export const AVATAR_QUALITY = 0.85;

export interface CheckedAvatar { ext: AvatarExt; type: string; bytes: Uint8Array }
export type AvatarRefusal = 'invalid' | 'too_large';

/** Where a player's avatar of this extension is stored, within the bucket. */
export function avatarPath(userId: string, ext: AvatarExt): string {
  return `${userId}/avatar.${ext}`;
}

/** Both names a player's avatar may have. */
export function avatarPaths(userId: string): string[] {
  return AVATAR_EXTS.map((ext) => avatarPath(userId, ext));
}

const UUID = '[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}';
const PATH = new RegExp(`^(${UUID})/avatar\\.(webp|jpg)$`);

/** The player and extension of an avatar's path, or null for a path that is no avatar's. */
export function avatarOfPath(path: string): { userId: string; ext: AvatarExt } | null {
  const m = PATH.exec(path);
  return m ? { userId: m[1], ext: m[2] as AvatarExt } : null;
}

const isAvatarExt = (v: string): v is AvatarExt => (AVATAR_EXTS as readonly string[]).includes(v);

/**
 * The rule the server holds an upload to: `too_large` past AVATAR_BYTES_MAX bytes (before its header
 * is read); `invalid` when empty, when not WebP or JPEG by its bytes (a PNG among them), when its
 * header does not parse, when animated, or for any size but AVATAR_SIDE × AVATAR_SIDE. The type it is
 * stored as is the sniffed one.
 */
export function avatarRule(bytes: Uint8Array): CheckedAvatar | AvatarRefusal {
  if (bytes.length === 0) return 'invalid';
  if (bytes.length > AVATAR_BYTES_MAX) return 'too_large';
  const info = imageInfo(bytes);
  if (info === null || !isAvatarExt(info.ext) || info.animated || info.width !== AVATAR_SIDE || info.height !== AVATAR_SIDE) return 'invalid';
  return { ext: info.ext, type: AVATAR_TYPES[info.ext], bytes };
}

/**
 * The client's rule on the player's own file, before it is re-encoded: PNG, JPEG or WebP by its
 * bytes, at most AVATAR_ORIGINAL_BYTES_MAX bytes and AVATAR_ORIGINAL_SIDE_MAX pixels a side, at
 * least 1 × 1; animation allowed (the re-encoding keeps one frame). Its size in pixels.
 */
export function avatarOriginalRule(bytes: Uint8Array): AvatarRefusal | { width: number; height: number } {
  if (bytes.length === 0) return 'invalid';
  if (bytes.length > AVATAR_ORIGINAL_BYTES_MAX) return 'too_large';
  const info = imageInfo(bytes);
  if (info === null || info.width < 1 || info.height < 1) return 'invalid';
  if (info.width > AVATAR_ORIGINAL_SIDE_MAX || info.height > AVATAR_ORIGINAL_SIDE_MAX) return 'too_large';
  return { width: info.width, height: info.height };
}

/** The centred square of an image of `width` × `height`: its side the shorter one. */
export function squareCrop(width: number, height: number): { sx: number; sy: number; side: number } {
  const side = Math.min(width, height);
  return { sx: Math.floor((width - side) / 2), sy: Math.floor((height - side) / 2), side };
}

/** The bytes the client sends for the player's file, or null when it does not decode. */
export type EncodeAvatar = (file: Blob) => Promise<Uint8Array | null>;

/** encodeDrawn of the centre square (squareCrop) at AVATAR_SIDE × AVATAR_SIDE, a JPEG at AVATAR_QUALITY. */
export const encodeAvatar: EncodeAvatar = (file) =>
  encodeDrawn(
    file,
    (w, h) => {
      const { sx, sy, side } = squareCrop(w, h);
      return { sx, sy, sw: side, sh: side, width: AVATAR_SIDE, height: AVATAR_SIDE };
    },
    AVATAR_QUALITY,
  );

/**
 * The client's check and re-encoding before an upload: the player's file against avatarOriginalRule
 * (its size before its bytes are read), for a quick answer; then `encode`d (`invalid` when it does
 * not decode), and the result held to the server's avatarRule.
 */
export async function checkAvatar(file: unknown, encode: EncodeAvatar = encodeAvatar): Promise<CheckedAvatar | AvatarRefusal> {
  if (!(file instanceof Blob) || file.size === 0) return 'invalid';
  if (file.size > AVATAR_ORIGINAL_BYTES_MAX) return 'too_large';
  const bytes = new Uint8Array(await file.arrayBuffer());
  const original = avatarOriginalRule(bytes);
  if (typeof original === 'string') return original;
  // avatarOriginalRule took it, so imageInfo reads it: sent as the type its bytes are.
  const encoded = await encode(new Blob([bytes], { type: IMAGE_TYPES[imageInfo(bytes)!.ext] }));
  return encoded === null ? 'invalid' : avatarRule(encoded);
}

/** The public URL of a stored avatar: under `origin` (the project's), `?v=` when it was written (ms since the epoch). */
export function storageAvatarUrl(origin: string, userId: string, ext: AvatarExt, v: number): string {
  return `${new URL(origin).origin}/storage/v1/object/public/${AVATAR_BUCKET}/${avatarPath(userId, ext)}?v=${v}`;
}

/**
 * Whether `url` is exactly a storage avatar's URL under `origin` (as storageAvatarUrl builds it): the
 * origin's scheme, host and port, the bucket's path, a lowercase uuid, one of AVATAR_EXTS, and `?v=`
 * of 1 to 15 digits with nothing after. False for no origin, and for an origin that does not parse.
 */
export function isStorageAvatar(url: string, origin: string | null): boolean {
  return storageAvatarMatch(url, origin) !== null;
}

/**
 * The bucket path (`<uuid>/avatar.<ext>`) of `url` when isStorageAvatar(url, origin), else null. Read
 * from the raw string alone: the URL is never parsed, so one whose parsed path would be the bucket's
 * (`..`, `%2e%2e`, `\` or a tab in it) names no file.
 */
export function storageAvatarPath(url: string | null, origin: string | null): string | null {
  return url === null ? null : storageAvatarMatch(url, origin);
}

const STORAGE_TAIL = new RegExp(`^(${UUID}/avatar\\.(?:webp|jpg))\\?v=[0-9]{1,15}$`);

/** isStorageAvatar's match: the path past the origin's bucket prefix, or null. */
function storageAvatarMatch(url: string, origin: string | null): string | null {
  if (origin === null) return null;
  let base: string;
  try {
    base = new URL(origin).origin;
  } catch {
    return null;
  }
  if (base === 'null') return null;
  const prefix = `${base}/storage/v1/object/public/${AVATAR_BUCKET}/`;
  return url.startsWith(prefix) ? (STORAGE_TAIL.exec(url.slice(prefix.length))?.[1] ?? null) : null;
}

/**
 * An avatar route's answer (POST /api/avatar) as a call's: 200 the stored file's URL (`ok` reads it
 * from the body); an `invalid`, `too_large` or `too_fast` (429, the rate limit) refusal as itself;
 * anything else (401, 403 for a player who may not have one, 5xx) `failed`.
 */
export function avatarResOf<T>(status: number, body: unknown, ok: (body: unknown) => T | null):
  | { ok: true; data: T }
  | { ok: false; error: 'invalid' | 'too_large' | 'too_fast' | 'failed' } {
  const error = typeof body === 'object' && body !== null && 'error' in body ? (body as { error: unknown }).error : undefined;
  if (status === 200 && error === undefined) {
    const data = ok(body);
    return data === null ? { ok: false, error: 'failed' } : { ok: true, data };
  }
  if (error === 'invalid' || error === 'too_large' || error === 'too_fast') return { ok: false, error };
  return { ok: false, error: 'failed' };
}
