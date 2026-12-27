import { test } from 'node:test';
import assert from 'node:assert/strict';
import sharp from 'sharp';
import { PDFDocument } from 'pdf-lib';
import { composePrintPdf, preparePage, PAPERS } from './print-doc.js';

// Real sharp + pdf-lib on generated images: page sizes, page counts, card sheets, the clean filter.
const img = (w: number, h: number, rgb = { r: 200, g: 120, b: 40 }) =>
  sharp({ create: { width: w, height: h, channels: 3, background: rgb } }).png().toBuffer();

const pageSizes = async (pdf: Buffer) => (await PDFDocument.load(pdf)).getPages().map((p) => p.getSize());
const near = (a: number, b: number) => Math.abs(a - b) < 0.5;

test('fit on A4: one page per image, A4 portrait', async () => {
  const out = await composePrintPdf([await img(800, 500), await img(500, 800)], { paper: 'a4', layout: 'fit', clean: false });
  assert.equal(out.pages, 2);
  for (const s of await pageSizes(out.pdf)) { assert.ok(near(s.width, PAPERS.a4.w)); assert.ok(near(s.height, PAPERS.a4.h)); }
  assert.equal(out.pdf.subarray(0, 5).toString('latin1'), '%PDF-');
});

test('fit on 4x6: landscape 6 x 4 inches', async () => {
  const out = await composePrintPdf([await img(600, 400)], { paper: '4x6', layout: 'fit', clean: false });
  const [s] = await pageSizes(out.pdf);
  assert.ok(near(s.width, 432) && near(s.height, 288));
});

test('cards: up to 4 per A4 sheet, so 5 cards make 2 sheets', async () => {
  const card = await img(856, 540);
  const out = await composePrintPdf([card, card, card, card, card], { paper: 'a4', layout: 'cards', clean: false });
  assert.equal(out.pages, 2);
  for (const s of await pageSizes(out.pdf)) assert.ok(near(s.width, PAPERS.a4.w));
});

test('clean turns the page grey and keeps its shape; big images are scaled down', async () => {
  const p = await preparePage(await img(4000, 3000), true);
  const meta = await sharp(p.jpg).metadata();
  assert.equal(meta.format, 'jpeg');
  assert.equal(meta.channels, 1, 'greyscale');
  assert.deepEqual([p.w, p.h], [2400, 1800]);
  const colour = await preparePage(await img(300, 200), false);
  assert.equal((await sharp(colour.jpg).metadata()).channels, 3);
  assert.deepEqual([colour.w, colour.h], [300, 200], 'never enlarged');
});

test('no pages is an error', async () => {
  await assert.rejects(composePrintPdf([], { paper: 'a4', layout: 'fit', clean: false }), /no_pages/);
});

test('untrusted input: an SVG or text is refused, an image over the pixel limit is refused', async () => {
  const svg = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="10" height="10"><rect width="10" height="10"/></svg>');
  await assert.rejects(preparePage(svg, false), /unsupported_format/);
  await assert.rejects(preparePage(Buffer.from('not an image'), false));
  // 8000 x 8000 = 64 MP, over the 50 MP limit (a PNG header claims it; decoding is refused).
  const big = await sharp({ create: { width: 8000, height: 8000, channels: 3, background: '#ffffff' } }).png({ compressionLevel: 9 }).toBuffer();
  await assert.rejects(preparePage(big, false));
});
