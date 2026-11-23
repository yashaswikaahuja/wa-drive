/**
 * Find and read QR codes in document photos and scans.
 *
 * zxing reads a QR well when it fills a good part of a clean image. In real uploads the QR is
 * small (a corner of a card photo), blurred, compressed and slightly rotated. This module
 * first navigates to the QR, then gives the reader a clean, enlarged view of it:
 *
 *   1. whole image, as uploaded (fast path)
 *   2. locate: ask zxing for symbols it detected but could not decode, and take their position
 *   3. for each located QR: crop with a margin, enlarge (1000 to 2000 px), grey, normalise,
 *      sharpen (plain, thresholded, and gamma + strong sharpen for washed-out blur), and retry
 *      with two binarizers
 *   4. no position found: overlapping tiles (2x2, 3x3), each enlarged the same way
 *
 * Stops at the first pass that yields a text accepted by `accept`. Never logs QR contents.
 */
import sharp from 'sharp';
import { readBarcodes, type ReadResult, type ReaderOptions } from 'zxing-wasm/reader';
import { ensureZxing } from './qr-image.js';

export interface LocateResult {
  texts: string[];
  /** Which pass produced the read: full, located, tile, upscaled, or none. */
  method: 'full' | 'located' | 'tile' | 'upscaled' | 'none';
  /** zxing calls made, for logs and tuning. */
  attempts: number;
  /** A QR was seen but could not be decoded (too blurry or damaged). */
  detectedButUnreadable: boolean;
}

const MAX_SIDE = 4000;
const TARGET_QR_SIDE = 1400;

const BASE: ReaderOptions = {
  formats: ['QRCode'],
  tryHarder: true,
  tryRotate: true,
  tryInvert: true,
  tryDownscale: true,
  tryDenoise: true,
  maxNumberOfSymbols: 4,
};

interface Box { left: number; top: number; width: number; height: number }

async function read(image: Buffer, opts: ReaderOptions = {}): Promise<ReadResult[]> {
  try {
    return await readBarcodes(new Uint8Array(image), { ...BASE, ...opts });
  } catch {
    return [];
  }
}

function boxOf(r: ReadResult, W: number, H: number): Box | null {
  const p = r.position;
  if (!p) return null;
  const xs = [p.topLeft.x, p.topRight.x, p.bottomLeft.x, p.bottomRight.x];
  const ys = [p.topLeft.y, p.topRight.y, p.bottomLeft.y, p.bottomRight.y];
  const minX = Math.min(...xs), maxX = Math.max(...xs), minY = Math.min(...ys), maxY = Math.max(...ys);
  const side = Math.max(maxX - minX, maxY - minY);
  if (!(side > 8)) return null;
  // Margin: quiet zone plus room for a position estimate that is a little off.
  const m = side * 0.18;
  const left = Math.max(0, Math.floor(minX - m));
  const top = Math.max(0, Math.floor(minY - m));
  return {
    left, top,
    width: Math.min(W - left, Math.ceil(maxX - minX + 2 * m)),
    height: Math.min(H - top, Math.ceil(maxY - minY + 2 * m)),
  };
}

interface View { target: number; threshold?: number; gamma?: boolean; sigma: number }

/**
 * Located QR views, cheapest first. The gamma + strong sharpen views recover blurred JPEGs
 * whose dark modules have washed out to grey; the other sizes help when zxing's sampling
 * grid does not fit the default 1400 px enlargement.
 */
const LOCATED_VIEWS: View[] = [
  { target: TARGET_QR_SIDE, sigma: 1.2 },
  { target: TARGET_QR_SIDE, sigma: 1.2, threshold: 128 },
  { target: TARGET_QR_SIDE, sigma: 1.2, threshold: 150 },
  { target: TARGET_QR_SIDE, sigma: 1.2, threshold: 105 },
  { target: TARGET_QR_SIDE, sigma: 2.5, gamma: true },
  { target: 2000, sigma: 2.5, gamma: true },
  { target: 1000, sigma: 1.2 },
  { target: 2000, sigma: 1.2 },
];

