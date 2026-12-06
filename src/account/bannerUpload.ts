// A custom profile banner: the player's own image, at most one per player, stored at
// `<user id>/banner.<ext>` in the public `banners` bucket (supabase/migrations/
// 20261204000008_banner_bucket.sql, 20261204000009_banner_limits.sql). Only the server writes it
// (POST /api/banner, src/server/banner.ts), after holding the bytes to bannerRule: the type by the
// file's first bytes (never its name or its declared type; no SVG, no GIF), no animation, at most
// BANNER_BYTES_MAX bytes and BANNER_WIDTH_MAX × BANNER_HEIGHT_MAX pixels read from the image's own
// header. The client first checks the player's file against originalRule (larger limits, for a
// quick answer), then re-encodes it (encodeBanner: decoded, scaled down to fit 1500 × 500, a WebP
// at quality 0.85), which drops its metadata (EXIF, GPS), any animation and any bytes after the
// image, and sends that; the server's answer is the one that counts. A banner's URL is built from
// the player's id and one of BANNER_EXTS alone, never from anything a player wrote, with `?v=` its
// upload time so a replaced banner shows at once.

export const BANNER_EXTS = ['png', 'jpg', 'webp'] as const;
export type BannerExt = (typeof BANNER_EXTS)[number];
/** The content type each is stored with: the bucket's allowed_mime_types. */
export const BANNER_TYPES: Readonly<Record<BannerExt, string>> = { png: 'image/png', jpg: 'image/jpeg', webp: 'image/webp' };
/** What the server stores at most: the bucket's file_size_limit and the route's body limit, 512 KiB. */
export const BANNER_BYTES_MAX = 524_288;
export const BANNER_WIDTH_MAX = 1500;
export const BANNER_HEIGHT_MAX = 500;
/** The player's own file, before the client re-encodes it: 1 MiB at most, 3000 × 1000 pixels. */
export const ORIGINAL_BYTES_MAX = 1_048_576;
export const ORIGINAL_WIDTH_MAX = 3000;
export const ORIGINAL_HEIGHT_MAX = 1000;
/** What the client re-encodes to. */
export const ENCODE_TYPE = 'image/webp';
export const ENCODE_QUALITY = 0.85;
/** What a JPEG is drawn on: the ice theme's background, for the pixels a picture leaves clear. */
export const JPEG_BACKGROUND = '#1b2230';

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

export interface ImageInfo { ext: BannerExt; width: number; height: number; animated: boolean }
type Size = { width: number; height: number; animated: boolean };

/**
 * PNG: the IHDR chunk, which must come first, 13 bytes long; then the chunks up to the first IDAT,
 * where an acTL chunk makes it an animated PNG (APNG). With no IDAT in the bytes it is cut short.
 */
function pngSize(b: Uint8Array): Size | null {
  if (b.length < 33 || u32be(b, 8) !== 13 || !startsWith(b, 12, ascii('IHDR'))) return null;
  let animated = false;
  // Each chunk: length, type, data, CRC.
  for (let i = 33; ; ) {
    if (i + 8 > b.length) return null;
    const len = u32be(b, i);
    if (startsWith(b, i + 4, ascii('IDAT'))) break;
    if (startsWith(b, i + 4, ascii('acTL'))) animated = true;
    if (startsWith(b, i + 4, ascii('IEND'))) return null;
    i += 12 + len;
  }
  return { width: u32be(b, 16), height: u32be(b, 20), animated };
}

/** The JPEG start-of-frame markers that carry the image's size (not DHT C4, JPG C8, DAC CC). */
const SOF = new Set([0xc0, 0xc1, 0xc2, 0xc3, 0xc5, 0xc6, 0xc7, 0xc9, 0xca, 0xcb, 0xcd, 0xce, 0xcf]);

/** JPEG: walk the marker segments to the first start of frame; the scan or the end before it is no size. */
function jpegSize(b: Uint8Array): Size | null {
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
      return { width: u16be(b, i + 5), height: u16be(b, i + 3), animated: false };
    }
    i += len;
  }
  return null;
}

