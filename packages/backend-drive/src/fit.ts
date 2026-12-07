/**
 * Fit a stored file to a portal's upload rule before the extension places it (roadmap 1.2).
 *
 * The rule comes from the page (`rules.upload` from the extension's CcUploadRule) and reaches
 * `GET /drive/download/:fileId?fit=1&...` as query parameters. Images are re-encoded to the
 * rule; PDFs are passed through and only checked. Nothing is stored: the fitted copy is
 * returned to the caller and the original in Drive is untouched.
 */
import sharp from 'sharp';
import { PDFDocument } from 'pdf-lib';

export interface FitSpec {
  minKb?: number;
  maxKb?: number;
  widthPx?: number;
  heightPx?: number;
  widthCm?: number;
  heightCm?: number;
  /** Lower-case extensions (jpg, png, pdf, ...). `image` means any image type. */
  formats?: string[];
}

export interface FitInfo {
  /** The returned bytes differ from the stored file. */
  changed: boolean;
  /** Every rule in the spec is met. */
  ok: boolean;
  kb: number;
  width?: number;
  height?: number;
  format: string;
  /** Why `ok` is false, or what was done (`resized`, `padded`, `wrapped_pdf`, ...). */
  notes: string[];
}

export interface FitResult { buffer: Buffer; mime: string; ext: string; info: FitInfo }

/** 300 dpi, the print density portals assume when they give a size in cm. */
const PX_PER_CM = 300 / 2.54;
const IMAGE_MIME = /^image\/(jpeg|png|webp|gif)$/;
const KNOWN_FORMATS = new Set(['jpg', 'png', 'pdf', 'gif', 'webp', 'image', 'tiff', 'bmp']);

function num(v: unknown, min: number, max: number): number | undefined {
  if (v == null || v === '') return undefined;
  const n = Number(v);
  return Number.isFinite(n) && n >= min && n <= max ? n : undefined;
}

/** Read the fit rule from a request query. Returns null unless `fit=1`. */
export function parseFitQuery(q: Record<string, unknown>): FitSpec | null {
  if (String(q.fit || '') !== '1') return null;
  const spec: FitSpec = {
    minKb: num(q.minKb, 0.5, 20480),
    maxKb: num(q.maxKb, 1, 20480),
    widthPx: num(q.w, 20, 5000),
    heightPx: num(q.h, 20, 5000),
    widthCm: num(q.wcm, 0.5, 60),
    heightCm: num(q.hcm, 0.5, 60),
  };
  const formats = String(q.formats || '').toLowerCase().split(',').map((s) => s.trim())
    .map((s) => (s === 'jpeg' ? 'jpg' : s === 'tif' ? 'tiff' : s)).filter((s) => KNOWN_FORMATS.has(s));
  if (formats.length) spec.formats = Array.from(new Set(formats));
  if (spec.minKb != null && spec.maxKb != null && spec.minKb >= spec.maxKb) delete spec.minKb;
  if ((spec.widthPx == null) !== (spec.heightPx == null)) { delete spec.widthPx; delete spec.heightPx; }
  if ((spec.widthCm == null) !== (spec.heightCm == null)) { delete spec.widthCm; delete spec.heightCm; }
  return spec;
}

/**
 * Grow a JPEG to `targetBytes` with COM (0xFFFE) segments after SOI. Decoders skip comments,
 * so the picture is unchanged; portals check only the file size.
 */
export function padJpeg(bytes: Buffer, targetBytes: number): Buffer {
  if (bytes.length < 2 || bytes[0] !== 0xff || bytes[1] !== 0xd8) return bytes;
  let need = targetBytes - bytes.length;
  if (need <= 0) return bytes;
  const parts: Buffer[] = [bytes.subarray(0, 2)];
  while (need > 0) {
    const payload = Math.max(1, Math.min(65533, need - 4));
    const seg = Buffer.alloc(4 + payload, 0x20);
    seg[0] = 0xff; seg[1] = 0xfe;
    seg.writeUInt16BE(payload + 2, 2);
    parts.push(seg);
    need -= seg.length;
  }
  parts.push(bytes.subarray(2));
  return Buffer.concat(parts);
}

