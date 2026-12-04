// A custom profile banner: the player's own image, at most one per player, stored at
// `<user id>/banner.<ext>` in the public `banners` bucket (supabase/migrations/
// 20261204000008_banner_bucket.sql). The client checks a file before it goes up: its type by its
// first bytes (never its name or its declared type; no SVG, no GIF), its size, and its pixel size
// once decoded. The bucket checks type and size again. A banner's URL is built from the player's id
// and one of BANNER_EXTS alone, never from anything a player wrote, with `?v=` its upload time so a
// replaced banner shows at once.

export const BANNER_EXTS = ['png', 'jpg', 'webp'] as const;
export type BannerExt = (typeof BANNER_EXTS)[number];
/** The content type each is stored with: the bucket's allowed_mime_types. */
export const BANNER_TYPES: Readonly<Record<BannerExt, string>> = { png: 'image/png', jpg: 'image/jpeg', webp: 'image/webp' };
/** The bucket's file_size_limit: 1 MiB. */
export const BANNER_BYTES_MAX = 1_048_576;
export const BANNER_WIDTH_MAX = 3000;
export const BANNER_HEIGHT_MAX = 1000;

/** A stored banner: its extension and `v`, when it was last written (ms since the epoch). */
export interface BannerFile { ext: BannerExt; v: number }

export function isBannerExt(v: unknown): v is BannerExt {
  return typeof v === 'string' && (BANNER_EXTS as readonly string[]).includes(v);
}

/** A BannerFile from a read (profile_page's `banner_file`, own_banner), or null for anything else. */
export function bannerFileOf(v: unknown): BannerFile | null {
  if (typeof v !== 'object' || v === null) return null;
  const { ext, v: at } = v as { ext?: unknown; v?: unknown };
  return isBannerExt(ext) && typeof at === 'number' && Number.isSafeInteger(at) && at >= 0 ? { ext, v: at } : null;
}

/** Where a player's banner of this extension is stored, within the bucket. */
export function bannerPath(userId: string, ext: BannerExt): string {
  return `${userId}/banner.${ext}`;
}

const PATH = /^([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})\/banner\.(png|jpg|webp)$/;

/** The player a banner's path belongs to, or null for a path that is no banner's. */
export function bannerOwner(path: string): string | null {
  return PATH.exec(path)?.[1] ?? null;
}

const startsWith = (b: Uint8Array, at: number, sig: readonly number[]) => sig.every((x, i) => b[at + i] === x);
const ascii = (s: string) => [...s].map((c) => c.charCodeAt(0));

/** The file's type by its first 12 bytes: PNG, JPEG or WebP; null for anything else (SVG and GIF among them). */
export function sniffBanner(head: Uint8Array): BannerExt | null {
  if (startsWith(head, 0, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) return 'png';
  if (startsWith(head, 0, [0xff, 0xd8, 0xff])) return 'jpg';
  if (startsWith(head, 0, ascii('RIFF')) && startsWith(head, 8, ascii('WEBP'))) return 'webp';
  return null;
}

export interface ImageSize { width: number; height: number }
/** The image's size in pixels once decoded, or null when it does not decode. */
export type DecodeImage = (file: Blob) => Promise<ImageSize | null>;

/** The browser's decoder (createImageBitmap); null where there is none. */
export const decodeImage: DecodeImage = async (file) => {
  if (typeof createImageBitmap !== 'function') return null;
  try {
    const bitmap = await createImageBitmap(file);
    const size = { width: bitmap.width, height: bitmap.height };
    bitmap.close();
    return size;
  } catch {
    return null;
  }
};

export type BannerRefusal = 'invalid' | 'too_large';
export interface CheckedBanner { ext: BannerExt; type: string; bytes: Uint8Array }

/**
 * The file as it goes up, or why not: `too_large` past BANNER_BYTES_MAX bytes or
 * BANNER_WIDTH_MAX × BANNER_HEIGHT_MAX pixels; `invalid` for no file, an empty one, one that is not
 * PNG, JPEG or WebP by its bytes, or one that does not decode.
 */
export async function checkBanner(file: unknown, decode: DecodeImage): Promise<CheckedBanner | BannerRefusal> {
  if (!(file instanceof Blob) || file.size === 0) return 'invalid';
  if (file.size > BANNER_BYTES_MAX) return 'too_large';
  const bytes = new Uint8Array(await file.arrayBuffer());
  const ext = sniffBanner(bytes.subarray(0, 12));
  if (ext === null) return 'invalid';
  const type = BANNER_TYPES[ext];
  const size = await decode(new Blob([bytes], { type }));
  if (size === null || !(size.width >= 1 && size.height >= 1)) return 'invalid';
  if (size.width > BANNER_WIDTH_MAX || size.height > BANNER_HEIGHT_MAX) return 'too_large';
  return { ext, type, bytes };
}
