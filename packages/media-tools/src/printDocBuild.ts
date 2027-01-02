/**
 * Turns files (Drive blobs, files from this computer, camera photos) into Print Doc pages.
 * Used when a document opens and when the Files panel adds more files to the open one.
 *   - A PDF brings its pages (up to 20, see pdfPaper.ts).
 *   - A photo has its edges found and straightened (#346), then fills a page.
 *   - Card IDs (Aadhaar and the like) are laid out together, small, at the top of one page,
 *     where the first card was in the list.
 */
import { api, getCachedBlob } from './hub';
import { loadImageFromFile } from './imageOps';
import {
  cardBox,
  cloneCanvas,
  fitImageOnPage,
  imageToCanvas,
  makeId,
  ptsToMm,
  readPdfMediaBoxPts,
  type DocCell,
  type DocPage,
  type DocPaperDef,
} from './documentPrintLayout';
import { pdfBytesToPages, pdfPageCount } from './pdfPaper';
import { detectDocumentQuad, warpQuad } from './docEdgeDetect';
import type { CardSide, SiblingsAnswer } from './cardSides';

export const MARGIN_MM = 10;

export async function loadDriveBlob(fileId: string): Promise<Blob> {
  return getCachedBlob(fileId, async () => {
    const res = await api.get(`/drive/download/${fileId}`, { responseType: 'blob' });
    return new Blob([res.data], {
      type: String(res.headers['content-type'] ?? 'application/octet-stream'),
    });
  });
}

export function isPdfBlob(blob: Blob, head: Uint8Array): boolean {
  const sig = String.fromCharCode(head[0] || 0, head[1] || 0, head[2] || 0, head[3] || 0, head[4] || 0);
  return blob.type.includes('pdf') || sig === '%PDF-';
}

/**
 * Which side of which card the Hub thinks a Drive file is, and the file's other side if it has one
 * (`GET /api/customers/card-siblings/:phone/:fileId`). null when the answer cannot be had, so a
 * failure here never stops a document from opening or printing.
 */
export async function fetchCardSiblings(phone: string, fileId: string): Promise<SiblingsAnswer | null> {
  try {
    const r = await api.get(
      `/customers/card-siblings/${encodeURIComponent(phone)}/${encodeURIComponent(fileId)}`,
      { skipErrorToast: true } as any,
    );
    const d = r.data || {};
    return {
      type: typeof d.type === 'string' ? d.type : null,
      side: d.side === 'front' || d.side === 'back' ? d.side : null,
      orderedFileIds: Array.isArray(d.orderedFileIds) ? d.orderedFileIds.map(String) : [],
      via: d.via === 'number' || d.via === 'name' ? d.via : null,
    };
  } catch {
    return null;
  }
}

/** Card cells in front-then-back order in the boxes a card page has, leaving other cells alone. */
export function relayCards(page: DocPage, paper: DocPaperDef): DocPage {
  const isCardCell = (c: DocCell) => !!c.fileId && !c.plain;
  const cards = page.cells.filter(isCardCell);
  const sides = cards.map((c) => c.side);
  const ordered = sides.every((s) => s === 'front' || s === 'back')
    ? cards
        .map((c, i) => ({ c, rank: c.side === 'front' ? 0 : 1, i }))
        .sort((a, b) => a.rank - b.rank || a.i - b.i)
        .map((x) => x.c)
    : cards;
  const placed = new Map(ordered.map((c, idx) => [c.id, { ...c, ...cardBox(paper, idx, MARGIN_MM) }]));
  return { ...page, cells: page.cells.map((c) => placed.get(c.id) || c) };
}

/** One file to bring in, read when its turn comes. */
export type PageSource = () => Promise<Blob>;

export type BuiltPages = {
  pages: DocPage[];
  /** Object URL of the first PDF that already fits the paper, so the viewer can show it as it is. */
  firstPdfUrl: string;
  /** Pages in that PDF (the built sheets stop at 20). */
  firstPdfPages: number;
  /** Photos whose page edges were found and straightened. */
  autoCropped: number;
  /** Files that could not be read. */
  skipped: number;
};

