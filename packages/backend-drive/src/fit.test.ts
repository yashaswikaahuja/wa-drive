import test from 'node:test';
import assert from 'node:assert/strict';
import sharp from 'sharp';
import { PDFDocument } from 'pdf-lib';
import { fitFile, parseFitQuery, padJpeg, scaleDims, FIT_MAX_BYTES } from './fit.js';

/** A noisy photo-like image so JPEG sizes behave like real camera photos. */
async function photo(w: number, h: number): Promise<Buffer> {
  const raw = Buffer.alloc(w * h * 3);
  for (let i = 0; i < raw.length; i++) raw[i] = (i * 2654435761) >>> 24;
  return sharp(raw, { raw: { width: w, height: h, channels: 3 } }).jpeg({ quality: 95 }).toBuffer();
}

test('parseFitQuery reads the rule and ignores bad values', () => {
  assert.equal(parseFitQuery({}), null);
  assert.deepEqual(parseFitQuery({ fit: '1', minKb: '20', maxKb: '50', w: '200', h: '230', formats: 'jpg,PDF,exe' }),
    { minKb: 20, maxKb: 50, widthPx: 200, heightPx: 230, widthCm: undefined, heightCm: undefined, formats: ['jpg', 'pdf'] });
  const lopsided = parseFitQuery({ fit: '1', minKb: '60', maxKb: '50', w: '200' })!;
  assert.equal(lopsided.minKb, undefined, 'min above max is dropped');
  assert.equal(lopsided.widthPx, undefined, 'width without height is dropped');
});

test('a large photo is resized and compressed into the IBPS rule', async () => {
  const src = await photo(1200, 1600);
  const r = await fitFile(src, 'image/jpeg', { minKb: 20, maxKb: 50, widthPx: 200, heightPx: 230, formats: ['jpg'] });
  const meta = await sharp(r.buffer).metadata();
  assert.equal(r.mime, 'image/jpeg');
  assert.equal(meta.width, 200);
  assert.equal(meta.height, 230);
  assert.ok(r.info.kb >= 20 && r.info.kb <= 50, `kb ${r.info.kb}`);
  assert.equal(r.info.ok, true);
  assert.equal(r.info.changed, true);
});

test('a tiny signature is padded up to the minimum and still decodes', async () => {
  const src = await sharp({ create: { width: 140, height: 60, channels: 3, background: '#ffffff' } }).png().toBuffer();
  const r = await fitFile(src, 'image/png', { minKb: 10, maxKb: 20, widthPx: 140, heightPx: 60, formats: ['jpg'] });
  assert.ok(r.info.kb >= 10 && r.info.kb <= 20, `kb ${r.info.kb}`);
  assert.ok(r.info.notes.includes('padded'));
  const meta = await sharp(r.buffer).metadata();
  assert.equal(meta.format, 'jpeg');
  assert.equal(meta.width, 140);
});

test('max only, no size: the picture shrinks until it fits', async () => {
  const src = await photo(2400, 1800);
  const r = await fitFile(src, 'image/jpeg', { maxKb: 100 });
  assert.ok(r.info.kb <= 100, `kb ${r.info.kb}`);
  assert.equal(r.info.ok, true);
});

test('a file that already meets the rule is returned unchanged', async () => {
  const src = await sharp({ create: { width: 200, height: 230, channels: 3, background: '#dddddd' } }).jpeg({ quality: 80 }).toBuffer();
  const r = await fitFile(src, 'image/jpeg', { maxKb: 50, widthPx: 200, heightPx: 230, formats: ['jpg'] });
  assert.equal(r.info.changed, false);
  assert.equal(r.buffer, src);
});

test('a different aspect is padded with white, not cropped', async () => {
  const src = await sharp({ create: { width: 1000, height: 300, channels: 3, background: '#000000' } }).jpeg().toBuffer();
  const r = await fitFile(src, 'image/jpeg', { widthPx: 300, heightPx: 300, maxKb: 100 });
  assert.ok(r.info.notes.includes('resized_padded'));
  const { data } = await sharp(r.buffer).raw().toBuffer({ resolveWithObject: true });
  assert.ok(data[0] > 240 && data[1] > 240 && data[2] > 240, 'top-left corner is white padding');
});

test('an image is wrapped as a PDF when the box takes only PDF', async () => {
  const src = await photo(800, 1100);
  const r = await fitFile(src, 'image/jpeg', { maxKb: 200, formats: ['pdf'] });
  assert.equal(r.mime, 'application/pdf');
  assert.ok(r.info.kb <= 200, `kb ${r.info.kb}`);
  const doc = await PDFDocument.load(r.buffer);
  assert.equal(doc.getPageCount(), 1);
});

