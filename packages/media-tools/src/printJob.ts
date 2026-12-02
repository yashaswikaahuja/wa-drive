/**
 * What one Print sends to the printer. composePrintPdf builds the print PDF
 * with these same rules, so the toolbar summary and the printout agree:
 *  - copies repeat the whole document (collated), 1 to 99;
 *  - N-up packs that many document pages on one sheet, per copy;
 *  - when copies or N-up re-emit the job, only the first COMPOSE_MAX_PAGES
 *    document pages are drawn.
 */

/** Most document pages composePrintPdf draws when copies or N-up re-emit the job. */
export const COMPOSE_MAX_PAGES = 60;

export function clampCopies(n: number): number {
  return Math.max(1, Math.min(99, Math.floor(n) || 1));
}

export type PrintJob = {
  /** Pages in the document that prints, at one page per sheet. */
  pages: number;
  copies: number;
  /** Document pages on one sheet. */
  perSheet: 1 | 2 | 4;
  /** Sheets that come out of the printer: the page count of the print PDF. */
  sheets: number;
  /** Document pages left out because a re-emitted job stops at COMPOSE_MAX_PAGES. */
  dropped: number;
};

export function printJob(pageCount: number, copies: number, perSheet: 1 | 2 | 4): PrintJob {
  const pages = Math.max(0, Math.floor(pageCount) || 0);
  const c = clampCopies(copies);
  // One copy, one per sheet: the viewer's PDF prints as it is.
  if (c === 1 && perSheet === 1) return { pages, copies: c, perSheet, sheets: pages, dropped: 0 };
  const drawn = Math.min(pages, COMPOSE_MAX_PAGES);
  return { pages, copies: c, perSheet, sheets: c * Math.ceil(drawn / perSheet), dropped: pages - drawn };
}
