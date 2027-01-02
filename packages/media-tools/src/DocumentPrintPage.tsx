/**
 * Print Doc editor: one surface, the PDF itself, with the tools in side panels (PrintToolbar).
 * Photos are placed on the chosen paper, then text, drawing, highlight,
 * whiteout, and images are edited on that PDF. Print keeps the paper size.
 */
import { useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { SpinnerGap } from '@phosphor-icons/react';
import PrintToolbar from './PrintToolbar';
import { api, printBlob, toast } from './hub';
import { downloadBlob, loadImageFromFile } from './imageOps';
import { MozillaPdfEmbed, type MozillaPdfHandle, type PdfEditorMode, type StampRect } from '@cybercontrol/media-viewer';
import { loadExtras, loadMarks, loadPageFilter, saveExtras, saveMarks, savePageFilter, type SavedExtra } from './docPrintExtrasStore';
import { DrivePicker } from './hub';
import DotCropModal from './DotCropModal';
import CleanupModal from './CleanupModal';
import {
  DOC_PAPERS,
  blankPage,
  blankSheetsPdfBlob,
  cellInMargin,
  cloneCanvas,
  cardBox,
  isCardType,
  type DocCell,
  type DocMark,
  type DocPage,
  type DocPaperId,
  imageToCanvas,
  makeId,
  pagesToPdfBlob,
  ptsToMm,
  readPdfMediaBoxPts,
} from './documentPrintLayout';
import { applyDocFilter, type DocScanFilter } from './docScanFilters';
import { applyRgbAdjust, isRgbZero, type RgbAdjust } from './docRgbAdjust';
import { composePrintPdf, type NUp } from './composePrintPdf';
import { holdLocalFiles, localFiles } from './printDocLocalFiles';
import { buildDocPages, fetchCardSiblings, loadDriveBlob, relayCards, MARGIN_MM } from './printDocBuild';
import { frontFirstInSlots, planOtherSide, type CardSide, type PairPlan } from './cardSides';
import PrintDocPairDialog from './PrintDocPairDialog';
import PrintDocFilesPanel, { type BringIn } from './PrintDocFilesPanel';
import PrintDocPagesPanel from './PrintDocPagesPanel';
import PrintDocSave, { type SavedDoc } from './PrintDocSave';
import { deletePage, duplicatePage, movePage, type StripMark, type StripResult } from './pageOps';

/** The bitmap turned 90° clockwise (Pages panel Rotate). */
function rotate90(src: HTMLCanvasElement): HTMLCanvasElement {
  const out = document.createElement('canvas');
  out.width = src.height;
  out.height = src.width;
  const g = out.getContext('2d');
  if (g) {
    g.translate(out.width, 0);
    g.rotate(Math.PI / 2);
    g.drawImage(src, 0, 0);
  }
  return out;
}

function canvasFile(canvas: HTMLCanvasElement): Promise<File> {
  return new Promise((resolve, reject) => {
    canvas.toBlob((blob) => {
      if (!blob) {
        reject(new Error('Could not read the photo'));
        return;
      }
      resolve(new File([blob], 'photo.jpg', { type: 'image/jpeg' }));
    }, 'image/jpeg', 0.92);
  });
}

/** Visible photo rectangle inside the cell. Cover fills the cell; contain letterboxes. */
function photoRect(cell: DocCell): { x: number; y: number; w: number; h: number } {
  if ((cell.fitMode || 'contain') === 'cover') {
    return { x: cell.x, y: cell.y, w: cell.w, h: cell.h };
  }
  const sa = cell.canvas.width / Math.max(1, cell.canvas.height);
  const da = cell.w / Math.max(1, cell.h);
  if (sa > da) {
    const h = cell.w / sa;
    return { x: cell.x, y: cell.y + (cell.h - h) / 2, w: cell.w, h };
  }
  const w = cell.h * sa;
  return { x: cell.x + (cell.w - w) / 2, y: cell.y, w, h: cell.h };
}

/** Scan filter, then the per-channel R/G/B shift. The one place both run. */
function renderCell(base: HTMLCanvasElement, filter: DocScanFilter, rgb?: RgbAdjust | null): HTMLCanvasElement {
  const filtered = applyDocFilter(base, filter);
  return isRgbZero(rgb) ? filtered : applyRgbAdjust(filtered, rgb);
}


function whiteCanvas(): HTMLCanvasElement {
  const canvas = document.createElement('canvas');
  canvas.width = 480;
  canvas.height = 140;
  const g = canvas.getContext('2d');
  if (g) {
    g.fillStyle = '#ffffff';
    g.fillRect(0, 0, canvas.width, canvas.height);
  }
  return canvas;
}

/** Lossless, for whiteout (JPEG would leave grey edges). */
function pngFile(canvas: HTMLCanvasElement): Promise<File> {
  return new Promise((resolve, reject) => {
    canvas.toBlob((blob) => {
      if (!blob) {
        reject(new Error('Could not make whiteout'));
        return;
      }
      resolve(new File([blob], 'whiteout.png', { type: 'image/png' }));
    }, 'image/png');
  });
}

export default function DocumentPrintPage() {
  const [params] = useSearchParams();
  const navigate = useNavigate();
  const fileId = params.get('fileId') || '';
  const extraIds = (params.get('fileIds') || '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
  /** Files from this computer or the camera, held in memory (printDocLocalFiles). */
  const localToken = params.get('local') || '';
  /** Card-ID files added to a document that is not a card job (laid out as cards). */
  const cardIds = (params.get('cardIds') || '').split(',').map((s) => s.trim()).filter(Boolean);
  /** Opened with nothing to load: a blank page, with the Files panel open. */
  const openedEmpty = !fileId && !localToken;
  const phone = params.get('phone') || '';
  const name = params.get('name') || '';
  /** Identified document type (label or key); card IDs auto-place small at the top. */
  const docType = (params.get('docType') || '').toLowerCase().trim();
  const isCard = isCardType(docType);
  const fromRaw = params.get('from') || '';
  const from =
    fromRaw.startsWith('/app/') && !fromRaw.startsWith('//') && !fromRaw.includes('://')
      ? fromRaw
      : '';
  const initialPaper = (params.get('paper') as DocPaperId) || 'a4';

  const [paperId, setPaperId] = useState<DocPaperId>(
    initialPaper in DOC_PAPERS ? initialPaper : 'a4',
  );
  const paper = DOC_PAPERS[paperId];
  const [pages, setPages] = useState<DocPage[]>([]);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  /** How many printed copies of the whole job. */
  const [copies, setCopies] = useState(1);
  /** Document pages per physical sheet: 1, 2 or 4. */
  const [nUp, setNUp] = useState<NUp>(1);
  const [sheetRev, setSheetRev] = useState(0);
  const [originalPdfUrl, setOriginalPdfUrl] = useState('');
  /** Pages of that original PDF. Print sends all of them when the viewer shows it. */
  const [originalPdfPages, setOriginalPdfPages] = useState(0);
  const [layoutPdfUrl, setLayoutPdfUrl] = useState('');
  const [driveOpen, setDriveOpen] = useState(false);
  const [cropOpen, setCropOpen] = useState(false);
  const [cropSource, setCropSource] = useState<HTMLCanvasElement | null>(null);
  const [cleanup, setCleanup] = useState<{ pageIndex: number; cellId: string; source: HTMLCanvasElement } | null>(null);
  const [docFilter, setDocFilter] = useState<DocScanFilter>('auto');
  /** Whether the Filter control changes only the selected photo or every page. */
  const [filterScope, setFilterScope] = useState<'selected' | 'all'>('all');
  const [activeTool, setActiveTool] = useState<PdfEditorMode | 'whiteout'>('none');
  /** Paper of the PDF currently open in the viewer. Empty while a new sheet is building. */
  const [openSheet, setOpenSheet] = useState('');
  /** Bumps when a new sheet PDF is actually open, so a rebuild can be waited on. */
  const [sheetReady, setSheetReady] = useState(0);
  const originalUrlRef = useRef('');
  const layoutKeyRef = useRef('');
  const pdfRef = useRef<MozillaPdfHandle>(null);
  const pagesRef = useRef(pages);
  const paperRef = useRef(paper);
  const stampOnOpenRef = useRef(false);
  const placedForUrl = useRef('');
  const imageInputRef = useRef<HTMLInputElement>(null);
  const cropIntent = useRef<
    { kind: 'stamp' } | { kind: 'parent'; pageIndex: number; cellId: string }
  >({ kind: 'stamp' });
  /** After a crop rebuild, reopen the page the operator was on. */
  const resumePage = useRef(0);
  const filterRef = useRef<DocScanFilter>('auto');
  filterRef.current = docFilter;
  pagesRef.current = pages;
  paperRef.current = paper;
  const touchSheet = () => setSheetRev((n) => n + 1);
  /** Viewer URL whose photos are all tagged stamps, so their positions can be read back. */
  const stampsLive = useRef('');
  /** Photos the operator added (cell id → unfiltered JPEG), saved for refresh. */
  const extraBlobs = useRef(new Map<string, Blob>());
  const persistExtras = (list: DocPage[]) => {
    const sheet = paperRef.current;
    const saved: SavedExtra[] = [];
    list.forEach((pg, page) =>
      pg.cells.forEach((c) => {
        const blob = extraBlobs.current.get(c.id);
        if (!blob) return;
        const r = photoRect(c);
        saved.push({ id: c.id, page, x: r.x / sheet.w, y: r.y / sheet.h, w: r.w / sheet.w, h: r.h / sheet.h, blob, plain: c.plain, filter: c.filter, rgb: c.rgb });
      }),
    );
    void saveExtras(fileId, saved);
  };

  /** Text, drawings and highlights, put back after every rebuild and refresh. */
  const marksRef = useRef<unknown[]>([]);
  /** Photos the operator deleted, so Redo/Undo can bring them back. */
  const trashRef = useRef(new Map<string, DocCell>());
  const [history, setHistory] = useState({ undo: false, redo: false });
  /** A card's other side found by name only: waiting for the operator's answer. */
  const [pairAsk, setPairAsk] = useState<{ plan: Extract<PairPlan, { kind: 'ask' }>; resolve: (add: boolean) => void } | null>(null);
  /** Cards whose other side has been looked for, and photos the operator said no to. */
  const checkedCards = useRef(new Set<string>());
  const declinedSides = useRef(new Set<string>());
  const pairingRef = useRef(false);
  /** Pages panel: the selected page (0-based), and what a delete can go back to. */
  const [pageAt, setPageAt] = useState(0);
  const [pageUndo, setPageUndo] = useState<{ label: string; pages: DocPage[]; marks: unknown[]; at: number } | null>(null);

  const readMarks = async () => {
    const url = viewerUrlRef.current;
    if (!pdfRef.current || !url || stampsLive.current !== url) return;
    try {
      marksRef.current = await pdfRef.current.readMarks();
      void saveMarks(fileId, marksRef.current);
    } catch {
      /* keep the last good copy */
    }
  };

  /** Read where the operator moved, resized or deleted each photo, into the page state. */
  const syncStamps = async (): Promise<DocPage[]> => {
    const list = pagesRef.current;
    const url = viewerUrlRef.current;
    if (!pdfRef.current || !url || stampsLive.current !== url) return list;
    await readMarks();
    let rects: StampRect[];
    try {
      rects = await pdfRef.current.stampRects();
    } catch {
      return list;
    }
    if (!rects.length && list.some((p) => p.cells.length > 0)) return list;
    const sheet = paperRef.current;
    const byTag = new Map(rects.map((r) => [r.tag, r]));
    const next: DocPage[] = list.map((pg) => ({ ...pg, cells: [] }));
    const fromRect = (c: DocCell, r: StampRect): DocCell => ({
      ...c,
      x: Math.round(r.x * sheet.w),
      y: Math.round(r.y * sheet.h),
      w: Math.max(1, Math.round(r.w * sheet.w)),
      h: Math.max(1, Math.round(r.h * sheet.h)),
      fitMode: 'contain',
    });
    const pageOf = (r: StampRect) => Math.min(next.length - 1, Math.max(0, r.page - 1));
    let changed = false;
    list.forEach((pg, i) =>
      pg.cells.forEach((c) => {
        const r = byTag.get(c.id);
        byTag.delete(c.id);
        if (!r) {
          trashRef.current.set(c.id, c);
          changed = true;
          return;
        }
        const pi = pageOf(r);
        const cell = fromRect(c, r);
        const pr = photoRect(c);
        const moved =
          pi !== i ||
          Math.abs(pr.x - cell.x) > 2 ||
          Math.abs(pr.y - cell.y) > 2 ||
          Math.abs(pr.w - cell.w) > 2 ||
          Math.abs(pr.h - cell.h) > 2;
        if (moved) changed = true;
        next[pi].cells.push(moved ? cell : c);
      }),
    );
    // Undo of a delete brings the same photo back.
    byTag.forEach((r, tag) => {
      const c = trashRef.current.get(tag);
      if (!c) return;
      trashRef.current.delete(tag);
      next[pageOf(r)].cells.push(fromRect(c, r));
      changed = true;
    });
    if (!changed) return list;
    pagesRef.current = next;
    setPages(next);
    persistExtras(next);
    return next;
  };

  /**
   * The cards among these Drive ids, front first (the cards keep the places cards had), and the side
   * of each when the Hub knows it. With fewer than two cards, or no customer, the order is left as it is.
   */
  const orderCards = async (idList: string[], isCardId: (id: string) => boolean, who: string) => {
    const cardList = idList.filter(isCardId);
    const sides: Record<string, CardSide> = {};
    if (!who || cardList.length < 2) return { order: idList, sides };
    const answers = await Promise.all(cardList.map(async (id) => [id, await fetchCardSiblings(who, id)] as const));
    for (const [id, a] of answers) if (a?.side) sides[id] = a.side;
    return { order: frontFirstInSlots(idList, isCardId, (id) => sides[id] ?? null), sides };
  };

  useEffect(() => {
    let cancelled = false;
    (async () => {
      const p = DOC_PAPERS[paperId];
      const local = localToken ? localFiles(localToken) : null;
      if (localToken && !local) {
        // A refresh loses files that are not in Drive: open empty, with the Files panel.
        toast.info('Files from this computer are not kept after a refresh. Pick them again.');
        const q = new URLSearchParams(params);
        q.delete('local');
        navigate(`?${q}`, { replace: true });
        return;
      }
      if (!fileId && !local) {
        setPages([blankPage(p)]);
        setSheetRev(0);
        layoutKeyRef.current = '';
        setLoading(false);
        return;
      }
      setLoading(true);
      try {
        const picked = fileId ? [fileId, ...extraIds.filter((id) => id !== fileId)] : [];
        // Cards go front first, whichever was picked first (the side comes from the Hub).
        const { order: ids, sides } = await orderCards(picked, (id) => isCard || cardIds.includes(id), phone);
        if (cancelled) return;
        const sources = [
          ...ids.map((id) => () => loadDriveBlob(id)),
          ...(local || []).map((file) => async () => file as Blob),
        ];
        const { pages: built, firstPdfUrl, firstPdfPages, autoCropped } = await buildDocPages(sources, p, {
          isCard: isCard || ((i) => cardIds.includes(ids[i] || '')),
          name,
          keepOriginalPdf: true,
          ids,
          sides,
          cancelled: () => cancelled,
        });
        if (cancelled) {
          if (firstPdfUrl) URL.revokeObjectURL(firstPdfUrl);
          return;
        }
        if (!built.length) throw new Error('Could not load document');
        // Photos added before a refresh go back where they were.
        extraBlobs.current.clear();
        const savedExtras = await loadExtras(fileId);
        marksRef.current = await loadMarks(fileId);
        trashRef.current.clear();
        // Pages added with + Page come back if anything is on them.
        const lastPage = Math.max(
          ...savedExtras.map((ex) => ex.page),
          ...marksRef.current.map((m) => Number((m as { pageIndex?: number })?.pageIndex) || 0),
          0,
        );
        while (built.length <= Math.min(lastPage, 30)) built.push(blankPage(p));
        for (const ex of savedExtras) {
          try {
            const img = await createImageBitmap(ex.blob);
            const canvas = document.createElement('canvas');
            canvas.width = img.width;
            canvas.height = img.height;
            canvas.getContext('2d')?.drawImage(img, 0, 0);
            img.close();
            const pg = built[Math.min(built.length - 1, Math.max(0, ex.page))];
            pg.cells.push({
              id: ex.id,
              x: Math.round(ex.x * p.w),
              y: Math.round(ex.y * p.h),
              w: Math.max(1, Math.round(ex.w * p.w)),
              h: Math.max(1, Math.round(ex.h * p.h)),
              canvas,
              baseCanvas: cloneCanvas(canvas),
              plain: ex.plain,
              filter: (ex.filter as DocScanFilter | undefined) || undefined,
              rgb: ex.rgb,
            });
            extraBlobs.current.set(ex.id, ex.blob);
          } catch {
            /* unreadable saved photo */
          }
        }
        if (cancelled) {
          if (firstPdfUrl) URL.revokeObjectURL(firstPdfUrl);
          return;
        }
        const savedPageFilter = ((await loadPageFilter(fileId)) as DocScanFilter | null) || 'auto';
        if (!cancelled) {
          setDocFilter(savedPageFilter);
          filterRef.current = savedPageFilter;
        }
        setPages(built.map((pg) => ({
          ...pg,
          cells: pg.cells.map((c) => {
            if (c.plain) return c;
            const base = c.baseCanvas || c.canvas;
            const f = (c.filter as DocScanFilter | undefined) || savedPageFilter;
            return {
              ...c,
              filter: f,
              baseCanvas: c.baseCanvas || cloneCanvas(c.canvas),
              canvas: renderCell(base, f, c.rgb),
            };
          }),
        })));
        setSheetRev(0);
        layoutKeyRef.current = '';
        if (autoCropped) toast.success('Page edges found and straightened · Crop to adjust');
        if (originalUrlRef.current) URL.revokeObjectURL(originalUrlRef.current);
        originalUrlRef.current = firstPdfUrl;
        setOriginalPdfPages(firstPdfPages);
        setOriginalPdfUrl(firstPdfUrl);
      } catch (e: any) {
        if (!cancelled) {
          toast.error(e?.message || 'Failed to load document');
          setPages([blankPage(p)]);
          setSheetRev(0);
          layoutKeyRef.current = '';
        }
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [fileId, localToken]);

  useEffect(() => {
    return () => {
      if (originalUrlRef.current) URL.revokeObjectURL(originalUrlRef.current);
    };
  }, []);

  // Ctrl+Z / Ctrl+Y while focus is on the toolbar (the viewer handles its own keys).
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!(e.ctrlKey || e.metaKey) || e.altKey) return;
      const t = e.target as HTMLElement | null;
      if (t && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName))) return;
      const k = e.key.toLowerCase();
      if (k === 'z' && !e.shiftKey) {
        e.preventDefault();
        pdfRef.current?.undo();
      } else if (k === 'y' || (k === 'z' && e.shiftKey)) {
        e.preventDefault();
        pdfRef.current?.redo();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  // Paper change, filter, crop: keep the saved added photos in step.
  useEffect(() => {
    if (!loading && extraBlobs.current.size) persistExtras(pages);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pages, paper, loading]);

  const changePaper = async (next: DocPaperId) => {
    if (next === paperId) return;
    await syncStamps();
    const prevPaper = DOC_PAPERS[paperId];
    setOpenSheet('');
    touchSheet();
    setPaperId(next);
    const p = DOC_PAPERS[next];
    const sx = p.w / Math.max(1, prevPaper.w);
    const sy = p.h / Math.max(1, prevPaper.h);
    const scaleMark = (m: DocMark): DocMark => {
      const scaled: DocMark = {
        ...m,
        x: Math.max(0, Math.round(m.x * sx)),
        y: Math.max(0, Math.round(m.y * sy)),
        w: Math.max(28, Math.round(m.w * sx)),
        h: Math.max(28, Math.round(m.h * sy)),
      };
      if (m.kind === 'text' && scaled.kind === 'text') {
        scaled.size = Math.max(12, Math.round(m.size * Math.min(sx, sy)));
      }
      return scaled;
    };
    layoutKeyRef.current = '';
    setPages((prev) =>
      prev.map((pg) => {
        const marks = (pg.marks || []).map(scaleMark);
        if (pg.cells.length === 1) {
          const c = pg.cells[0];
          return { ...pg, cells: [{ ...c, ...cellInMargin(c, p, MARGIN_MM) }], marks };
        }
        const minCell = Math.round((10 * 300) / 25.4);
        return {
          ...pg,
          marks,
          cells: pg.cells.map((c) => ({
            ...c,
            x: Math.round(c.x * sx),
            y: Math.round(c.y * sy),
            w: Math.max(minCell, Math.round(c.w * sx)),
            h: Math.max(minCell, Math.round(c.h * sy)),
          })),
        };
      }),
    );
  };

  // The viewer shows the sharp original only when it is already this paper.
  // Any sheet change rebuilds the print PDF. Same sheet keeps the open PDF.
  useEffect(() => {
    if (!pages.length) return;
    if (originalPdfUrl && sheetRev === 0 && filterRef.current === 'original') {
      stampOnOpenRef.current = false;
      return;
    }
    const key = `${paper.wMm}x${paper.hMm}@${sheetRev}`;
    if (layoutKeyRef.current === key) return;
    // The sheet is blank. The photo is a stamp so Select can move and resize it.
    stampOnOpenRef.current = pages.some((p) => p.cells.length > 0);
    let cancelled = false;
    (async () => {
      try {
        const blob = await blankSheetsPdfBlob(pages.length, paper);
        if (cancelled) return;
        const url = URL.createObjectURL(blob);
        if (cancelled) {
          URL.revokeObjectURL(url);
          return;
        }
        layoutKeyRef.current = key;
        setOpenSheet(`${paper.wMm}x${paper.hMm}`);
        setSheetReady((n) => n + 1);
        setLayoutPdfUrl((prev) => {
          if (prev && prev !== url) URL.revokeObjectURL(prev);
          return url;
        });
      } catch (e: any) {
        if (!cancelled) toast.error(e?.message || 'Could not open the PDF');
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [sheetRev, pages, paper, originalPdfUrl]);

  const viewerUrl = originalPdfUrl && sheetRev === 0 && docFilter === 'original' ? originalPdfUrl : layoutPdfUrl;
  const viewerUrlRef = useRef(viewerUrl);
  viewerUrlRef.current = viewerUrl;
  /** Pages in the PDF that Print sends (before copies / per sheet): the open original, else the built sheets. */
  const printPages = originalPdfUrl && viewerUrl === originalPdfUrl && originalPdfPages > 0 ? originalPdfPages : pages.length;

  const placeParentImages = async () => {
    const url = viewerUrlRef.current;
    if (!url || placedForUrl.current === url) return;
    if (!stampOnOpenRef.current) {
      // Blank sheet: anything stamped from now on is tagged.
      if (url !== originalUrlRef.current) {
        placedForUrl.current = url;
        await pdfRef.current?.restoreMarks(marksRef.current).catch(() => {});
        pdfRef.current?.setEditorMode('none');
        if (viewerUrlRef.current === url) stampsLive.current = url;
      }
      return;
    }
    placedForUrl.current = url;
    const list = pagesRef.current;
    const sheet = paperRef.current;
    try {
      for (let i = 0; i < list.length; i++) {
        for (const cell of list[i].cells) {
          const rect = photoRect(cell);
          const file = cell.plain ? await pngFile(cell.canvas) : await canvasFile(cell.canvas);
          await pdfRef.current?.stampFile(file, {
            page: i + 1,
            x: rect.x / sheet.w,
            y: rect.y / sheet.h,
            w: rect.w / sheet.w,
            h: rect.h / sheet.h,
            tag: cell.id,
            quiet: true,
          });
        }
      }
      // Text, drawings and highlights go back on top of the photos.
      await pdfRef.current?.restoreMarks(marksRef.current).catch(() => {});
      pdfRef.current?.setEditorMode('none');
      if (viewerUrlRef.current === url) stampsLive.current = url;
      const resume = resumePage.current;
      resumePage.current = 0;
      if (resume > 1) pdfRef.current?.goToPage(resume);
    } catch (e: any) {
      placedForUrl.current = '';
      toast.error(e?.message || 'Could not place the photo');
    }
  };

  useEffect(() => {
    if (originalPdfUrl && sheetRev === 0) setOpenSheet(`${paper.wMm}x${paper.hMm}`);
  }, [originalPdfUrl, sheetRev, paper.wMm, paper.hMm]);

  // A new PDF starts with no tool armed. The highlight must match the page.
  useEffect(() => {
    setActiveTool('none');
  }, [viewerUrl]);

  const assertPaper = async (pdfBlob: Blob) => {
    const box = await readPdfMediaBoxPts(pdfBlob);
    if (box) {
      const wMm = ptsToMm(box.w);
      const hMm = ptsToMm(box.h);
      if (Math.abs(wMm - paper.wMm) > 2 || Math.abs(hMm - paper.hMm) > 2) {
        throw new Error(
          `PDF is ${wMm.toFixed(0)}×${hMm.toFixed(0)} mm but you chose ${paper.wMm.toFixed(0)}×${paper.hMm.toFixed(0)} mm`,
        );
      }
    }
    return pdfBlob;
  };

  const buildPdf = async () => assertPaper(await pagesToPdfBlob(pagesRef.current, paper));

  /** The document as it is now, one copy, one per sheet: what Save keeps. */
  const documentPdf = async () => {
    let base: Blob | null = null;
    if (pdfRef.current && viewerUrl) {
      try {
        base = await assertPaper(await pdfRef.current.exportPdf());
      } catch {
        // Viewer is still opening, or it is a previous paper size. Use the sheet.
      }
    }
    if (!base) base = await buildPdf();
    return base;
  };

  const outputPdf = async () => {
    const base = await documentPdf();
    // Re-emit only when copies/N-up need it; a plain single print stays fast and sharp.
    if (copies > 1 || nUp > 1) return composePrintPdf(base, { copies, nUp, paper });
    return base;
  };

  /** Keep the document as a PDF in the customer's files (Drive), as a new file. */
  const saveToCustomer = async (who: { phone: string; name: string }): Promise<SavedDoc | null> => {
    if (busy || !pages.length) return null;
    if (!(await ensureOtherSides())) return null;
    setBusy(true);
    try {
      const pdf = await documentPdf();
      const slug = (who.name || '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
      const d = new Date();
      const date = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
      const fileName = `${slug ? `${slug}-` : ''}print-doc-${date}.pdf`;
      const fd = new FormData();
      fd.append('file', pdf, fileName);
      fd.append('phone', who.phone);
      fd.append('personName', who.name);
      fd.append('source', 'printdoc');
      fd.append('sourceMetadata', JSON.stringify({ type: 'print-doc', pages: printPages, paper: paperId }));
      const res = await api.post('/customers/upload', fd);
      const fileId = String(res.data?.fileId || '');
      toast.success(`Saved ${fileName}`);
      return { fileId, fileName: String(res.data?.fileName || fileName) };
    } catch (e: any) {
      toast.error(e?.response?.data?.error || e?.message || 'Could not save');
      return null;
    } finally {
      setBusy(false);
    }
  };

  const handlePrint = async () => {
    if (!pages.length) return;
    if (!(await ensureOtherSides())) return;
    setBusy(true);
    try {
      const pdfBlob = await outputPdf();
      printBlob(pdfBlob, {
        widthMm: paper.wMm,
        heightMm: paper.hMm,
        fileName: `print_${paperId}.pdf`,
      });
      toast.success(`Print ${paper.label} PDF… check paper size in the dialog`);
    } catch (e: any) {
      toast.error(e?.message || 'Print failed');
    } finally {
      setBusy(false);
    }
  };

  const handleDownloadPdf = async () => {
    if (!pages.length) return;
    if (!(await ensureOtherSides())) return;
    setBusy(true);
    try {
      const pdfBlob = await outputPdf();
      downloadBlob(pdfBlob, `document_${paperId}_${pages.length}p.pdf`);
      toast.success(`Saved ${paper.label} PDF`);
    } catch (e: any) {
      toast.error(e?.message || 'PDF failed');
    } finally {
      setBusy(false);
    }
  };

  const setViewerTool = (mode: PdfEditorMode) => {
    setActiveTool(mode);
    pdfRef.current?.setEditorMode(mode);
  };

  /** Put a new item on the open page as a tagged stamp and keep it in page state. */
  const addExtraCell = async (base: HTMLCanvasElement, canvas: HTMLCanvasElement, size: number, plain: boolean) => {
    const list = pagesRef.current;
    const pageNumber = (await pdfRef.current?.currentPage().catch(() => 1)) || 1;
    const index = Math.min(Math.max(0, pageNumber - 1), Math.max(0, list.length - 1));
    const sheet = paperRef.current;
    const aspect = canvas.width / Math.max(1, canvas.height);
    let box: { x: number; y: number; w: number; h: number };
    if (isCard && !plain) {
      // Card ID: snap the added photo to the next card box at the top, stacked.
      const existingCards = (list[index]?.cells || []).filter((c) => !c.plain).length;
      box = cardBox(sheet, existingCards, MARGIN_MM);
    } else {
      let w = sheet.w * size;
      let h = w / aspect;
      if (h > sheet.h * size) {
        h = sheet.h * size;
        w = h * aspect;
      }
      box = { x: Math.round((sheet.w - w) / 2), y: Math.round((sheet.h - h) / 2), w: Math.round(w), h: Math.round(h) };
    }
    const cell: DocCell = {
      id: makeId('x'),
      x: box.x,
      y: box.y,
      w: box.w,
      h: box.h,
      canvas,
      baseCanvas: base,
      fitMode: isCard && !plain ? 'contain' : undefined,
      plain: plain || undefined,
    };
    setActiveTool('none');
    await pdfRef.current?.stampFile(plain ? await pngFile(canvas) : await canvasFile(canvas), {
      page: index + 1,
      x: cell.x / sheet.w,
      y: cell.y / sheet.h,
      w: cell.w / sheet.w,
      h: cell.h / sheet.h,
      tag: cell.id,
    });
    // Into the page state as soon as it is on the sheet, so Crop, Filter or Clean on it right away
    // find it (encoding the saved copy below takes a moment).
    const next = pagesRef.current.map((pg, i) => (i === index ? { ...pg, cells: [...pg.cells, cell] } : pg));
    pagesRef.current = next;
    setPages(next);
    extraBlobs.current.set(cell.id, plain ? await pngFile(base) : await canvasFile(base));
    persistExtras(pagesRef.current);
  };

  const placeWhiteout = async () => {
    try {
      const white = whiteCanvas();
      await addExtraCell(white, white, 0.3, true);
      toast.success('Whiteout added · drag it over what to hide');
    } catch {
      toast.error('Could not add whiteout');
    }
  };

  const beginCrop = async (file: File) => {
    const looksImage = !file.type || file.type.startsWith('image/');
    if (!looksImage) {
      toast.error('Choose a photo (JPG or PNG)');
      return;
    }
    try {
      const img = await loadImageFromFile(file);
      cropIntent.current = { kind: 'stamp' };
      setCropSource(imageToCanvas(img));
      setCropOpen(true);
    } catch (e: any) {
      toast.error(e?.message || 'Could not open that photo');
    }
  };

  /** Photo on the page the operator is looking at, or null (with a toast). */
  const openPagePhoto = async () => {
    const list = pagesRef.current;
    let pageNumber = 1;
    try {
      pageNumber = (await pdfRef.current?.currentPage()) || 1;
    } catch {
      if (list.filter((p) => p.cells.length > 0).length > 1) {
        toast.error('Could not read the open page');
        return null;
      }
    }
    const index = Math.min(Math.max(0, pageNumber - 1), Math.max(0, list.length - 1));
    const cell = list[index]?.cells[0];
    if (!cell) {
      toast.error('This page has no photo to clean up');
      return null;
    }
    return { index, cell };
  };

  const openCleanup = async () => {
    const hit = await openPagePhoto();
    if (!hit) return;
    setCleanup({ pageIndex: hit.index, cellId: hit.cell.id, source: hit.cell.baseCanvas || hit.cell.canvas });
  };

  const applyCleanup = async (cleaned: HTMLCanvasElement) => {
    const target = cleanup;
    setCleanup(null);
    if (!target) return;
    await syncStamps();
    let changedCell: DocCell | null = null;
    const nextPages = pagesRef.current.map((pg, i) =>
      i !== target.pageIndex
        ? pg
        : {
            ...pg,
            cells: pg.cells.map((c) => {
              if (c.id !== target.cellId) return c;
              const updated = { ...c, baseCanvas: cleaned, canvas: renderCell(cleaned, (c.filter as DocScanFilter) || filterRef.current, c.rgb) };
              changedCell = updated;
              return updated;
            }),
          },
    );
    pagesRef.current = nextPages;
    setPages(nextPages);
    persistExtras(nextPages);
    // Clean keeps the same box, so swap the bitmap live; rebuild only if needed.
    if (!changedCell || !(await liveUpdateCells([changedCell]))) {
      layoutKeyRef.current = '';
      resumePage.current = target.pageIndex + 1;
      touchSheet();
    }
    toast.success('Photo cleaned');
  };
  const openParentCrop = async () => {
    const list = pagesRef.current;
    // Crop whatever the operator has selected. Fall back to the open page's first photo.
    let rects: Awaited<ReturnType<NonNullable<typeof pdfRef.current>['stampRects']>> = [];
    try {
      rects = (await pdfRef.current?.stampRects()) || [];
    } catch {
      rects = [];
    }
    const selectedTag = rects.find((r) => r.selected)?.tag;
    if (selectedTag) {
      for (let i = 0; i < list.length; i++) {
        const cell = list[i].cells.find((c) => c.id === selectedTag);
        if (cell) {
          if (cell.plain) {
            toast.error('Whiteout cannot be cropped — select a photo');
            return;
          }
          cropIntent.current = { kind: 'parent', pageIndex: i, cellId: cell.id };
          setCropSource(cell.rawCanvas || cell.baseCanvas || cell.canvas);
          setCropOpen(true);
          return;
        }
      }
      // A photo is selected but not known yet: never crop a different one.
      toast.error('That photo is still being added. Try Crop again.');
      return;
    }
    // Nothing selected: use the photo on the page the operator is looking at.
    let pageNumber = 1;
    try {
      pageNumber = (await pdfRef.current?.currentPage()) || 1;
    } catch {
      const withPhoto = list.filter((p) => p.cells.length > 0).length;
      if (withPhoto > 1) {
        toast.error('Tap a photo first, then Crop');
        return;
      }
    }
    const index = Math.min(Math.max(0, pageNumber - 1), Math.max(0, list.length - 1));
    const cell = list[index]?.cells.find((c) => !c.plain) || list[index]?.cells[0];
    if (!cell) {
      toast.error('This page has no photo to crop');
      return;
    }
    cropIntent.current = { kind: 'parent', pageIndex: index, cellId: cell.id };
    setCropSource(cell.rawCanvas || cell.baseCanvas || cell.canvas);
    setCropOpen(true);
  };

  const applyCrop = async (framed: HTMLCanvasElement) => {
    setCropOpen(false);
    const intent = cropIntent.current;
    if (intent.kind === 'parent') {
      await syncStamps();
      const sheet = paperRef.current;
      let changedCell: DocCell | null = null;
      const nextPages = pagesRef.current.map((pg, i) => {
        if (i !== intent.pageIndex) return pg;
        return {
          ...pg,
          cells: pg.cells.map((c) => {
            if (c.id !== intent.cellId) return c;
            const base = cloneCanvas(framed);
            const filled = { ...c, baseCanvas: base, canvas: renderCell(base, (c.filter as DocScanFilter) || filterRef.current, c.rgb) };
            // A new crop has a new shape: refill the page margin instead of the old photo box.
            const updated = c.id === pg.cells[0]?.id ? { ...filled, ...cellInMargin(filled, sheet, MARGIN_MM) } : filled;
            changedCell = updated;
            return updated;
          }),
        };
      });
      pagesRef.current = nextPages;
      setPages(nextPages);
      persistExtras(nextPages);
      // replaceStamps re-places at the new box, so a crop can update live too.
      if (!changedCell || !(await liveUpdateCells([changedCell]))) {
        layoutKeyRef.current = '';
        resumePage.current = intent.pageIndex + 1;
        touchSheet();
      }
      toast.success('Photo cropped');
      return;
    }
    try {
      // The added photo becomes a page photo, so filters, rebuilds and refresh keep it.
      const base = cloneCanvas(framed);
      await addExtraCell(base, applyDocFilter(base, filterRef.current), 0.6, false);
      toast.success('Image placed on the page');
    } catch (e: any) {
      toast.error(e?.message || 'Could not place the photo');
    }
  };

  /**
   * Push new bitmaps for the given cells into the live viewer without reloading
   * the sheet. Returns true if it updated live; false if a full rebuild is needed
   * (e.g. the original PDF is showing, so there are no stamps yet).
   */
  const liveUpdateCells = async (cells: DocCell[]): Promise<boolean> => {
    const url = viewerUrlRef.current;
    if (!pdfRef.current || !url || stampsLive.current !== url) return false;
    const sheet = paperRef.current;
    try {
      const updates = await Promise.all(
        cells
          .filter((c) => !c.plain)
          .map(async (c) => {
            const r = photoRect(c);
            return {
              tag: c.id,
              file: await canvasFile(c.canvas),
              x: r.x / sheet.w,
              y: r.y / sheet.h,
              w: r.w / sheet.w,
              h: r.h / sheet.h,
            };
          }),
      );
      if (!updates.length) return true;
      await pdfRef.current.replaceStamps(updates);
      return true;
    } catch {
      return false;
    }
  };

  /** A filter starts from the clean photo, so it also clears a shift saved by the old Colour dialog. */
  const chooseFilter = async (id: DocScanFilter) => {
    if (!pagesRef.current.some((p) => p.cells.some((c) => !c.plain))) {
      toast.error('Add a photo, then choose a filter');
      return;
    }
    await syncStamps();

    // "Selected": change only the photo the operator has picked in the viewer.
    if (filterScope === 'selected') {
      let selectedTag: string | undefined;
      try {
        selectedTag = (await pdfRef.current?.stampRects())?.find((r) => r.selected)?.tag;
      } catch {
        selectedTag = undefined;
      }
      // Find the matching cell; skip whiteout.
      let target: { pageIndex: number; cell: DocCell } | null = null;
      if (selectedTag) {
        for (let i = 0; i < pagesRef.current.length; i++) {
          const cell = pagesRef.current[i].cells.find((c) => c.id === selectedTag);
          if (cell) {
            target = { pageIndex: i, cell };
            break;
          }
        }
      }
      if (!target) {
        toast.error('Tap a photo first, then pick a filter — or switch to All pages');
        return;
      }
      if (target.cell.plain) {
        toast.error('Whiteout has no filter');
        return;
      }
      setDocFilter(id);
      const targetId = target.cell.id;
      const changed: DocCell[] = [];
      const nextPages = pagesRef.current.map((pg, i) =>
        i !== target!.pageIndex
          ? pg
          : {
              ...pg,
              cells: pg.cells.map((c) => {
                if (c.id !== targetId || c.plain) return c;
                const base = c.baseCanvas || c.canvas;
                const updated = { ...c, filter: id, rgb: undefined, baseCanvas: c.baseCanvas || cloneCanvas(base), canvas: renderCell(base, id) };
                changed.push(updated);
                return updated;
              }),
            },
      );
      pagesRef.current = nextPages;
      setPages(nextPages);
      persistExtras(nextPages);
      // Update the live viewer in place; rebuild only if stamps are not live yet.
      if (!(await liveUpdateCells(changed))) {
        layoutKeyRef.current = '';
        resumePage.current = target.pageIndex + 1;
        touchSheet();
      }
      return;
    }

    // "All pages": apply to every photo and remember it as the page default.
    setDocFilter(id);
    void savePageFilter(fileId, id);
    const changedAll: DocCell[] = [];
    const nextAll = pagesRef.current.map((pg) => ({
      ...pg,
      cells: pg.cells.map((c) => {
        if (c.plain) return c;
        const base = c.baseCanvas || c.canvas;
        const updated = { ...c, filter: id, rgb: undefined, baseCanvas: c.baseCanvas || cloneCanvas(base), canvas: renderCell(base, id) };
        changedAll.push(updated);
        return updated;
      }),
    }));
    pagesRef.current = nextAll;
    setPages(nextAll);
    persistExtras(nextAll);
    if (!(await liveUpdateCells(changedAll))) {
      layoutKeyRef.current = '';
      touchSheet();
    }
  };

  const addBlankPage = async () => {
    setBusy(true);
    try {
      // Photos and edits are kept as data and put back on the rebuilt sheet.
      const base = await syncStamps();
      layoutKeyRef.current = '';
      setPages([...base, blankPage(paper)]);
      touchSheet();
      toast.success('Blank page added');
    } catch (e: any) {
      toast.error(e?.message || 'Could not add a page');
    } finally {
      setBusy(false);
    }
  };

  /**
   * Files panel: an untouched blank document opens the files as a new document (one way in, so
   * the cards layout and refresh work as before). Otherwise they go after the last page.
   */
  const bringIn = async (what: BringIn) => {
    if (busy) return;
    const base = await syncStamps();
    // Marks can only exist once the sheet is live; asking a viewer that is still opening waits for its timeout.
    let marks: unknown[] = [];
    if (viewerUrlRef.current && stampsLive.current === viewerUrlRef.current) {
      try {
        marks = (await pdfRef.current?.readMarks()) || [];
      } catch {
        /* treat as no marks */
      }
    }
    const untouched = openedEmpty && !history.undo && base.length === 1 && !base[0]!.cells.length && !marks.length;
    const q = new URLSearchParams(params);
    if (untouched) {
      q.delete('blank');
      if (what.kind === 'drive') {
        const [first, ...rest] = what.picked.driveIds;
        q.set('fileId', first!);
        if (rest.length) q.set('fileIds', rest.join(','));
        else q.delete('fileIds');
        if (what.picked.docType) q.set('docType', what.picked.docType);
        else q.delete('docType');
        if (what.picked.phone) q.set('phone', what.picked.phone);
        if (what.picked.name || name) q.set('name', what.picked.name || name);
      } else {
        q.set('local', holdLocalFiles(what.files));
      }
      navigate(`?${q}`);
      return;
    }
    const inDoc = new Set([fileId, ...extraIds]);
    const newIds = what.kind === 'drive' ? what.picked.driveIds.filter((id) => !inDoc.has(id)) : [];
    if (what.kind === 'drive' && !newIds.length) {
      toast.info('Those files are already in the document');
      return;
    }
    setBusy(true);
    try {
      const cards = what.kind === 'drive' && isCardType(what.picked.docType);
      const appended =
        what.kind === 'drive'
          ? await orderCards(newIds, () => cards, what.picked.phone || phone)
          : { order: [] as string[], sides: {} as Record<string, CardSide> };
      const sources =
        what.kind === 'drive'
          ? appended.order.map((id) => () => loadDriveBlob(id))
          : what.files.map((file) => async () => file as Blob);
      const built = await buildDocPages(sources, paperRef.current, {
        isCard: cards,
        name,
        ids: appended.order,
        sides: appended.sides,
      });
      if (!built.pages.length) {
        toast.error('Could not open those files');
        return;
      }
      const next = [...base, ...built.pages];
      layoutKeyRef.current = '';
      resumePage.current = base.length + 1;
      pagesRef.current = next;
      setPages(next);
      touchSheet();
      const n = built.pages.length;
      toast.success(`Added ${n} ${n === 1 ? 'page' : 'pages'}${built.skipped ? ` · ${built.skipped} could not open` : ''}`);
      // Drive files go in the URL too, so a refresh opens them again (fileId stays, so no reload).
      if (what.kind === 'drive' && fileId) {
        q.set('fileIds', [...extraIds, ...newIds].join(','));
        // Cards added to a document that is not a card job: say which, so a refresh lays them out the same.
        if (cards && !isCard) q.set('cardIds', [...cardIds, ...newIds].join(','));
        if (!phone && what.picked.phone) q.set('phone', what.picked.phone);
        if (!name && what.picked.name) q.set('name', what.picked.name);
        navigate(`?${q}`, { replace: true });
      }
    } catch (e: any) {
      toast.error(e?.message || 'Could not add the files');
    } finally {
      setBusy(false);
    }
  };

  /**
   * One Pages panel change: read the latest photo places and marks from the viewer, apply the
   * change to the data (pageOps.ts), then rebuild the sheet (as + Page does) and reopen the page.
   */
  const applyPages = async (
    change: (pages: DocPage[], marks: StripMark[]) => StripResult<DocPage>,
    undoLabel?: string,
  ) => {
    if (busy) return;
    setBusy(true);
    try {
      const base = await syncStamps();
      const before = { pages: base, marks: marksRef.current, at: pageAt };
      const out = change(base, marksRef.current as StripMark[]);
      if (out.pages === base) return;
      for (const [from, to] of out.copiedCells || []) {
        const blob = extraBlobs.current.get(from);
        if (blob) extraBlobs.current.set(to, blob);
      }
      marksRef.current = out.marks;
      void saveMarks(fileId, out.marks);
      layoutKeyRef.current = '';
      resumePage.current = out.select + 1;
      pagesRef.current = out.pages;
      setPages(out.pages);
      persistExtras(out.pages);
      setPageAt(out.select);
      setPageUndo(undoLabel ? { label: undoLabel, ...before } : null);
      touchSheet();
    } catch (e: any) {
      toast.error(e?.message || 'Could not change the pages');
    } finally {
      setBusy(false);
    }
  };
  const undoPages = () => {
    const u = pageUndo;
    if (!u || busy) return;
    setPageUndo(null);
    marksRef.current = u.marks;
    void saveMarks(fileId, u.marks);
    layoutKeyRef.current = '';
    resumePage.current = u.at + 1;
    pagesRef.current = u.pages;
    setPages(u.pages);
    persistExtras(u.pages);
    setPageAt(u.at);
    touchSheet();
  };
  /**
   * Rotate turns the page's photos inside their boxes. A whiteout, text or drawing stays where it
   * is, so the photo would move out from under it (a whiteout over an Aadhaar number would stop
   * covering it). Such a page is not rotated.
   */
  const rotatePage = async (at: number) => {
    if (busy) return;
    const current = await syncStamps();
    const pageOf = (m: unknown) => Math.max(0, Math.floor(Number((m as { pageIndex?: number })?.pageIndex) || 0));
    const covered = !!current[at]?.cells.some((c) => c.plain) || marksRef.current.some((m) => pageOf(m) === at);
    if (covered) {
      toast.error('Rotate before adding whiteout, text or drawings: they would not turn with the photo.');
      return;
    }
    await applyPages((list, marks) => ({
      pages: list.map((pg, i) => (i !== at ? pg : {
        ...pg,
        cells: pg.cells.map((c) => (c.plain ? c : {
          ...c,
          canvas: rotate90(c.canvas),
          baseCanvas: c.baseCanvas ? rotate90(c.baseCanvas) : undefined,
          rawCanvas: c.rawCanvas ? rotate90(c.rawCanvas) : undefined,
        })),
      })),
      marks,
      select: at,
    }));
  };
  const selectPage = (i: number) => {
    setPageAt(i);
    pdfRef.current?.goToPage(i + 1);
  };
  /** The Pages panel opened: select the page the sheet shows. */
  const syncPageAt = () => {
    void pdfRef.current?.currentPage().then((n) => setPageAt(Math.max(0, (n || 1) - 1))).catch(() => {});
  };

  /** The operator's answer to "is this the other side of the same card?" */
  const askPair = (plan: Extract<PairPlan, { kind: 'ask' }>) =>
    new Promise<boolean>((resolve) => {
      setPairAsk({
        plan,
        resolve: (add) => {
          setPairAsk(null);
          resolve(add);
        },
      });
    });

  /** Wait for the sheet that replaced `prevUrl` to be open with its photos placed. */
  const waitForSheet = async (prevUrl: string) => {
    const end = Date.now() + 25000;
    while (Date.now() < end) {
      const url = viewerUrlRef.current;
      if (url && url !== prevUrl && stampsLive.current === url) return true;
      await new Promise((r) => setTimeout(r, 100));
    }
    return false;
  };

  /** Put a card's other side on its sheet, front first, and keep it in the address so a refresh gives the same sheet. */
  const addOtherSide = async (plan: Extract<PairPlan, { kind: 'add' | 'ask' }>, cardSide: CardSide): Promise<boolean> => {
    setBusy(true);
    try {
      const built = await buildDocPages([() => loadDriveBlob(plan.siblingId)], paperRef.current, {
        isCard: true,
        name,
        ids: [plan.siblingId],
        sides: { [plan.siblingId]: plan.side },
      });
      const fresh = built.pages[0]?.cells[0];
      if (!fresh) {
        toast.error('Could not open the other side of the card');
        return false;
      }
      const base = await syncStamps();
      const at = base.findIndex((pg) => pg.cells.some((c) => c.fileId === plan.cardId));
      const next =
        at < 0
          ? [...base, built.pages[0]!]
          : base.map((pg, i) =>
              i !== at
                ? pg
                : relayCards(
                    { ...pg, cells: [...pg.cells.map((c) => (c.fileId === plan.cardId ? { ...c, side: cardSide } : c)), fresh] },
                    paperRef.current,
                  ),
            );
      layoutKeyRef.current = '';
      resumePage.current = Math.max(0, at) + 1;
      pagesRef.current = next;
      setPages(next);
      touchSheet();
      // A refresh opens the same two cards: both go in the address, marked as cards.
      const q = new URLSearchParams(params);
      if (plan.siblingId !== fileId) q.set('fileIds', [...extraIds.filter((id) => id !== plan.siblingId), plan.siblingId].join(','));
      if (!isCard) q.set('cardIds', [...new Set([...cardIds, plan.cardId, plan.siblingId])].join(','));
      navigate(`?${q}`, { replace: true });
      toast.success(`Added the ${plan.side} side of the card`);
      return true;
    } catch (e: any) {
      toast.error(e?.message || 'Could not add the other side of the card');
      return false;
    } finally {
      setBusy(false);
    }
  };

  /**
   * Before Print, PDF or Save: for each card in the document, look for its other side. The same card
   * number: add it. Matched by name only: ask first. Not found: say so. The sheet then carries both
   * sides, front first. Returns false only when another check is still running.
   */
  const ensureOtherSides = async (): Promise<boolean> => {
    if (!phone) return true;
    if (pairingRef.current) return false;
    pairingRef.current = true;
    try {
      const cardsNow = () => pagesRef.current.flatMap((pg) => pg.cells).filter((c) => c.fileId && !c.plain);
      const prevUrl = viewerUrlRef.current;
      let changed = false;
      for (const card of cardsNow()) {
        const id = card.fileId!;
        if (checkedCards.current.has(id)) continue;
        checkedCards.current.add(id);
        const answer = await fetchCardSiblings(phone, id);
        const plan = planOtherSide(id, answer, new Set(cardsNow().map((c) => c.fileId!)), declinedSides.current);
        if (plan.kind === 'missing') {
          toast.info(`${plan.side === 'back' ? 'Back' : 'Front'} side not found. The card prints on its own.`);
          continue;
        }
        if (plan.kind === 'none' || !answer?.side) continue;
        if (plan.kind === 'ask' && !(await askPair(plan))) {
          declinedSides.current.add(plan.siblingId);
          continue;
        }
        checkedCards.current.add(plan.siblingId);
        if (await addOtherSide(plan, answer.side)) changed = true;
      }
      if (changed) await waitForSheet(prevUrl);
      return true;
    } finally {
      pairingRef.current = false;
    }
  };

  const backTo = from || '/app/whatsapp';
  const subtitle = useMemo(() => {
    const who = name || phone;
    return who ? `Print Doc · ${who}` : 'Print Doc';
  }, [name, phone]);
  const paperSizeLabel = `${paper.label} · ${paper.wMm.toFixed(0)}×${paper.hMm.toFixed(0)} mm`;



  if (loading) {
    return (
      <div className="flex items-center justify-center h-full gap-2 text-sm text-[var(--muted-foreground)]">
        <SpinnerGap size={22} className="animate-spin" /> Loading document…
      </div>
    );
  }

  if (!pages.length) {
    return (
      <div className="flex flex-col items-center justify-center h-full gap-3 p-6 text-center">
        <p className="text-sm text-[var(--muted-foreground)]">No document loaded for print.</p>
        <button type="button" className="btn-secondary text-sm" onClick={() => navigate(backTo)}>
          Go back
        </button>
      </div>
    );
  }

  return (
    <div className="h-full min-h-0" data-doc-print="1">
      <PrintToolbar
        title={subtitle}
        paperId={paperId}
        paperSizeLabel={paperSizeLabel}
        paperLabel={paper.label}
        pageCount={printPages}
        busy={busy}
        canExport={pages.length > 0}
        activeTool={activeTool}
        cropOpen={cropOpen}
        cleanupOpen={!!cleanup}
        onCleanup={() => void openCleanup()}
        filter={docFilter}
        filterScope={filterScope}
        onFilterScope={setFilterScope}
        onBack={() => navigate(backTo)}
        onDownload={() => void handleDownloadPdf()}
        onPrint={() => void handlePrint()}
        onTool={setViewerTool}
        onWhiteout={() => void placeWhiteout()}
        onImage={() => imageInputRef.current?.click()}
        canUndo={history.undo}
        canRedo={history.redo}
        onUndo={() => pdfRef.current?.undo()}
        onRedo={() => pdfRef.current?.redo()}
        onCrop={() => void openParentCrop()}
        onFilter={chooseFilter}
        onAddPage={() => void addBlankPage()}
        onPaper={changePaper}
        copies={copies}
        onCopies={setCopies}
        nUp={nUp}
        onNUp={setNUp}
        startPanel={openedEmpty ? 'files' : undefined}
        savePanel={() => (
          <PrintDocSave phone={phone} name={name} busy={busy} canSave={pages.length > 0} onSave={saveToCustomer} />
        )}
        pagesPanel={(phoneLayout, done) => (
          <PrintDocPagesPanel
            pages={pages}
            paper={paper}
            selected={pageAt}
            busy={busy}
            undoLabel={pageUndo?.label}
            phoneLayout={phoneLayout}
            onOpen={syncPageAt}
            onSelect={(i) => { selectPage(i); done(); }}
            onMove={(i, to) => void applyPages((list, marks) => movePage(list, marks, i, to))}
            onRotate={(i) => void rotatePage(i)}
            onDuplicate={(i) => void applyPages((list, marks) => duplicatePage<DocCell, DocPage>(list, marks, i, {
              newId: makeId,
              copyCell: (c) => ({
                ...c,
                canvas: cloneCanvas(c.canvas),
                baseCanvas: c.baseCanvas ? cloneCanvas(c.baseCanvas) : undefined,
                rawCanvas: c.rawCanvas ? cloneCanvas(c.rawCanvas) : undefined,
              }),
            }))}
            onDelete={(i) => void applyPages((list, marks) => deletePage(list, marks, i), `Undo delete page ${i + 1}`)}
            onUndo={undoPages}
            onAddPage={() => void addBlankPage()}
          />
        )}
        filesPanel={(phoneLayout, done) => (
          <PrintDocFilesPanel
            phone={phone}
            name={name}
            busy={busy}
            phoneLayout={phoneLayout}
            onDone={done}
            onBringIn={(what) => void bringIn(what)}
            onAddPage={() => void addBlankPage()}
            onImage={() => imageInputRef.current?.click()}
            onFileManagerImage={() => setDriveOpen(true)}
          />
        )}
      >

      <div
        className="flex-1 min-h-0 pb-[calc(60px+env(safe-area-inset-bottom))] md:pb-0"
        data-doc-print-pdf="1"
        data-doc-print-sheet={openSheet}
        data-doc-print-ready={sheetReady}
      >
        {viewerUrl ? (
          <MozillaPdfEmbed
            key={viewerUrl}
            ref={pdfRef}
            fileUrl={viewerUrl}
            mode="editor"
            onPickDriveImage={() => setDriveOpen(true)}
            onReady={() => { void placeParentImages(); }}
        onStampsChanged={() => { void syncStamps(); }}
        onHistory={setHistory}
          />
        ) : (
          <div className="h-full flex items-center justify-center gap-2 text-sm text-[var(--muted-foreground)]">
            <SpinnerGap size={22} className="animate-spin" /> Opening PDF…
          </div>
        )}
      </div>
      </PrintToolbar>

      <DrivePicker
        open={driveOpen}
        imagesOnly
        folderHint={{ customerId: phone, customerName: name, fileId }}
        onClose={() => setDriveOpen(false)}
        onPick={(file) => {
          setDriveOpen(false);
          void beginCrop(file);
        }}
      />
      <input
        ref={imageInputRef}
        type="file"
        accept="image/*"
        className="hidden"
        data-doc-print-image-input="1"
        onChange={(e) => {
          const file = e.target.files?.[0];
          e.target.value = '';
          if (file) void beginCrop(file);
        }}
      />
      {pairAsk && (
        <PrintDocPairDialog siblingId={pairAsk.plan.siblingId} side={pairAsk.plan.side} onAnswer={pairAsk.resolve} />
      )}
      <DotCropModal
        open={cropOpen}
        source={cropSource}
        onApply={(framed) => { void applyCrop(framed); }}
        onClose={() => setCropOpen(false)}
      />
      <CleanupModal
        open={!!cleanup}
        source={cleanup?.source ?? null}
        onApply={applyCleanup}
        onClose={() => setCleanup(null)}
      />
    </div>
  );
}
