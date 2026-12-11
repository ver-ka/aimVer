// A supporter's custom banner: their own image across the top of /u/<handle>, at most one per player,
// stored at `<user id>/banner.<webp|jpg>` in the public `banners` bucket (supabase/migrations/
// 20261204000024_supporter.sql; profiles.banner_ext names which). Only the server writes it (POST
// /api/banner, src/server/banner.ts), and only for a supporter, after holding the bytes to bannerRule:
// a WebP or a JPEG by the file's first bytes (never its name or its declared type; stored as that
// type), not animated, at most BANNER_WIDTH_MAX × BANNER_HEIGHT_MAX pixels read from the image's own
// header (imageInfo, src/account/image.ts), at most BANNER_BYTES_MAX bytes. The client first checks
// the player's file against bannerOriginalRule (PNG, JPEG or WebP; larger limits, for a quick answer),
// then re-encodes it (encodeBanner: decoded, scaled down to fit 1500 × 500, a WebP at BANNER_QUALITY,
// or a JPEG in a browser that writes no WebP, as Safari may not), which drops its metadata (EXIF, GPS),
// any animation and any bytes after the image, and sends that; the server's answer is the one that counts.
//
// A banner's URL is built from the project's own origin, the player's id and one of BANNER_EXTS alone,
// never from anything a player wrote, with `?v=` the server's stamp (its upload time) so a replaced
// banner shows at once: storageBannerUrl. profile_page hands the path and stamp
// (`<id>/banner.<ext>?v=<ms>`) only while the player is a supporter; bannerOfPage takes exactly that
// shape for that player and nothing else.

import { IMAGE_TYPES, encodeDrawn, imageInfo } from './image';

export const BANNER_BUCKET = 'banners';
/** The formats a banner is stored as, by its name's extension: a WebP, or a JPEG where the browser writes no WebP. */
export const BANNER_EXTS = ['webp', 'jpg'] as const;
export type BannerExt = (typeof BANNER_EXTS)[number];
/** The type each is stored as: the bucket's allowed_mime_types. */
export const BANNER_TYPES: Readonly<Record<BannerExt, string>> = { webp: 'image/webp', jpg: 'image/jpeg' };
/** What the server stores at most: the bucket's file_size_limit and the route's body limit, 512 KiB. */
export const BANNER_BYTES_MAX = 524_288;
export const BANNER_WIDTH_MAX = 1500;
export const BANNER_HEIGHT_MAX = 500;
/** The player's own file, before the client re-encodes it: 8 MiB at most, 6000 pixels a side (as an avatar's). */
export const BANNER_ORIGINAL_BYTES_MAX = 8_388_608;
export const BANNER_ORIGINAL_SIDE_MAX = 6000;
/** The quality the client re-encodes at. */
export const BANNER_QUALITY = 0.85;

export interface CheckedBanner { ext: BannerExt; type: string; bytes: Uint8Array }
export type BannerRefusal = 'invalid' | 'too_large';
/** What a banner call may be refused with, beyond offline and failed. */
export type BannerError = 'invalid' | 'too_large' | 'too_fast' | 'not_supporter';

/** Where a player's banner of format `ext` is stored, within the bucket. */
export function bannerPath(userId: string, ext: BannerExt): string {
  return `${userId}/banner.${ext}`;
}

/** Every path a player's banner may be stored at: what a removal deletes. */
export function bannerPaths(userId: string): string[] {
  return BANNER_EXTS.map((ext) => bannerPath(userId, ext));
}

const UUID = '[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}';
const PATH = new RegExp(`^(${UUID})/banner\\.(webp|jpg)$`);

export const isBannerExt = (v: unknown): v is BannerExt => (BANNER_EXTS as readonly unknown[]).includes(v);

/** The player and format of the banner `path` is, or null for a path that is no banner's. */
export function bannerOfPath(path: string): { userId: string; ext: BannerExt } | null {
  const m = PATH.exec(path);
  return m === null || !isBannerExt(m[2]) ? null : { userId: m[1], ext: m[2] };
}

/**
 * The rule the server holds an upload to: `too_large` past BANNER_BYTES_MAX bytes (before its header is
 * read) or past BANNER_WIDTH_MAX × BANNER_HEIGHT_MAX pixels; `invalid` when empty, when not a WebP or a
 * JPEG by its bytes (a PNG or an APNG among them: the client re-encodes), when its header does not
 * parse, when animated, or for a size of 0. The type it is stored as is the sniffed one.
 */
export function bannerRule(bytes: Uint8Array): CheckedBanner | BannerRefusal {
  if (bytes.length === 0) return 'invalid';
  if (bytes.length > BANNER_BYTES_MAX) return 'too_large';
  const info = imageInfo(bytes);
  if (info === null || !isBannerExt(info.ext) || info.animated || info.width < 1 || info.height < 1) return 'invalid';
  if (info.width > BANNER_WIDTH_MAX || info.height > BANNER_HEIGHT_MAX) return 'too_large';
  return { ext: info.ext, type: BANNER_TYPES[info.ext], bytes };
}

/**
 * The client's rule on the player's own file, before it is re-encoded: PNG, JPEG or WebP by its bytes,
 * at most BANNER_ORIGINAL_BYTES_MAX bytes and BANNER_ORIGINAL_SIDE_MAX pixels a side, at least 1 × 1;
 * animation allowed (the re-encoding keeps one frame). Its size in pixels.
 */
export function bannerOriginalRule(bytes: Uint8Array): BannerRefusal | { width: number; height: number } {
  if (bytes.length === 0) return 'invalid';
  if (bytes.length > BANNER_ORIGINAL_BYTES_MAX) return 'too_large';
  const info = imageInfo(bytes);
  if (info === null || info.width < 1 || info.height < 1) return 'invalid';
  if (info.width > BANNER_ORIGINAL_SIDE_MAX || info.height > BANNER_ORIGINAL_SIDE_MAX) return 'too_large';
  return { width: info.width, height: info.height };
}