/** WebP: the first chunk, lossy (VP8), lossless (VP8L) or extended (VP8X, whose flags say whether it is animated). */
function webpSize(b: Uint8Array): Size | null {
  if (b.length < 20) return null;
  const size = u32le(b, 16);
  if (startsWith(b, 12, ascii('VP8 '))) {
    // A key frame's tag (3 bytes), its start code, then 14-bit width and height.
    if (size < 10 || b.length < 30 || !startsWith(b, 23, [0x9d, 0x01, 0x2a]) || (b[20] & 1) !== 0) return null;
    return { width: u16le(b, 26) & 0x3fff, height: u16le(b, 28) & 0x3fff, animated: false };
  }
  if (startsWith(b, 12, ascii('VP8L'))) {
    if (size < 5 || b.length < 25 || b[20] !== 0x2f) return null;
    const bits = u32le(b, 21);
    // The version (the top 3 bits) must be 0.
    if (bits >>> 29 !== 0) return null;
    return { width: (bits & 0x3fff) + 1, height: ((bits >>> 14) & 0x3fff) + 1, animated: false };
  }
  if (startsWith(b, 12, ascii('VP8X'))) {
    if (size < 10 || b.length < 30) return null;
    // Flags: reserved (2 bits), ICC, alpha, EXIF, XMP, animation, reserved.
    return { width: u24le(b, 24) + 1, height: u24le(b, 27) + 1, animated: (b[20] & 0x02) !== 0 };
  }
  return null;
}

/**
 * The image's type by its first bytes, its size in pixels from its own header (PNG's IHDR, JPEG's
 * start of frame, WebP's VP8, VP8L or VP8X chunk), and whether it is animated (an APNG's acTL, a
 * WebP's VP8X animation flag); null when the type is none of the three or the header does not parse
 * (a truncated file among them).
 */
export function imageInfo(bytes: Uint8Array): ImageInfo | null {
  const ext = sniffBanner(bytes);
  const size = ext === 'png' ? pngSize(bytes) : ext === 'jpg' ? jpegSize(bytes) : ext === 'webp' ? webpSize(bytes) : null;
  return ext === null || size === null ? null : { ext, ...size };
}

export type BannerRefusal = 'invalid' | 'too_large';
export interface CheckedBanner { ext: BannerExt; type: string; bytes: Uint8Array }

/** Bytes held to a size, a pixel size, and (when `still`) no animation. */
function rule(bytes: Uint8Array, max: { bytes: number; width: number; height: number; still: boolean }): CheckedBanner | BannerRefusal {
  if (bytes.length === 0) return 'invalid';
  if (bytes.length > max.bytes) return 'too_large';
  const info = imageInfo(bytes);
  if (info === null || info.width < 1 || info.height < 1 || (max.still && info.animated)) return 'invalid';
  if (info.width > max.width || info.height > max.height) return 'too_large';
  return { ext: info.ext, type: BANNER_TYPES[info.ext], bytes };
}

/**
 * The rule the server holds an upload to: `too_large` past BANNER_BYTES_MAX bytes or
 * BANNER_WIDTH_MAX × BANNER_HEIGHT_MAX pixels; `invalid` when empty, when not PNG, JPEG or WebP by
 * its bytes, when its header does not parse, when animated, or for a size of 0. The type it is
 * stored as is the sniffed one.
 */
export function bannerRule(bytes: Uint8Array): CheckedBanner | BannerRefusal {
  return rule(bytes, { bytes: BANNER_BYTES_MAX, width: BANNER_WIDTH_MAX, height: BANNER_HEIGHT_MAX, still: true });
}

/** The client's rule on the player's own file, before it is re-encoded: ORIGINAL_* limits, animation allowed (the re-encoding keeps one frame). */
export function originalRule(bytes: Uint8Array): CheckedBanner | BannerRefusal {
  return rule(bytes, { bytes: ORIGINAL_BYTES_MAX, width: ORIGINAL_WIDTH_MAX, height: ORIGINAL_HEIGHT_MAX, still: false });
}

/** The size an image of `width` × `height` is drawn at: scaled down (never up) to fit BANNER_WIDTH_MAX × BANNER_HEIGHT_MAX, its aspect kept. */
export function encodeSize(width: number, height: number): { width: number; height: number } {
  const scale = Math.min(1, BANNER_WIDTH_MAX / width, BANNER_HEIGHT_MAX / height);
  return { width: Math.max(1, Math.min(BANNER_WIDTH_MAX, Math.round(width * scale))), height: Math.max(1, Math.min(BANNER_HEIGHT_MAX, Math.round(height * scale))) };
}

/** The bytes the client sends for the player's file, or null when it does not decode. */
export type EncodeBanner = (file: Blob) => Promise<Uint8Array | null>;

