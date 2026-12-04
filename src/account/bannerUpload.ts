// A custom profile banner: the player's own image, at most one per player, stored at
// `<user id>/banner.<ext>` in the public `banners` bucket (supabase/migrations/
// 20261204000008_banner_bucket.sql). Only the server writes it (POST /api/banner, src/server/banner.ts),
// after holding the bytes to the rules here: the type by the file's first bytes (never its name or
// its declared type; no SVG, no GIF), its size, and its pixel size read from the image's own header.
// The client checks the same rules first, for a quick answer, and that the image decodes; the
// server's answer is the one that counts. A banner's URL is built from the player's id and one of
// BANNER_EXTS alone, never from anything a player wrote, with `?v=` its upload time so a replaced
// banner shows at once.

export const BANNER_EXTS = ['png', 'jpg', 'webp'] as const;
export type BannerExt = (typeof BANNER_EXTS)[number];
/** The content type each is stored with: the bucket's allowed_mime_types. */
export const BANNER_TYPES: Readonly<Record<BannerExt, string>> = { png: 'image/png', jpg: 'image/jpeg', webp: 'image/webp' };
/** The bucket's file_size_limit, and the route's body limit: 1 MiB. */
export const BANNER_BYTES_MAX = 1_048_576;
export const BANNER_WIDTH_MAX = 3000;
export const BANNER_HEIGHT_MAX = 1000;

/** A stored banner: its extension and `v`, when the server wrote it (ms since the epoch). */
export interface BannerFile { ext: BannerExt; v: number }

export function isBannerExt(v: unknown): v is BannerExt {
  return typeof v === 'string' && (BANNER_EXTS as readonly string[]).includes(v);
}

/** A BannerFile from a read (profile_page's `banner_file`, the route's answer), or null for anything else. */
export function bannerFileOf(v: unknown): BannerFile | null {
  if (typeof v !== 'object' || v === null) return null;
  const { ext, v: at } = v as { ext?: unknown; v?: unknown };
  return isBannerExt(ext) && typeof at === 'number' && Number.isSafeInteger(at) && at >= 0 ? { ext, v: at } : null;
}

/** Where a player's banner of this extension is stored, within the bucket. */
export function bannerPath(userId: string, ext: BannerExt): string {
  return `${userId}/banner.${ext}`;
}

/** All three names a player's banner may have. */
export function bannerPaths(userId: string): string[] {
  return BANNER_EXTS.map((ext) => bannerPath(userId, ext));
}

const PATH = /^([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})\/banner\.(png|jpg|webp)$/;

/** The player and extension of a banner's path, or null for a path that is no banner's. */
export function bannerOfPath(path: string): { userId: string; ext: BannerExt } | null {
  const m = PATH.exec(path);
  return m ? { userId: m[1], ext: m[2] as BannerExt } : null;
}

const startsWith = (b: Uint8Array, at: number, sig: readonly number[]) => at + sig.length <= b.length && sig.every((x, i) => b[at + i] === x);
const ascii = (s: string) => [...s].map((c) => c.charCodeAt(0));
const u16be = (b: Uint8Array, at: number) => (b[at] << 8) | b[at + 1];
const u16le = (b: Uint8Array, at: number) => b[at] | (b[at + 1] << 8);
const u24le = (b: Uint8Array, at: number) => b[at] | (b[at + 1] << 8) | (b[at + 2] << 16);
const u32be = (b: Uint8Array, at: number) => ((b[at] << 24) >>> 0) + ((b[at + 1] << 16) | (b[at + 2] << 8) | b[at + 3]);
const u32le = (b: Uint8Array, at: number) => (b[at] | (b[at + 1] << 8) | (b[at + 2] << 16)) + ((b[at + 3] << 24) >>> 0);

const PNG_SIG = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];

/** The file's type by its first bytes: PNG, JPEG or WebP; null for anything else (SVG and GIF among them). */
export function sniffBanner(head: Uint8Array): BannerExt | null {
  if (startsWith(head, 0, PNG_SIG)) return 'png';
  if (startsWith(head, 0, [0xff, 0xd8, 0xff])) return 'jpg';
  if (startsWith(head, 0, ascii('RIFF')) && startsWith(head, 8, ascii('WEBP'))) return 'webp';
  return null;
}

export interface ImageInfo { ext: BannerExt; width: number; height: number }

/** PNG: the IHDR chunk, which must come first, 13 bytes long. */
function pngSize(b: Uint8Array): [number, number] | null {
  if (b.length < 33 || u32be(b, 8) !== 13 || !startsWith(b, 12, ascii('IHDR'))) return null;
  return [u32be(b, 16), u32be(b, 20)];
}

/** The JPEG start-of-frame markers that carry the image's size (not DHT C4, JPG C8, DAC CC). */
const SOF = new Set([0xc0, 0xc1, 0xc2, 0xc3, 0xc5, 0xc6, 0xc7, 0xc9, 0xca, 0xcb, 0xcd, 0xce, 0xcf]);