/** Crop, enlarge so the QR is ~`target` px, add a white quiet zone, grey, normalise, sharpen. */
async function enhance(src: sharp.Sharp, box: Box, view: Partial<View> = {}): Promise<Buffer> {
  const target = view.target ?? TARGET_QR_SIDE;
  const scale = Math.min(8, Math.max(1, target / Math.max(box.width, box.height)));
  let img = src.clone()
    .extract(box)
    .resize({ width: Math.round(box.width * scale), kernel: 'lanczos3' })
    .grayscale();
  if (view.gamma) img = img.gamma(2.2);
  img = img.normalise()
    .sharpen(view.sigma && view.sigma > 2 ? { sigma: view.sigma, m1: 1, m2: 3 } : { sigma: view.sigma ?? 1.2 })
    .extend({ top: 60, bottom: 60, left: 60, right: 60, background: '#ffffff' });
  if (view.threshold) img = img.threshold(view.threshold);
  return img.png().toBuffer();
}

function tiles(W: number, H: number): Box[] {
  const out: Box[] = [];
  for (const n of [2, 3]) {
    const tw = Math.ceil(W / n * 1.4), th = Math.ceil(H / n * 1.4);
    for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) {
      const left = Math.max(0, Math.min(W - tw, Math.round(i * (W - tw) / Math.max(1, n - 1))));
      const top = Math.max(0, Math.min(H - th, Math.round(j * (H - th) / Math.max(1, n - 1))));
      out.push({ left, top, width: Math.min(tw, W), height: Math.min(th, H) });
    }
  }
  return out;
}

export async function locateAndReadQr(
  image: Buffer,
  accept: (text: string) => boolean = () => true,
  opts: { quick?: boolean } = {},
): Promise<LocateResult> {
  await ensureZxing();
  let attempts = 0;
  const texts: string[] = [];
  const take = (results: ReadResult[]) => {
    for (const r of results) if (r.isValid && r.text && !texts.includes(r.text)) texts.push(r.text);
    return texts.some(accept);
  };
  const done = (method: LocateResult['method'], detectedButUnreadable = false): LocateResult =>
    ({ texts, method: texts.some(accept) ? method : 'none', attempts, detectedButUnreadable });

  let src: sharp.Sharp;
  let W: number, H: number, normalised: Buffer;
  try {
    // Apply EXIF rotation, drop alpha, cap the size so huge scans stay fast.
    const prepared = await sharp(image, { failOn: 'none' }).rotate().flatten({ background: '#ffffff' })
      .resize({ width: MAX_SIDE, height: MAX_SIDE, fit: 'inside', withoutEnlargement: true })
      .png().toBuffer({ resolveWithObject: true });
    normalised = prepared.data;
    W = prepared.info.width; H = prepared.info.height;
    src = sharp(normalised);
  } catch {
    return { texts, method: 'none', attempts, detectedButUnreadable: false };
  }

  // 1. As uploaded.
  attempts++;
  if (take(await read(normalised))) return done('full');

  // 2. Navigate: positions of QR symbols zxing saw but could not decode.
  attempts++;
  const seen = (await read(normalised, { returnErrors: true })).filter((r) => !r.isValid);
  const boxes = seen.map((r) => boxOf(r, W, H)).filter((b): b is Box => !!b);

  // 3. Clean, enlarged view of each located QR.
  for (const box of boxes) {
    for (const v of LOCATED_VIEWS) {
      const view = await enhance(src, box, v);
      for (const binarizer of ['LocalAverage', 'GlobalHistogram'] as const) {
        attempts++;
        if (take(await read(view, { binarizer }))) return done('located');
      }
    }
  }

  // 4. Nothing located: search tiles. Stop early once a QR is detected inside a tile.
  if (!boxes.length && !opts.quick) {
    for (const tile of tiles(W, H)) {
      const view = await enhance(src, tile);
      attempts++;
      const results = await read(view, { returnErrors: true });
      if (take(results.filter((r) => r.isValid))) return done('tile');
      if (results.some((r) => !r.isValid)) {
        for (const threshold of [128, 150]) {
          attempts++;
          if (take(await read(await enhance(src, tile, { threshold })))) return done('tile');
        }
      }
    }
  }

  // 5. Small images: enlarge the whole thing once.
  if (Math.max(W, H) < 1600 && !opts.quick) {
    attempts++;
    if (take(await read(await enhance(src, { left: 0, top: 0, width: W, height: H })))) return done('upscaled');
  }

  return done('none', boxes.length > 0);
}