test('a PDF-only box sized in cm gets a page of that physical size', async () => {
  const src = await photo(800, 1100);
  const r = await fitFile(src, 'image/jpeg', { maxKb: 200, widthCm: 3.5, heightCm: 4.5, formats: ['pdf'] });
  const { width, height } = (await PDFDocument.load(r.buffer)).getPage(0).getSize();
  const cm = (pt: number) => (pt / 72) * 2.54;
  assert.ok(Math.abs(cm(width) - 3.5) < 0.01, `width ${cm(width).toFixed(2)} cm`);
  assert.ok(Math.abs(cm(height) - 4.5) < 0.01, `height ${cm(height).toFixed(2)} cm`);
});

test('PDFs pass through and are only checked', async () => {
  const doc = await PDFDocument.create();
  doc.addPage([200, 200]);
  const pdf = Buffer.from(await doc.save());
  const ok = await fitFile(pdf, 'application/pdf', { maxKb: 100, formats: ['pdf'] });
  assert.equal(ok.info.ok, true);
  assert.equal(ok.buffer, pdf);
  const refused = await fitFile(pdf, 'application/pdf', { formats: ['jpg'] });
  assert.deepEqual(refused.info.notes, ['pdf_not_accepted']);
  const big = await fitFile(pdf, 'application/pdf', { maxKb: 0.1 });
  assert.ok(big.info.notes.includes('pdf_over_max'));
});

test('an already-compliant GIF or WebP is placed as stored', async () => {
  const webp = await sharp({ create: { width: 120, height: 120, channels: 3, background: '#cccccc' } }).webp().toBuffer();
  const w = await fitFile(webp, 'image/webp', { maxKb: 50, formats: ['webp'] });
  assert.equal(w.info.ok, true);
  assert.equal(w.info.changed, false);
  const gif = await sharp({ create: { width: 120, height: 120, channels: 3, background: '#cccccc' } }).gif().toBuffer();
  const g = await fitFile(gif, 'image/gif', { maxKb: 50, formats: ['gif'] });
  assert.equal(g.info.ok, true);
  assert.equal(g.buffer, gif);
});

test('a JPEG is converted for a WebP-only box', async () => {
  const src = await photo(600, 800);
  const r = await fitFile(src, 'image/jpeg', { maxKb: 40, formats: ['webp'] });
  assert.equal(r.mime, 'image/webp');
  assert.equal((await sharp(r.buffer).metadata()).format, 'webp');
  assert.ok(r.info.kb <= 40, `kb ${r.info.kb}`);
});

test('a large image is shrunk for a PNG-only box with just a size limit', async () => {
  const src = await photo(1600, 1200);
  const r = await fitFile(src, 'image/jpeg', { maxKb: 150, formats: ['png'] });
  assert.equal(r.mime, 'image/png');
  assert.ok(r.info.notes.includes('downscaled'));
  assert.ok(r.info.kb <= 150, `kb ${r.info.kb}`);
});

test('a box that takes only TIFF or BMP is reported, not answered with a JPEG', async () => {
  const src = await photo(400, 400);
  const r = await fitFile(src, 'image/jpeg', { maxKb: 50, formats: ['tiff'] });
  assert.equal(r.info.ok, false);
  assert.deepEqual(r.info.notes, ['format_not_supported']);
  assert.equal(r.buffer, src);
  assert.deepEqual(parseFitQuery({ fit: '1', formats: 'TIF,bmp,jpeg' })!.formats, ['tiff', 'bmp', 'jpg']);
});

test('limits are checked on exact bytes, not the rounded KB', async () => {
  // 51,210 bytes shows as 50.0 KB but is over a 50 KB (51,200-byte) box.
  const src = await sharp({ create: { width: 200, height: 230, channels: 3, background: '#dddddd' } }).jpeg({ quality: 80 }).toBuffer();
  const padded = padJpeg(src, 51210);
  assert.equal(padded.length, 51210);
  const r = await fitFile(padded, 'image/jpeg', { maxKb: 50, widthPx: 200, heightPx: 230, formats: ['jpg'] });
  assert.equal(r.info.changed, true, 'not passed through as compliant');
  assert.ok(r.buffer.length <= 50 * 1024);
  assert.equal(r.info.ok, true);
});

