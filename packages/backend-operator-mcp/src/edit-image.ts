/**
 * Image edits on the server, for the Hub tool hub_edit_image: crop, rotate, resize and a size
 * limit, as a form's photo or signature needs. The result is always a new image; the input is not
 * changed. Steps run in this order:
 *
 *   1. EXIF orientation is applied, so the image is as hub_view_file shows it.
 *   2. crop:   a box in fractions of that image (0-1 from the top left), so the box the AI picked on
 *              the viewed copy is the same box on the full image.
 *   3. rotate: 90, 180 or 270 degrees clockwise.
 *   4. resize: width and/or height in pixels. fit "inside" keeps the whole image within the size,
 *              "cover" fills the size exactly and trims the overflow from the centre, "fill"
 *              stretches it. Never enlarges with "inside".
 *   5. Transparent areas become white; then JPEG (default) or PNG.
 *   6. maxKB (JPEG): the highest quality that fits (90 first, then the lowest, then a binary search).
 */
import sharp from 'sharp';

export type Fit = 'inside' | 'cover' | 'fill';
export type Format = 'jpeg' | 'png';
export interface Crop { left: number; top: number; width: number; height: number }
export interface EditOptions {
  crop?: Crop | null;
  rotate?: 0 | 90 | 180 | 270;
  width?: number | null;
  height?: number | null;
  fit?: Fit;
  format?: Format;
  maxKB?: number | null;
}

/** Input formats accepted (customer photos and scans). PDFs are not images. */
const FORMATS = new Set(['jpeg', 'png', 'webp', 'heif', 'tiff', 'gif']);
/** A decoded input may have at most this many pixels (a 40 MP phone photo fits; a decompression bomb does not). */
export const MAX_INPUT_PIXELS = 50_000_000;
/** Output sides in pixels. */
export const MIN_SIDE = 16;
export const MAX_SIDE = 4000;
/** JPEG quality: the default, and the lowest tried for maxKB. */
const Q_MAX = 90;
const Q_MIN = 20;

export class EditError extends Error {}

type Raw = { data: Buffer; info: { width: number; height: number; channels: number } };
const toRaw = async (img: sharp.Sharp): Promise<Raw> => {
  const { data, info } = await img.raw().toBuffer({ resolveWithObject: true });
  return { data, info: { width: info.width, height: info.height, channels: info.channels } };
};
const fromRaw = (r: Raw) => sharp(r.data, { raw: { width: r.info.width, height: r.info.height, channels: r.info.channels as 1 | 2 | 3 | 4 }, limitInputPixels: MAX_INPUT_PIXELS });

export async function editImage(
  input: Buffer, o: EditOptions,
): Promise<{ data: Buffer; width: number; height: number; format: Format; quality: number | null }> {
  const meta = await sharp(input, { limitInputPixels: MAX_INPUT_PIXELS }).metadata().catch(() => null);
  if (!meta?.format || !FORMATS.has(meta.format)) throw new EditError('not_an_image');
  // Orientation first, so the crop box and the size are of the upright image. Steps hand over
  // raw pixels (no encode in between); the last step shrinks to MAX_SIDE before any encode.
  let first = sharp(input, { failOn: 'none', limitInputPixels: MAX_INPUT_PIXELS, pages: 1 }).rotate();
  // Without a crop nothing needs the full resolution: shrink to MAX_SIDE right away (less memory).
  if (!o.crop) first = first.resize({ width: MAX_SIDE, height: MAX_SIDE, fit: 'inside', withoutEnlargement: true });
  let cur = await toRaw(first);
  const W = cur.info.width;
  const H = cur.info.height;

  if (o.crop) {
    const left = Math.round(o.crop.left * W);
    const top = Math.round(o.crop.top * H);
    const width = Math.min(Math.round(o.crop.width * W), W - left);
    const height = Math.min(Math.round(o.crop.height * H), H - top);
    if (width < MIN_SIDE || height < MIN_SIDE) throw new EditError('crop_too_small');
    cur = await toRaw(fromRaw(cur).extract({ left, top, width, height }));
  }
  let img = fromRaw(cur);
  if (o.rotate) img = img.rotate(o.rotate);
  if (o.width || o.height) {
    img = img.resize({
      width: o.width ?? undefined,
      height: o.height ?? undefined,
      fit: o.fit ?? 'inside',
      position: 'centre',
      withoutEnlargement: (o.fit ?? 'inside') === 'inside',
    });
  }
  cur = await toRaw(img.flatten({ background: '#ffffff' }));
  if (cur.info.width > MAX_SIDE || cur.info.height > MAX_SIDE) {
    // Too large for a form upload; bring the long side down to MAX_SIDE.
    cur = await toRaw(fromRaw(cur).resize({ width: MAX_SIDE, height: MAX_SIDE, fit: 'inside' }));
  }
  const base = cur;
  const format = o.format ?? 'jpeg';
  if (format === 'png') {
    const data = await fromRaw(base).png({ compressionLevel: 9 }).toBuffer();
    if (o.maxKB && data.length > o.maxKB * 1024) throw new EditError('cannot_meet_size');
    return { data, width: base.info.width, height: base.info.height, format, quality: null };
  }
  const encode = (quality: number) => fromRaw(base).jpeg({ quality, mozjpeg: true }).toBuffer();
  const result = (data: Buffer, quality: number) => ({ data, width: base.info.width, height: base.info.height, format, quality });
  const top = await encode(Q_MAX);
  const limit = o.maxKB ? o.maxKB * 1024 : Infinity;
  if (top.length <= limit) return result(top, Q_MAX);
  // Fail fast when even the lowest quality is too big.
  const floor = await encode(Q_MIN);
  if (floor.length > limit) throw new EditError('cannot_meet_size');
  // The highest quality in [Q_MIN, Q_MAX) that fits: file size falls as quality falls.
  let lo = Q_MIN + 1;
  let hi = Q_MAX - 1;
  let best: { data: Buffer; quality: number } = { data: floor, quality: Q_MIN };
  while (lo <= hi) {
    const mid = Math.floor((lo + hi) / 2);
    const data = await encode(mid);
    if (data.length <= limit) { best = { data, quality: mid }; lo = mid + 1; } else hi = mid - 1;
  }
  return result(best.data, best.quality);
}