/** JPEG: walk the marker segments to the first start of frame; the scan or the end before it is no size. */
function jpegSize(b: Uint8Array): [number, number] | null {
  let i = 2;
  while (i < b.length) {
    if (b[i] !== 0xff) return null;
    // Fill bytes: any number of 0xFF before a marker.
    while (i < b.length && b[i] === 0xff) i++;
    if (i >= b.length) return null;
    const marker = b[i++];
    // Markers with no length: TEM and the restarts.
    if (marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) continue;
    // The image's data or its end, with no frame seen.
    if (marker === 0xd9 || marker === 0xda || marker === 0xd8 || marker === 0x00) return null;
    if (i + 2 > b.length) return null;
    const len = u16be(b, i);
    if (len < 2 || i + len > b.length) return null;
    if (SOF.has(marker)) {
      // length, precision, height, width
      if (len < 7) return null;
      return [u16be(b, i + 5), u16be(b, i + 3)];
    }
    i += len;
  }
  return null;
}

/** WebP: the first chunk, lossy (VP8), lossless (VP8L) or extended (VP8X). */
function webpSize(b: Uint8Array): [number, number] | null {
  if (b.length < 20) return null;
  const size = u32le(b, 16);
  if (startsWith(b, 12, ascii('VP8 '))) {
    // A key frame's tag (3 bytes), its start code, then 14-bit width and height.
    if (size < 10 || b.length < 30 || !startsWith(b, 23, [0x9d, 0x01, 0x2a]) || (b[20] & 1) !== 0) return null;
    return [u16le(b, 26) & 0x3fff, u16le(b, 28) & 0x3fff];
  }
  if (startsWith(b, 12, ascii('VP8L'))) {
    if (size < 5 || b.length < 25 || b[20] !== 0x2f) return null;
    const bits = u32le(b, 21);
    // The version (the top 3 bits) must be 0.
    if (bits >>> 29 !== 0) return null;
    return [(bits & 0x3fff) + 1, ((bits >>> 14) & 0x3fff) + 1];
  }
  if (startsWith(b, 12, ascii('VP8X'))) {
    if (size < 10 || b.length < 30) return null;
    return [u24le(b, 24) + 1, u24le(b, 27) + 1];
  }
  return null;
}

/**
 * The image's type by its first bytes and its size in pixels from its own header (PNG's IHDR,
 * JPEG's start of frame, WebP's VP8, VP8L or VP8X chunk); null when the type is none of the three
 * or the header does not parse (a truncated file among them).
 */
export function imageInfo(bytes: Uint8Array): ImageInfo | null {
  const ext = sniffBanner(bytes);
  const size = ext === 'png' ? pngSize(bytes) : ext === 'jpg' ? jpegSize(bytes) : ext === 'webp' ? webpSize(bytes) : null;
  return ext === null || size === null ? null : { ext, width: size[0], height: size[1] };
}

export type BannerRefusal = 'invalid' | 'too_large';
export interface CheckedBanner { ext: BannerExt; type: string; bytes: Uint8Array }

/**
 * The rule the server holds an upload to, and the client too: `too_large` past BANNER_BYTES_MAX
 * bytes or BANNER_WIDTH_MAX × BANNER_HEIGHT_MAX pixels; `invalid` when empty, when not PNG, JPEG or
 * WebP by its bytes, when its header does not parse, or for a size of 0. The type it is stored as is
 * the sniffed one.
 */
export function bannerRule(bytes: Uint8Array): CheckedBanner | BannerRefusal {
  if (bytes.length === 0) return 'invalid';
  if (bytes.length > BANNER_BYTES_MAX) return 'too_large';
  const info = imageInfo(bytes);
  if (info === null || info.width < 1 || info.height < 1) return 'invalid';
  if (info.width > BANNER_WIDTH_MAX || info.height > BANNER_HEIGHT_MAX) return 'too_large';
  return { ext: info.ext, type: BANNER_TYPES[info.ext], bytes };
}

/** Whether the image decodes. */
export type DecodeImage = (file: Blob) => Promise<boolean>;

/** The browser's decoder (createImageBitmap); where there is none (outside a browser), the header's rule alone stands. */
export const decodeImage: DecodeImage = async (file) => {
  if (typeof createImageBitmap !== 'function') return true;
  try {
    (await createImageBitmap(file)).close();
    return true;
  } catch {
    return false;
  }
};

/**
 * The client's check before an upload, for a quick answer: bannerRule, then that the image decodes
 * (`invalid` when not). The size is checked before the bytes are read.
 */
export async function checkBanner(file: unknown, decode: DecodeImage = decodeImage): Promise<CheckedBanner | BannerRefusal> {
  if (!(file instanceof Blob) || file.size === 0) return 'invalid';
  if (file.size > BANNER_BYTES_MAX) return 'too_large';
  const checked = bannerRule(new Uint8Array(await file.arrayBuffer()));
  if (typeof checked === 'string') return checked;
  return (await decode(new Blob([new Uint8Array(checked.bytes)], { type: checked.type }))) ? checked : 'invalid';
}

/**
 * A banner route's answer (POST or DELETE /api/banner) as a call's: 200 the stored file (POST) or
 * null (DELETE); an `invalid` or `too_large` refusal as itself; anything else (401, 403 for a player
 * who may not have one, 5xx) `failed`.
 */
export function bannerResOf<T>(status: number, body: unknown, ok: (body: unknown) => T | null):
  | { ok: true; data: T }
  | { ok: false; error: 'invalid' | 'too_large' | 'failed' } {
  const error = typeof body === 'object' && body !== null && 'error' in body ? (body as { error: unknown }).error : undefined;
  if (status === 200 && error === undefined) {
    const data = ok(body);
    return data === null ? { ok: false, error: 'failed' } : { ok: true, data };
  }
  if (error === 'invalid' || error === 'too_large') return { ok: false, error };
  return { ok: false, error: 'failed' };
}