/** Reported size, rounded for display only. */
const kbOf = (b: Buffer) => Math.round((b.length / 1024) * 10) / 10;

/** The extension refuses downloads over 4 MiB (UPLOAD_MAX_BYTES in cc-wss). A fitted file stays
 * under it; CAP_KB leaves a little room for the PDF wrapper. */
export const FIT_MAX_BYTES = 4 * 1024 * 1024;

/** Scale both sides by one factor so the picture keeps its shape. The shorter side stays at
 * least 120 px (never enlarged), so a tall, narrow scan is not stretched or later cropped. */
export function scaleDims(w: number, h: number, scale: number): { w: number; h: number } {
  const short = Math.max(1, Math.min(w, h));
  const s = Math.min(1, Math.max(scale, 120 / short));
  return { w: Math.max(1, Math.round(w * s)), h: Math.max(1, Math.round(h * s)) };
}
/** Limits are checked on exact bytes: a portal counting 51,210 bytes rejects a 50 KB box. */
const overMax = (b: Buffer, spec: FitSpec) => !!spec.maxKb && b.length > spec.maxKb * 1024;
const underMin = (b: Buffer, spec: FitSpec) => !!spec.minKb && b.length < spec.minKb * 1024;

function targetSize(spec: FitSpec): { w: number; h: number } | null {
  if (spec.widthPx && spec.heightPx) return { w: Math.round(spec.widthPx), h: Math.round(spec.heightPx) };
  if (spec.widthCm && spec.heightCm) return { w: Math.round(spec.widthCm * PX_PER_CM), h: Math.round(spec.heightCm * PX_PER_CM) };
  return null;
}

type OutKind = 'jpg' | 'png' | 'webp' | 'gif' | 'pdf';

/** Decide the output: jpg when allowed, else the first allowed of png, webp, gif, pdf. 'none' when
 * the box allows only formats we do not produce (TIFF, BMP). */
function outputKind(spec: FitSpec): OutKind | 'none' {
  const f = spec.formats || [];
  if (!f.length || f.includes('jpg') || f.includes('image')) return 'jpg';
  if (f.includes('png')) return 'png';
  if (f.includes('webp')) return 'webp';
  if (f.includes('gif')) return 'gif';
  if (f.includes('pdf')) return 'pdf';
  return 'none';
}

async function encodeJpeg(base: sharp.Sharp, quality: number): Promise<Buffer> {
  return base.clone().jpeg({ quality, mozjpeg: true, chromaSubsampling: '4:2:0' }).toBuffer();
}

async function encodeWebp(base: sharp.Sharp, quality: number): Promise<Buffer> {
  return base.clone().webp({ quality }).toBuffer();
}

/** GIF has no quality setting; the search sees the same size for every step. */
async function encodeGif(base: sharp.Sharp): Promise<Buffer> {
  return base.clone().gif().toBuffer();
}

/** PNG is lossless here (palette + max compression); only the picture size changes its bytes. */
async function encodePng(base: sharp.Sharp): Promise<Buffer> {
  return base.clone().png({ compressionLevel: 9, palette: true }).toBuffer();
}

/** Largest quality (30..95) whose encoding stays under maxKb, by binary search. */
async function underLimit(base: sharp.Sharp, maxKb: number | undefined, encode: (b: sharp.Sharp, q: number) => Promise<Buffer>): Promise<{ buf: Buffer; q: number }> {
  // PNG and GIF encoders take no quality: one encode is the answer.
  if (!maxKb || encode.length < 2) return { buf: await encode(base, 90), q: 90 };
  let lo = 30, hi = 95, best: Buffer | null = null, bestQ = 30;
  while (lo <= hi) {
    const q = Math.floor((lo + hi) / 2);
    const buf = await encode(base, q);
    if (buf.length / 1024 <= maxKb) { best = buf; bestQ = q; lo = q + 1; } else { hi = q - 1; }
  }
  if (best) return { buf: best, q: bestQ };
  return { buf: await encode(base, 30), q: 30 };
}


/** PDF page size in points. A cm rule keeps the requested physical size; otherwise the picture
 * is shown at 96 px per inch (72 pt per inch in PDF). */
