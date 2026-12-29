import test from 'node:test';
import assert from 'node:assert/strict';
import sharp from 'sharp';
import { editImage } from './edit-image.js';

// editImage on real (generated) images: crop box, EXIF orientation, rotate, fits, size limit,
// transparency and refusals.
const solid = (w: number, h: number, color = '#3366cc') =>
  sharp({ create: { width: w, height: h, channels: 3, background: color } }).jpeg().toBuffer();
const size = async (b: Buffer) => { const m = await sharp(b).metadata(); return [m.width, m.height, m.format]; };
function noise(w: number, h: number) {
  const raw = Buffer.alloc(w * h * 3);
  for (let i = 0; i < raw.length; i++) raw[i] = (i * 2654435761) >>> 24;
  return sharp(raw, { raw: { width: w, height: h, channels: 3 } }).jpeg({ quality: 95 }).toBuffer();
}

test('crop is a box in fractions of the image', async () => {
  const out = await editImage(await solid(400, 200), { crop: { left: 0.5, top: 0, width: 0.5, height: 1 } });
  assert.deepEqual(await size(out.data), [200, 200, 'jpeg']);
  assert.deepEqual([out.width, out.height, out.format], [200, 200, 'jpeg']);
});

test('EXIF orientation comes first, so the crop is of the upright image', async () => {
  // Stored 400x200 with "rotate 90" in EXIF: shown (and by hub_view_file) as 200x400.
  const tagged = await sharp(await solid(400, 200)).withMetadata({ orientation: 6 }).jpeg().toBuffer();
  const out = await editImage(tagged, { crop: { left: 0, top: 0, width: 1, height: 0.5 } });
  assert.deepEqual(await size(out.data), [200, 200, 'jpeg']);
});

test('rotate turns the image after the crop', async () => {
  const out = await editImage(await solid(400, 200), { rotate: 90 });
  assert.deepEqual(await size(out.data), [200, 400, 'jpeg']);
});

test('fit cover gives the exact size; inside never enlarges; fill stretches', async () => {
  const src = await solid(600, 400);
  assert.deepEqual(await size((await editImage(src, { width: 213, height: 213, fit: 'cover' })).data), [213, 213, 'jpeg']);
  assert.deepEqual(await size((await editImage(src, { width: 300, height: 300 })).data), [300, 200, 'jpeg']);
  assert.deepEqual(await size((await editImage(await solid(100, 100), { width: 500 })).data), [100, 100, 'jpeg']);
  assert.deepEqual(await size((await editImage(src, { width: 213, height: 107, fit: 'fill' })).data), [213, 107, 'jpeg']);
});

test('maxKB lowers the JPEG quality until the file fits, or says it cannot', async () => {
  const src = await noise(900, 900);
  const out = await editImage(src, { maxKB: 150 });
  assert.ok(out.data.length <= 150 * 1024, `${out.data.length} bytes`);
  assert.ok(out.quality! < 90, 'a lower quality was needed');
  await assert.rejects(editImage(src, { maxKB: 5 }), /cannot_meet_size/);
});

test('PNG output, and transparent areas become white', async () => {
  const clear = await sharp({ create: { width: 40, height: 40, channels: 4, background: { r: 0, g: 0, b: 0, alpha: 0 } } }).png().toBuffer();
  const out = await editImage(clear, { format: 'png' });
  assert.equal((await sharp(out.data).metadata()).format, 'png');
  const { data } = await sharp(out.data).raw().toBuffer({ resolveWithObject: true });
  assert.deepEqual([...data.subarray(0, 3)], [255, 255, 255]);
});

test('refuses a PDF, a too-small crop, and junk', async () => {
  await assert.rejects(editImage(Buffer.from('%PDF-1.7\n%test'), { rotate: 90 }), /not_an_image/);
  await assert.rejects(editImage(Buffer.from('not an image at all'), { rotate: 90 }), /not_an_image/);
  await assert.rejects(editImage(await solid(100, 100), { crop: { left: 0, top: 0, width: 0.1, height: 0.1 } }), /crop_too_small/);
});
