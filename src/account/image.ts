// The image bytes the avatar and banner rules read (avatarUpload.ts, bannerUpload.ts): the file's type
// by its first bytes (never its name or its declared type; no SVG, no GIF), its size and animation from
// its own header, and the browser's re-encoding to a JPEG (an avatar) or a WebP (a banner).

export const IMAGE_EXTS = ['png', 'jpg', 'webp'] as const;
export type ImageExt = (typeof IMAGE_EXTS)[number];
/** The content type of each. */
export const IMAGE_TYPES: Readonly<Record<ImageExt, string>> = { png: 'image/png', jpg: 'image/jpeg', webp: 'image/webp' };
/** What a JPEG is drawn on: the ice theme's background, for the pixels a picture leaves clear. */
export const JPEG_BACKGROUND = '#1b2230';

const startsWith = (b: Uint8Array, at: number, sig: readonly number[]) => at + sig.length <= b.length && sig.every((x, i) => b[at + i] === x);
const ascii = (s: string) => [...s].map((c) => c.charCodeAt(0));
const u16be = (b: Uint8Array, at: number) => (b[at] << 8) | b[at + 1];
const u16le = (b: Uint8Array, at: number) => b[at] | (b[at + 1] << 8);
const u24le = (b: Uint8Array, at: number) => b[at] | (b[at + 1] << 8) | (b[at + 2] << 16);
const u32be = (b: Uint8Array, at: number) => ((b[at] << 24) >>> 0) + ((b[at + 1] << 16) | (b[at + 2] << 8) | b[at + 3]);
const u32le = (b: Uint8Array, at: number) => (b[at] | (b[at + 1] << 8) | (b[at + 2] << 16)) + ((b[at + 3] << 24) >>> 0);

const PNG_SIG = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];

/** The file's type by its first bytes: PNG, JPEG or WebP; null for anything else (SVG and GIF among them). */
export function sniffImage(head: Uint8Array): ImageExt | null {
  if (startsWith(head, 0, PNG_SIG)) return 'png';
  if (startsWith(head, 0, [0xff, 0xd8, 0xff])) return 'jpg';
  if (startsWith(head, 0, ascii('RIFF')) && startsWith(head, 8, ascii('WEBP'))) return 'webp';
  return null;
}

export interface ImageInfo { ext: ImageExt; width: number; height: number; animated: boolean }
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
  const ext = sniffImage(bytes);
  const size = ext === 'png' ? pngSize(bytes) : ext === 'jpg' ? jpegSize(bytes) : ext === 'webp' ? webpSize(bytes) : null;
  return ext === null || size === null ? null : { ext, ...size };
}

/** What encodeDrawn draws: the source rectangle (sx, sy, sw × sh) of the decoded image, at width × height. */
export interface DrawPlan { sx: number; sy: number; sw: number; sh: number; width: number; height: number }

/**
 * The browser's re-encoding: decoded (createImageBitmap; an animation's first frame), the rectangle
 * `plan` picks for its size drawn on an OffscreenCanvas (a canvas where there is none), then encoded
 * as `type` at `quality`. A JPEG (the default; an avatar: the card's renderer draws no WebP) is drawn
 * on a canvas first filled with JPEG_BACKGROUND, since a JPEG has no transparency and would turn a
 * clear pixel black. A WebP (a banner) keeps its transparency; a browser that cannot write WebP
 * answers another type, and then this answers null. Nothing of the file but its pixels survives.
 * Outside a browser (no createImageBitmap) the file goes as it is, and the server's rule alone
 * decides. Null when the file does not decode.
 */
export async function encodeDrawn(
  file: Blob,
  plan: (width: number, height: number) => DrawPlan,
  quality: number,
  type: 'image/jpeg' | 'image/webp' = 'image/jpeg',
): Promise<Uint8Array | null> {
  if (typeof createImageBitmap !== 'function') return new Uint8Array(await file.arrayBuffer());
  let bitmap: ImageBitmap;
  try {
    bitmap = await createImageBitmap(file);
  } catch {
    return null;
  }
  try {
    const { sx, sy, sw, sh, width, height } = plan(bitmap.width, bitmap.height);
    const encode = async (): Promise<Blob | null> => {
      const paint = (ctx: OffscreenCanvasRenderingContext2D | CanvasRenderingContext2D) => {
        if (type === 'image/jpeg') {
          ctx.fillStyle = JPEG_BACKGROUND;
          ctx.fillRect(0, 0, width, height);
        }
        ctx.drawImage(bitmap, sx, sy, sw, sh, 0, 0, width, height);
      };
      if (typeof OffscreenCanvas === 'function') {
        const canvas = new OffscreenCanvas(width, height);
        const ctx = canvas.getContext('2d');
        if (ctx === null) return null;
        paint(ctx);
        return canvas.convertToBlob({ type, quality });
      }
      const canvas = document.createElement('canvas');
      canvas.width = width;
      canvas.height = height;
      const ctx = canvas.getContext('2d');
      if (ctx === null) return null;
      paint(ctx);
      return new Promise((resolve) => canvas.toBlob(resolve, type, quality));
    };
    const out = await encode();
    return out === null || (type === 'image/webp' && out.type !== type) ? null : new Uint8Array(await out.arrayBuffer());
  } finally {
    bitmap.close();
  }
}