function pageSizePt(spec: FitSpec, w: number, h: number): { pw: number; ph: number } {
  if (spec.widthCm && spec.heightCm && !(spec.widthPx && spec.heightPx)) {
    return { pw: (spec.widthCm / 2.54) * 72, ph: (spec.heightCm / 2.54) * 72 };
  }
  return { pw: (w * 72) / 96, ph: (h * 72) / 96 };
}

async function wrapPdf(jpeg: Buffer, pw: number, ph: number): Promise<Buffer> {
  const doc = await PDFDocument.create();
  const img = await doc.embedJpg(jpeg);
  const page = doc.addPage([pw, ph]);
  page.drawImage(img, { x: 0, y: 0, width: pw, height: ph });
  return Buffer.from(await doc.save({ useObjectStreams: true }));
}

/** `maxBytes` is the download cap (default FIT_MAX_BYTES); tests pass a small one. */
export async function fitFile(input: Buffer, mime: string, spec: FitSpec, opts: { maxBytes?: number } = {}): Promise<FitResult> {
  const capBytes = opts.maxBytes && opts.maxBytes > 0 ? opts.maxBytes : FIT_MAX_BYTES;
  const CAP_KB = capBytes / 1024 - Math.min(8, capBytes / 1024 / 50);
  const notes: string[] = [];
  // A printed type (JPG) is narrower than the input's accept="image/*": the printed one wins.
  if (spec.formats && spec.formats.includes('image') && spec.formats.some((f) => f !== 'image')) {
    spec = { ...spec, formats: spec.formats.filter((f) => f !== 'image') };
  }
  const formats = spec.formats || [];
  const isPdf = mime === 'application/pdf';

  if (isPdf) {
    const kb = kbOf(input);
    let ok = true;
    if (formats.length && !formats.includes('pdf')) { ok = false; notes.push('pdf_not_accepted'); }
    if (overMax(input, spec)) { ok = false; notes.push('pdf_over_max'); }
    if (underMin(input, spec)) { ok = false; notes.push('pdf_under_min'); }
    return { buffer: input, mime, ext: 'pdf', info: { changed: false, ok, kb, format: 'pdf', notes } };
  }

  if (!IMAGE_MIME.test(mime)) {
    return { buffer: input, mime, ext: '', info: { changed: false, ok: false, kb: kbOf(input), format: mime, notes: ['not_an_image_or_pdf'] } };
  }

  const kind = outputKind(spec);
  const meta = await sharp(input).metadata();
  // EXIF orientation 5-8 is a quarter turn: the shown picture swaps width and height.
  const turned = (meta.orientation || 1) >= 5;
  const srcW = (turned ? meta.height : meta.width) || 0;
  const srcH = (turned ? meta.width : meta.height) || 0;
  const size = targetSize(spec);
  const srcExt = mime === 'image/jpeg' ? 'jpg' : mime.slice(6);
  const srcFormatOk = !formats.length || formats.includes('image') || formats.includes(srcExt);
  const srcKb = kbOf(input);
  const sizeOk = !size || (srcW === size.w && srcH === size.h);
  const kbOk = !overMax(input, spec) && !underMin(input, spec) && input.length <= capBytes;
  // Already meets the rule (any accepted image type, GIF and WebP included): place it as stored.
  if (srcFormatOk && sizeOk && kbOk) {
    return { buffer: input, mime, ext: srcExt, info: { changed: false, ok: true, kb: srcKb, width: srcW, height: srcH, format: srcExt, notes } };
  }
  if (kind === 'none') {
    // Keep the constraint visible instead of quietly sending a JPEG the portal will refuse.
    return { buffer: input, mime, ext: srcExt, info: { changed: false, ok: false, kb: srcKb, width: srcW, height: srcH, format: srcExt, notes: ['format_not_supported'] } };
  }

  let w = srcW, h = srcH;
  let base = sharp(input).rotate().flatten({ background: '#ffffff' });
  if (size) {
    const srcRatio = srcW / Math.max(1, srcH);
    const dstRatio = size.w / size.h;
    // Close aspect: fill the box (a sliver is cropped). Otherwise pad with white so nothing
    // on the document is cut off.
    const fit = Math.abs(srcRatio - dstRatio) / dstRatio <= 0.03 ? 'cover' : 'contain';
    base = base.resize(size.w, size.h, { fit, background: '#ffffff', position: 'centre' });
    w = size.w; h = size.h;
    notes.push(fit === 'cover' ? 'resized' : 'resized_padded');
  }

  if (kind === 'webp' || kind === 'gif' || kind === 'png') notes.push('converted_' + kind);
  const encode = kind === 'webp' ? encodeWebp : kind === 'gif' ? encodeGif : kind === 'png' ? encodePng : encodeJpeg;

  // JPEG, WebP or GIF (JPEG also inside a wrapped PDF). PDF overhead is about 1 KB. Shrinking
  // also keeps the result under the extension's download cap when the box sets no maximum.
  const budget = kind === 'pdf' && spec.maxKb ? Math.max(1, spec.maxKb - 2) : spec.maxKb;
  const limit = Math.min(budget || CAP_KB, CAP_KB);
  if (!size) {
    // A phone photo can be 10x over the limit: scale it down first from one quick probe,
    // so the quality search runs on a picture near the right size.
    const probe = await base.clone().jpeg({ quality: 60 }).toBuffer();
    if (probe.length / 1024 > limit * 1.5) {
      ({ w, h } = scaleDims(w, h, Math.max(0.1, Math.sqrt((limit * 1024) / probe.length))));
      base = sharp(input).rotate().flatten({ background: '#ffffff' }).resize(w, h);
      notes.push('downscaled');
    }
  }
  let { buf } = await underLimit(base, budget, encode);
  // Fixed size (no shrink loop): if the box's own budget still leaves it over the extension cap,
  // search quality against the cap instead. PNG and GIF have no quality and stay as they are.
  if (size && buf.length / 1024 > limit && encode.length >= 2) {
    ({ buf } = await underLimit(base, limit, encode));
  }
  // No fixed size: shrink the picture until it fits under the limit. JPEG size grows with
  // pixel count, so jump to the estimated scale instead of creeping down.
  for (let i = 0; !size && buf.length / 1024 > limit && i < 4 && w > 120 && h > 120; i++) {
    ({ w, h } = scaleDims(w, h, Math.max(0.2, Math.min(0.9, Math.sqrt((limit * 1024) / buf.length) * 0.92))));
    base = sharp(input).rotate().flatten({ background: '#ffffff' }).resize(w, h);
    ({ buf } = await underLimit(base, limit, encode));
    if (!notes.includes('downscaled')) notes.push('downscaled');
  }

  if (kind === 'pdf') {
    const { pw, ph } = pageSizePt(spec, w, h);
    const pdf = await wrapPdf(buf, pw, ph);
    const kb = kbOf(pdf);
    notes.push('wrapped_pdf');
    const ok = !overMax(pdf, spec) && !underMin(pdf, spec) && pdf.length <= capBytes;
    if (!ok) notes.push(pdf.length > capBytes ? 'over_extension_limit' : overMax(pdf, spec) ? 'over_max' : 'under_min');
    return { buffer: pdf, mime: 'application/pdf', ext: 'pdf', info: { changed: true, ok, kb, width: w, height: h, format: 'pdf', notes } };
  }

  if (kind === 'jpg' && spec.minKb && buf.length / 1024 < spec.minKb) {
    const target = Math.ceil(spec.minKb * 1024) + 256;
    buf = padJpeg(buf, spec.maxKb ? Math.min(target, Math.floor(spec.maxKb * 1024)) : target);
    notes.push('padded');
  }
  const kb = kbOf(buf);
  const ok = !overMax(buf, spec) && !underMin(buf, spec) && buf.length <= capBytes;
  if (!ok) notes.push(buf.length > capBytes ? 'over_extension_limit' : overMax(buf, spec) ? 'over_max' : 'under_min');
  const outMime = kind === 'jpg' ? 'image/jpeg' : 'image/' + kind;
  return { buffer: buf, mime: outMime, ext: kind, info: { changed: true, ok, kb, width: w, height: h, format: kind, notes } };
}