test('padJpeg leaves non-JPEG input alone', () => {
  const png = Buffer.from([0x89, 0x50, 0x4e, 0x47]);
  assert.equal(padJpeg(png, 5000), png);
});

test('scaleDims keeps the shape of a narrow image at the 120 px floor', () => {
  assert.deepEqual(scaleDims(200, 2000, 0.1), { w: 120, h: 1200 });
  assert.deepEqual(scaleDims(1000, 500, 0.5), { w: 500, h: 250 });
  assert.deepEqual(scaleDims(80, 900, 0.5), { w: 80, h: 900 }, 'never enlarged');
});

test('a tall, narrow scan shrunk to a size limit keeps its aspect ratio', async () => {
  const raw = Buffer.alloc(300 * 3000 * 3);
  for (let i = 0; i < raw.length; i++) raw[i] = (i * 7919) % 251;
  const src = await sharp(raw, { raw: { width: 300, height: 3000, channels: 3 } }).jpeg({ quality: 95 }).toBuffer();
  const r = await fitFile(src, 'image/jpeg', { maxKb: 60, formats: ['jpg'] });
  const meta = await sharp(r.buffer).metadata();
  assert.ok(Math.abs(meta.height! / meta.width! - 10) < 0.2, `aspect kept, got ${meta.width}x${meta.height}`);
  assert.equal(r.info.width, meta.width);
  assert.equal(r.info.height, meta.height);
});

// The download cap is FIT_MAX_BYTES (4 MiB); these use a 150 KB cap so the images stay small.
const CAP = 150 * 1024;
async function noise(W: number, H: number) {
  // xorshift: real noise, so neither PNG nor JPEG can compress it much.
  const raw = Buffer.alloc(W * H * 3);
  let s = 2463534242;
  for (let i = 0; i < raw.length; i++) { s ^= s << 13; s ^= s >>> 17; s ^= s << 5; raw[i] = s & 255; }
  return sharp(raw, { raw: { width: W, height: H, channels: 3 } }).png().toBuffer();
}

test('a PNG-only box with no maximum still gets a file under the download cap', async () => {
  const src = await noise(500, 500);
  const plain = await sharp(src).png({ compressionLevel: 9, palette: true }).toBuffer();
  assert.ok(plain.length > CAP, 'without the cap the PNG would be too big');
  const r = await fitFile(src, 'image/png', { formats: ['png'] }, { maxBytes: CAP });
  assert.equal(r.mime, 'image/png');
  assert.ok(r.buffer.length <= CAP, `png ${r.buffer.length} bytes`);
  assert.equal(r.info.ok, true);
});

test('a fixed size with no maximum still gets a JPEG under the download cap', async () => {
  const src = await noise(700, 700);
  const plain = await sharp(src).resize(600, 600).jpeg({ quality: 90, mozjpeg: true, chromaSubsampling: '4:2:0' }).toBuffer();
  assert.ok(plain.length > CAP, 'without the cap the JPEG would be too big');
  const r = await fitFile(src, 'image/png', { widthPx: 600, heightPx: 600, formats: ['jpg'] }, { maxBytes: CAP });
  assert.ok(r.buffer.length <= CAP, `jpeg ${r.buffer.length} bytes`);
  assert.equal(r.info.width, 600);
  assert.equal(r.info.ok, true);
});

test('a fixed-size PNG over the download cap is reported, not sent', async () => {
  const src = await noise(500, 500);
  const r = await fitFile(src, 'image/png', { widthPx: 500, heightPx: 500, formats: ['png'] }, { maxBytes: CAP });
  assert.equal(r.info.ok, false);
  assert.ok(r.info.notes.includes('over_extension_limit'));
  assert.equal(FIT_MAX_BYTES, 4 * 1024 * 1024);
});

test('a printed JPG wins over accept="image/*": a compliant PNG is converted, not passed through', async () => {
  const src = await sharp({ create: { width: 200, height: 230, channels: 3, background: '#dddddd' } }).png().toBuffer();
  const r = await fitFile(src, 'image/png', { widthPx: 200, heightPx: 230, formats: ['jpg', 'image'] });
  assert.equal(r.info.changed, true);
  assert.equal(r.mime, 'image/jpeg');
  assert.equal(r.info.ok, true);
  // image/* alone still accepts the PNG as stored.
  const any = await fitFile(src, 'image/png', { widthPx: 200, heightPx: 230, formats: ['image'] });
  assert.equal(any.info.changed, false);
  assert.equal(any.buffer, src);
});