/** What encodeDrawn draws: the source rectangle (sx, sy, sw × sh) of the decoded image, at width × height. */
export interface DrawPlan { sx: number; sy: number; sw: number; sh: number; width: number; height: number }

/**
 * The browser's re-encoding: decoded (createImageBitmap; an animation's first frame), the rectangle
 * `plan` picks for its size drawn on an OffscreenCanvas (a canvas where there is none), then a WebP
 * at `quality`. A browser that cannot write WebP gives another type: then a JPEG at the same
 * quality. Given a `type` of `image/jpeg` it encodes that and nothing else (an avatar: the card's
 * renderer draws no WebP), on a canvas first filled with JPEG_BACKGROUND, since a JPEG has no
 * transparency and would turn a clear pixel black. Nothing of the file but its pixels survives. Outside a browser (no createImageBitmap) the
 * file goes as it is, and the server's rule alone decides. Null when the file does not decode.
 */
export async function encodeDrawn(file: Blob, plan: (width: number, height: number) => DrawPlan, quality: number, type?: 'image/jpeg'): Promise<Uint8Array | null> {
  if (typeof createImageBitmap !== 'function') return new Uint8Array(await file.arrayBuffer());
  let bitmap: ImageBitmap;
  try {
    bitmap = await createImageBitmap(file);
  } catch {
    return null;
  }
  try {
    const { sx, sy, sw, sh, width, height } = plan(bitmap.width, bitmap.height);
    const encode = async (as: string, fill = false): Promise<Blob | null> => {
      if (typeof OffscreenCanvas === 'function') {
        const canvas = new OffscreenCanvas(width, height);
        const ctx = canvas.getContext('2d');
        if (ctx === null) return null;
        if (fill) {
          ctx.fillStyle = JPEG_BACKGROUND;
          ctx.fillRect(0, 0, width, height);
        }
        ctx.drawImage(bitmap, sx, sy, sw, sh, 0, 0, width, height);
        return canvas.convertToBlob({ type: as, quality });
      }
      const canvas = document.createElement('canvas');
      canvas.width = width;
      canvas.height = height;
      const ctx = canvas.getContext('2d');
      if (ctx === null) return null;
      if (fill) {
        ctx.fillStyle = JPEG_BACKGROUND;
        ctx.fillRect(0, 0, width, height);
      }
      ctx.drawImage(bitmap, sx, sy, sw, sh, 0, 0, width, height);
      return new Promise((resolve) => canvas.toBlob(resolve, as, quality));
    };
    if (type === 'image/jpeg') {
      const jpeg = await encode(type, true);
      return jpeg === null ? null : new Uint8Array(await jpeg.arrayBuffer());
    }
    let out = await encode(ENCODE_TYPE);
    if (out !== null && out.type !== ENCODE_TYPE) out = await encode('image/jpeg');
    return out === null ? null : new Uint8Array(await out.arrayBuffer());
  } finally {
    bitmap.close();
  }
}

/** encodeDrawn of the whole image at encodeSize, at ENCODE_QUALITY. */
export const encodeBanner: EncodeBanner = (file) => encodeDrawn(file, (w, h) => ({ sx: 0, sy: 0, sw: w, sh: h, ...encodeSize(w, h) }), ENCODE_QUALITY);

/**
 * The client's check and re-encoding before an upload: the player's file against originalRule (its
 * size before its bytes are read), for a quick answer; then `encode`d (`invalid` when it does not
 * decode), and the result held to the server's bannerRule.
 */
export async function checkBanner(file: unknown, encode: EncodeBanner = encodeBanner): Promise<CheckedBanner | BannerRefusal> {
  if (!(file instanceof Blob) || file.size === 0) return 'invalid';
  if (file.size > ORIGINAL_BYTES_MAX) return 'too_large';
  const original = originalRule(new Uint8Array(await file.arrayBuffer()));
  if (typeof original === 'string') return original;
  const encoded = await encode(new Blob([new Uint8Array(original.bytes)], { type: original.type }));
  return encoded === null ? 'invalid' : bannerRule(encoded);
}

/**
 * A banner route's answer (POST or DELETE /api/banner) as a call's: 200 the stored file (POST) or
 * null (DELETE); an `invalid`, `too_large` or `too_fast` (429, the rate limit) refusal as itself;
 * anything else (401, 403 for a player who may not have one, 5xx) `failed`.
 */
export function bannerResOf<T>(status: number, body: unknown, ok: (body: unknown) => T | null):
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
