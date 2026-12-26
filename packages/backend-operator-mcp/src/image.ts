import sharp from 'sharp';

export const VIEW_MAX_SIDE = 1600;
export const VIEW_MAX_BYTES = 1.5 * 1024 * 1024;

/** A JPEG for hub_view_file: long side at most 1600 px, at most 1.5 MB, EXIF orientation applied. */
export async function toViewJpeg(input: Buffer): Promise<Buffer> {
  for (const [side, quality] of [[VIEW_MAX_SIDE, 82], [VIEW_MAX_SIDE, 68], [1200, 62], [900, 55]] as const) {
    const out = await sharp(input, { failOn: 'none' })
      .rotate()
      .resize({ width: side, height: side, fit: 'inside', withoutEnlargement: true })
      .jpeg({ quality, mozjpeg: true })
      .toBuffer();
    if (out.length <= VIEW_MAX_BYTES) return out;
  }
  throw new Error('image_too_large');
}
