/**
 * Print Doc's "Bring in": turn files (Drive files or files from this computer) into pages.
 * A PDF brings its pages; a photo gets its edges found and straightened (#346) and fills a page;
 * ID cards, when the whole document is cards, go small at the top of one sheet.
 * Moved out of DocumentPrintPage.tsx (docs/decisions/one-operator-tool.md: split as it grows).
 */
import { api, getCachedBlob } from './hub';
import { loadImageFromFile } from './imageOps';
import {
  cardBox, cloneCanvas, fitImageOnPage, imageToCanvas, makeId, ptsToMm, readPdfMediaBoxPts,
  type DocCell, type DocPage, type DocPaperDef,
} from './documentPrintLayout';
import { pdfBytesToPages, pdfPageCount } from './pdfPaper';
import { detectDocumentQuad, warpQuad } from './docEdgeDetect';

export async function loadDriveBlob(fileId: string): Promise<Blob> {
  return getCachedBlob(fileId, async () => {
    const res = await api.get(`/drive/download/${fileId}`, { responseType: 'blob' });
    return new Blob([res.data], {
      type: String(res.headers['content-type'] ?? 'application/octet-stream'),
    });
  });
}

function isPdfBlob(blob: Blob, head: Uint8Array): boolean {
  const sig = String.fromCharCode(head[0] || 0, head[1] || 0, head[2] || 0, head[3] || 0, head[4] || 0);
  return blob.type.includes('pdf') || sig === '%PDF-';
}

export type BuiltDocument = {
  built: DocPage[];
  /** The first PDF that is already this paper: the viewer can show it as it is. */
  firstPdfUrl: string;
  /** Its page count (the built sheets stop at 20 pages; the original keeps every page). */
  firstPdfPages: number;
  /** How many photos had their edges found and straightened. */
  autoCropped: number;
};

/** Pages for these files, in order. A file that can't be read is skipped. */
export async function buildDocumentPages(
  sources: Array<() => Promise<Blob>>,
  p: DocPaperDef,
  opts: { isCard: boolean; name?: string; marginMm: number },
): Promise<BuiltDocument> {
  const { isCard, name, marginMm } = opts;
  const built: DocPage[] = [];
  let firstPdfUrl = '';
  let firstPdfPages = 0;
  let autoCropped = 0;
  /** Card-ID images gathered to lay out together on one top-stacked page. */
  const cardCanvases: { canvas: HTMLCanvasElement; raw?: HTMLCanvasElement }[] = [];
  for (let i = 0; i < sources.length; i++) {
    try {
      const blob = await sources[i]!();
      const head = new Uint8Array(await blob.slice(0, 5).arrayBuffer());
      if (isPdfBlob(blob, head)) {
        const data = await blob.arrayBuffer();
        const copy = data.slice(0);
        const box = await readPdfMediaBoxPts(new Blob([copy], { type: 'application/pdf' }));
        const fits =
          !!box &&
          Math.abs(ptsToMm(box.w) - p.wMm) <= 2 &&
          Math.abs(ptsToMm(box.h) - p.hMm) <= 2;
        built.push(...(await pdfBytesToPages(data, p)));
        if (!firstPdfUrl && fits) {
          firstPdfUrl = URL.createObjectURL(new Blob([copy], { type: 'application/pdf' }));
          firstPdfPages = await pdfPageCount(copy).catch(() => 0);
        }
      } else {
        const img = await loadImageFromFile(blob);
        const photo = imageToCanvas(img);
        // #346: find the page and straighten it, so the operator does not crop by hand.
        const quad = detectDocumentQuad(photo);
        const cropped = quad ? warpQuad(photo, quad) : photo;
        if (quad) autoCropped++;
        if (isCard) {
          // Card IDs: collect now, lay out together in one top-stacked card page.
          cardCanvases.push({ canvas: cropped, raw: quad ? photo : undefined });
        } else {
          const page = fitImageOnPage(cropped, p, marginMm, i === 0 ? name || undefined : undefined);
          if (quad && page.cells[0]) page.cells[0].rawCanvas = photo;
          built.push(page);
        }
      }
    } catch {
      /* skip missing */
    }
  }
  // Card IDs land small at the top of one sheet, stacked, cut-out ready.
  if (cardCanvases.length) {
    const cells: DocCell[] = cardCanvases.map((cc, idx) => ({
      id: makeId('c'),
      ...cardBox(p, idx, marginMm),
      canvas: cc.canvas,
      baseCanvas: cloneCanvas(cc.canvas),
      rawCanvas: cc.raw,
      fitMode: 'contain',
      brightness: 0,
      contrast: 0,
      label: name || undefined,
    }));
    built.unshift({ id: makeId('p'), cells, marks: [] });
  }
  return { built, firstPdfUrl, firstPdfPages, autoCropped };
}