/** The size an image of `width` × `height` is drawn at: scaled down (never up) to fit BANNER_WIDTH_MAX × BANNER_HEIGHT_MAX, its aspect kept. */
export function encodeSize(width: number, height: number): { width: number; height: number } {
  const scale = Math.min(1, BANNER_WIDTH_MAX / width, BANNER_HEIGHT_MAX / height);
  return {
    width: Math.max(1, Math.min(BANNER_WIDTH_MAX, Math.round(width * scale))),
    height: Math.max(1, Math.min(BANNER_HEIGHT_MAX, Math.round(height * scale))),
  };
}

/** The bytes the client sends for the player's file, or null when it does not decode. */
export type EncodeBanner = (file: Blob) => Promise<Uint8Array | null>;

/**
 * `drawn` (encodeDrawn) of the whole image at encodeSize and BANNER_QUALITY: a WebP, or, when that
 * gives none (a browser that writes no WebP answers another type, and encodeDrawn then null), a JPEG.
 */
export function encodeBannerVia(drawn: typeof encodeDrawn): EncodeBanner {
  const plan = (w: number, h: number) => ({ sx: 0, sy: 0, sw: w, sh: h, ...encodeSize(w, h) });
  return async (file) => (await drawn(file, plan, BANNER_QUALITY, 'image/webp')) ?? drawn(file, plan, BANNER_QUALITY, 'image/jpeg');
}

/** encodeBannerVia the browser's encodeDrawn. */
export const encodeBanner: EncodeBanner = encodeBannerVia(encodeDrawn);

/**
 * The client's check and re-encoding before an upload: the player's file against bannerOriginalRule
 * (its size before its bytes are read), for a quick answer; then `encode`d (`invalid` when it does not
 * decode), and the result held to the server's bannerRule.
 */
export async function checkBanner(file: unknown, encode: EncodeBanner = encodeBanner): Promise<CheckedBanner | BannerRefusal> {
  if (!(file instanceof Blob) || file.size === 0) return 'invalid';
  if (file.size > BANNER_ORIGINAL_BYTES_MAX) return 'too_large';
  const bytes = new Uint8Array(await file.arrayBuffer());
  const original = bannerOriginalRule(bytes);
  if (typeof original === 'string') return original;
  // bannerOriginalRule took it, so imageInfo reads it: sent as the type its bytes are.
  const encoded = await encode(new Blob([bytes], { type: IMAGE_TYPES[imageInfo(bytes)!.ext] }));
  return encoded === null ? 'invalid' : bannerRule(encoded);
}

/** The public URL of a player's stored banner of format `ext`: under `origin` (the project's), `?v=` its stamp (ms since the epoch). */
export function storageBannerUrl(origin: string, userId: string, ext: BannerExt, v: number): string {
  return `${new URL(origin).origin}/storage/v1/object/public/${BANNER_BUCKET}/${bannerPath(userId, ext)}?v=${v}`;
}

/**
 * storageBannerUrl for a stamp read back (profiles.banner_at and banner_ext, profile_page's path): null
 * for no origin, an origin that does not parse, an id that is no lowercase UUID, a format not of
 * BANNER_EXTS, or a stamp that is no whole number of ms of 1 to 15 digits.
 */
export function bannerUrlOf(origin: string | null, userId: string, ext: unknown, v: number): string | null {
  if (origin === null || !new RegExp(`^${UUID}$`).test(userId) || !isBannerExt(ext) || !Number.isSafeInteger(v) || v < 0 || v >= 1e15) return null;
  try {
    if (new URL(origin).origin === 'null') return null;
  } catch {
    return null;
  }
  return storageBannerUrl(origin, userId, ext, v);
}

const PAGE_BANNER = new RegExp(`^(${UUID})/banner\\.(webp|jpg)\\?v=([0-9]{1,15})$`);

/**
 * profile_page's `banner` (`<id>/banner.<webp|jpg>?v=<ms>`, set only while the player is a supporter) as the
 * file's URL under the project's `origin`; null for anything else: no key, another player's id, any
 * other shape, or no origin to build it under.
 */
export function bannerOfPage(v: unknown, userId: string, origin: string | null): string | null {
  const m = typeof v === 'string' ? PAGE_BANNER.exec(v) : null;
  return m === null || m[1] !== userId ? null : bannerUrlOf(origin, userId, m[2], Number(m[3]));
}

/**
 * A banner route's answer (POST or DELETE /api/banner) as a call's: 200 the stamp and the stored format `{ v, ext }` (POST); an
 * `invalid`, `too_large`, `too_fast` (429) or `not_supporter` (403) refusal as itself; anything else
 * (401, 403 `refused`, 5xx) `failed`.
 */
export function bannerResOf(status: number, body: unknown): { ok: true; data: { v: number; ext: BannerExt } } | { ok: false; error: BannerError | 'failed' } {
  const error = typeof body === 'object' && body !== null && 'error' in body ? (body as { error: unknown }).error : undefined;
  if (status === 200 && error === undefined) {
    const { v, ext } = typeof body === 'object' && body !== null ? (body as { v?: unknown; ext?: unknown }) : {};
    return typeof v === 'number' && Number.isSafeInteger(v) && v >= 0 && isBannerExt(ext) ? { ok: true, data: { v, ext } } : { ok: false, error: 'failed' };
  }
  if (error === 'invalid' || error === 'too_large' || error === 'too_fast' || error === 'not_supporter') return { ok: false, error };
  return { ok: false, error: 'failed' };
}
