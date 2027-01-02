/**
 * Page operations for Print Doc's Pages panel: move, duplicate and delete a page of the document.
 * Pure data, no DOM, so they are unit-tested in node (pageOps.test.ts).
 *
 * Pages hold the photos (cells); text, drawings and highlights ("marks") are kept apart, as the
 * PDF viewer gives them, each with a 0-based pageIndex. Every operation returns the new pages, the
 * marks renumbered to follow their page, and the page to select after it.
 */

/** A page: its id and its photos (each photo has an id). */
export type StripPage<C extends { id: string } = { id: string }> = { id: string; cells: C[] };
/** A text, drawing or highlight from the viewer: anything with a pageIndex. */
export type StripMark = { pageIndex?: number } & Record<string, unknown>;

export type StripResult<P> = {
  pages: P[];
  marks: StripMark[];
  /** 0-based page to select afterwards. */
  select: number;
  /** For duplicate: new photo id for each copied one (saved photos follow the copy). */
  copiedCells?: Array<[from: string, to: string]>;
};

const pageOf = (m: StripMark) => Math.max(0, Math.floor(Number(m.pageIndex) || 0));
const inRange = (n: number, i: number) => Number.isInteger(i) && i >= 0 && i < n;

/** Move page `from` to position `to` (0-based). Marks move with their page. */
export function movePage<P extends StripPage>(pages: P[], marks: StripMark[], from: number, to: number): StripResult<P> {
  const n = pages.length;
  if (!inRange(n, from) || !inRange(n, to) || from === to) return { pages, marks, select: inRange(n, from) ? from : 0 };
  const order = pages.map((_, i) => i);
  order.splice(to, 0, order.splice(from, 1)[0]!);
  // order[newIndex] = oldIndex; marks need oldIndex -> newIndex.
  const newIndexOf = new Map(order.map((old, idx) => [old, idx]));
  return {
    pages: order.map((old) => pages[old]!),
    marks: marks.map((m) => ({ ...m, pageIndex: newIndexOf.get(pageOf(m)) ?? pageOf(m) })),
    select: to,
  };
}

/** Delete page `at`. The last page cannot be deleted. Its marks go; later marks move up. */
export function deletePage<P extends StripPage>(pages: P[], marks: StripMark[], at: number): StripResult<P> {
  if (!inRange(pages.length, at) || pages.length < 2) return { pages, marks, select: Math.max(0, Math.min(at, pages.length - 1)) };
  return {
    pages: pages.filter((_, i) => i !== at),
    marks: marks.filter((m) => pageOf(m) !== at).map((m) => (pageOf(m) > at ? { ...m, pageIndex: pageOf(m) - 1 } : m)),
    select: Math.min(at, pages.length - 2),
  };
}

/**
 * Put a copy of page `at` right after it: its photos (with new ids, from newId) and its marks.
 * `copyCell` makes the copy of one photo (the caller copies bitmaps).
 */
export function duplicatePage<C extends { id: string }, P extends StripPage<C>>(
  pages: P[], marks: StripMark[], at: number,
  opts: { newId: (prefix: string) => string; copyCell?: (cell: C) => C },
): StripResult<P> {
  if (!inRange(pages.length, at)) return { pages, marks, select: 0 };
  const src = pages[at]!;
  const copiedCells: Array<[string, string]> = [];
  const copy = {
    ...src,
    id: opts.newId('p'),
    cells: src.cells.map((c) => {
      const id = opts.newId('c');
      copiedCells.push([c.id, id]);
      return { ...(opts.copyCell ? opts.copyCell(c) : c), id };
    }),
  } as P;
  const shifted = marks.map((m) => (pageOf(m) > at ? { ...m, pageIndex: pageOf(m) + 1 } : m));
  const copiedMarks = marks.filter((m) => pageOf(m) === at).map((m) => ({ ...m, pageIndex: at + 1 }));
  return {
    pages: [...pages.slice(0, at + 1), copy, ...pages.slice(at + 1)],
    marks: [...shifted, ...copiedMarks],
    select: at + 1,
    copiedCells,
  };
}
