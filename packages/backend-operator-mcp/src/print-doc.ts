/**
 * Print Doc on the server, for the Hub tool hub_make_print_doc: put document images on paper as
 * one PDF, as the Hub's Print Doc screen does without hand edits. Whiteout, text, drawing and
 * hand cropping stay in the Hub screen (packages/media-tools), which this does not replace.
 *
 *   layout "fit":   each image on its own page, fitted inside a 10 mm margin (A4 portrait or
 *                   4x6 inch landscape).
 *   layout "cards": ID cards at their real size (85.6 x 54 mm, ISO ID-1) on A4, up to 4 per page,
 *                   centred with 12 mm between them: the front and back of an Aadhaar or PAN on
 *                   one sheet.
 *   clean:          greyscale with stretched contrast, like a scan (paper turns white, text dark).
 */
import { PDFDocument } from 'pdf-lib';
import sharp from 'sharp';

export type Paper = 'a4' | '4x6';
export type Layout = 'fit' | 'cards';
export interface PrintOptions { paper: Paper; layout: Layout; clean: boolean }

const MM = 72 / 25.4;
/** Page size in PDF points. 4x6 is landscape, as the Hub's 4x6 paper. */
export const PAPERS: Record<Paper, { w: number; h: number }> = {
  a4: { w: 210 * MM, h: 297 * MM },
  '4x6': { w: 6 * 72, h: 4 * 72 },
};
export const CARD = { w: 85.6 * MM, h: 54 * MM };
const MARGIN = 10 * MM;
const CARD_GAP = 12 * MM;
export const CARDS_PER_PAGE = 4;
/** Longest side of an image placed on the page: about 200 dpi on A4. */
export const MAX_PX = 2400;
/** Input formats accepted (customer photos and scans; PDF pages arrive rendered as JPEG). */
const FORMATS = new Set(['jpeg', 'png', 'webp', 'heif', 'tiff', 'gif']);
/** A decoded input may have at most this many pixels (a 40 MP phone photo fits; a decompression bomb does not). */
export const MAX_INPUT_PIXELS = 50_000_000;

/** One page image ready for the PDF: JPEG bytes and pixel size. EXIF rotation applied. */
export async function preparePage(bytes: Buffer, clean: boolean): Promise<{ jpg: Buffer; w: number; h: number }> {
  const meta = await sharp(bytes, { limitInputPixels: MAX_INPUT_PIXELS }).metadata();
  if (!meta.format || !FORMATS.has(meta.format)) throw new Error('unsupported_format');
  // Transparent areas become white first; greyscale after, so the output stays one grey channel.
  let img = sharp(bytes, { failOn: 'none', limitInputPixels: MAX_INPUT_PIXELS, pages: 1 }).rotate().resize({ width: MAX_PX, height: MAX_PX, fit: 'inside', withoutEnlargement: true })
    .flatten({ background: '#ffffff' });
  if (clean) img = img.normalise().linear(1.1, -12).toColourspace('b-w');
  const { data, info } = await img.jpeg({ quality: 85, mozjpeg: true }).toBuffer({ resolveWithObject: true });
  return { jpg: data, w: info.width, h: info.height };
}

/** The largest box of the image's shape inside (w, h), centred at (x, y) .. (x+w, y+h). */
function fitBox(imgW: number, imgH: number, x: number, y: number, w: number, h: number) {
  const s = Math.min(w / imgW, h / imgH);
  const dw = imgW * s;
  const dh = imgH * s;
  return { x: x + (w - dw) / 2, y: y + (h - dh) / 2, width: dw, height: dh };
}

/**
 * Compose page images (already rendered: PDF pages as images) into one PDF. Cards always go on
 * A4. Returns the PDF bytes and its page count.
 */
export async function composePrintPdf(images: Buffer[], opts: PrintOptions): Promise<{ pdf: Buffer; pages: number }> {
  if (!images.length) throw new Error('no_pages');
  const doc = await PDFDocument.create();
  doc.setProducer('CyberControl Print Doc');
  doc.setCreator('CyberControl');
  const prepared = [];
  for (const b of images) prepared.push(await preparePage(b, opts.clean));
  if (opts.layout === 'cards') {
    const paper = PAPERS.a4;
    for (let i = 0; i < prepared.length; i += CARDS_PER_PAGE) {
      const page = doc.addPage([paper.w, paper.h]);
      const group = prepared.slice(i, i + CARDS_PER_PAGE);
      // The block of cards starts at the top margin; PDF y runs upwards from the bottom.
      const top = paper.h - 2 * MARGIN; // 20 mm from the top; 4 cards take 252 of A4's 297 mm
      for (let k = 0; k < group.length; k++) {
        const g = group[k];
        const img = await doc.embedJpg(g.jpg);
        const x = (paper.w - CARD.w) / 2;
        const y = top - (k + 1) * CARD.h - k * CARD_GAP;
        page.drawImage(img, fitBox(g.w, g.h, x, y, CARD.w, CARD.h));
      }
    }
  } else {
    const paper = PAPERS[opts.paper];
    for (const g of prepared) {
      const page = doc.addPage([paper.w, paper.h]);
      const img = await doc.embedJpg(g.jpg);
      page.drawImage(img, fitBox(g.w, g.h, MARGIN, MARGIN, paper.w - 2 * MARGIN, paper.h - 2 * MARGIN));
    }
  }
  const pdf = Buffer.from(await doc.save());
  return { pdf, pages: doc.getPageCount() };
}