export async function buildDocPages(
  sources: PageSource[],
  paper: DocPaperDef,
  opts: {
    /** Lay this source's photo out as a card ID (all of them, or by position). */
    isCard: boolean | ((index: number) => boolean);
    /** Customer name, shown on the first photo page. */
    name?: string;
    /** Make `firstPdfUrl` (only when the document opens). */
    keepOriginalPdf?: boolean;
    /** The Drive id of each source (same order), kept on a card's cell so its other side can be found. */
    ids?: (string | undefined)[];
    /** The side of each card by Drive id, when known. */
    sides?: Record<string, CardSide | undefined>;
    cancelled?: () => boolean;
  },
): Promise<BuiltPages> {
  const pages: DocPage[] = [];
  let firstPdfUrl = '';
  let firstPdfPages = 0;
  let autoCropped = 0;
  let skipped = 0;
  /** Card-ID images gathered to lay out together on one top-stacked page. */
  const cardCanvases: { canvas: HTMLCanvasElement; raw?: HTMLCanvasElement; fileId?: string }[] = [];
  /** Where the card page goes: the place of the first card. */
  let cardAt = -1;
  const card = (i: number) => (typeof opts.isCard === 'function' ? opts.isCard(i) : opts.isCard);
  for (let i = 0; i < sources.length; i++) {
    if (opts.cancelled?.()) break;
    try {
      const blob = await sources[i]!();
      const head = new Uint8Array(await blob.slice(0, 5).arrayBuffer());
      if (isPdfBlob(blob, head)) {
        const data = await blob.arrayBuffer();
        const copy = data.slice(0);
        pages.push(...(await pdfBytesToPages(data, paper)));
        if (opts.keepOriginalPdf && !firstPdfUrl) {
          const box = await readPdfMediaBoxPts(new Blob([copy], { type: 'application/pdf' }));
          const fits = !!box && Math.abs(ptsToMm(box.w) - paper.wMm) <= 2 && Math.abs(ptsToMm(box.h) - paper.hMm) <= 2;
          if (fits) {
            firstPdfUrl = URL.createObjectURL(new Blob([copy], { type: 'application/pdf' }));
            firstPdfPages = await pdfPageCount(copy).catch(() => 0);
          }
        }
      } else {
        const img = await loadImageFromFile(blob);
        const photo = imageToCanvas(img);
        // #346: find the page and straighten it, so the operator does not crop by hand.
        const quad = detectDocumentQuad(photo);
        const cropped = quad ? warpQuad(photo, quad) : photo;
        if (quad) autoCropped++;
        if (card(i)) {
          if (cardAt < 0) cardAt = pages.length;
          cardCanvases.push({ canvas: cropped, raw: quad ? photo : undefined, fileId: opts.ids?.[i] });
        } else {
          const page = fitImageOnPage(cropped, paper, MARGIN_MM, i === 0 ? opts.name || undefined : undefined);
          if (quad && page.cells[0]) page.cells[0].rawCanvas = photo;
          pages.push(page);
        }
      }
    } catch {
      skipped++;
    }
  }
  // Card IDs land small at the top of one sheet, stacked, cut-out ready.
  if (cardCanvases.length) {
    const cells: DocCell[] = cardCanvases.map((cc, idx) => ({
      id: makeId('c'),
      ...cardBox(paper, idx, MARGIN_MM),
      canvas: cc.canvas,
      baseCanvas: cloneCanvas(cc.canvas),
      rawCanvas: cc.raw,
      fitMode: 'contain',
      brightness: 0,
      contrast: 0,
      label: opts.name || undefined,
      fileId: cc.fileId,
      side: cc.fileId ? opts.sides?.[cc.fileId] : undefined,
    }));
    pages.splice(Math.max(0, cardAt), 0, { id: makeId('p'), cells, marks: [] });
  }
  return { pages, firstPdfUrl, firstPdfPages, autoCropped, skipped };
}
