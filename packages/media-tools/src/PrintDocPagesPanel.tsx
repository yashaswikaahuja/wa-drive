/**
 * Print Doc's Pages panel: a thumbnail per page and, for the selected page, Move up / down,
 * Rotate, Duplicate and Delete (a delete offers Undo), plus + Page. Tapping a thumbnail selects
 * the page and opens it on the sheet. The data work is in pageOps.ts (pure, unit-tested) and in
 * DocumentPrintPage (`applyPages`), which rebuilds the sheet. Thumbnails show the photos only;
 * text and drawings are on the page itself.
 */
import { useEffect, useMemo, type ReactNode } from 'react';
import {
  ArrowClockwise,
  ArrowCounterClockwise,
  CaretDown,
  CaretUp,
  CopySimple,
  FilePlus,
  Trash,
} from '@phosphor-icons/react';
import type { DocCell, DocPage, DocPaperDef } from './documentPrintLayout';

const focusRing =
  'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[hsl(var(--marigold))] focus-visible:ring-offset-1 focus-visible:ring-offset-[hsl(var(--pt-card))]';
const idle =
  '[@media(hover:hover){&:hover}]:bg-[hsl(var(--pt-secondary))] active:bg-[hsl(var(--pt-secondary))] disabled:!bg-transparent';
/** Thumbnail height in CSS px (the bitmap is drawn at the screen's pixel ratio). */
const THUMB_H = 96;

/** Where the photo sits in its cell (contain letterboxes, cover fills), in page units. */
function photoBox(c: DocCell) {
  if ((c.fitMode || 'contain') === 'cover') return { x: c.x, y: c.y, w: c.w, h: c.h };
  const sa = c.canvas.width / Math.max(1, c.canvas.height);
  const da = c.w / Math.max(1, c.h);
  if (sa > da) {
    const h = c.w / sa;
    return { x: c.x, y: c.y + (c.h - h) / 2, w: c.w, h };
  }
  const w = c.h * sa;
  return { x: c.x + (c.w - w) / 2, y: c.y, w, h: c.h };
}

function thumbUrl(page: DocPage, paper: DocPaperDef): string {
  const ratio = window.devicePixelRatio || 1;
  const h = Math.round(THUMB_H * ratio);
  const w = Math.round((h * paper.w) / paper.h);
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const g = canvas.getContext('2d');
  if (!g) return '';
  g.fillStyle = '#ffffff';
  g.fillRect(0, 0, w, h);
  const s = w / paper.w;
  for (const c of page.cells) {
    const b = photoBox(c);
    try {
      g.drawImage(c.canvas, b.x * s, b.y * s, b.w * s, b.h * s);
    } catch {
      /* not drawable yet */
    }
  }
  return canvas.toDataURL('image/jpeg', 0.7);
}

function Act({
  label, icon, onClick, disabled, act,
}: { label: string; icon: ReactNode; onClick: () => void; disabled?: boolean; act: string }) {
  return (
    <button
      type="button"
      title={label}
      disabled={disabled}
      onClick={onClick}
      data-doc-print-page-act={act}
      className={`flex flex-col items-center justify-center gap-0.5 w-full h-12 rounded-lg text-[11px] font-medium transition-colors disabled:opacity-40 disabled:cursor-not-allowed ${idle} ${focusRing}`}
      style={{ color: 'hsl(var(--pt-ink))' }}
    >
      {icon}
      <span>{label}</span>
    </button>
  );
}

export default function PrintDocPagesPanel({
  pages,
  paper,
  selected,
  busy,
  undoLabel,
  phoneLayout,
  onOpen,
  onSelect,
  onMove,
  onRotate,
  onDuplicate,
  onDelete,
  onUndo,
  onAddPage,
}: {
  pages: DocPage[];
  paper: DocPaperDef;
  /** Selected page, 0-based. */
  selected: number;
  busy: boolean;
  /** Shown after a delete, with Undo. */
  undoLabel?: string;
  /** In the phone "More" sheet: + Page is already in the Files section. */
  phoneLayout?: boolean;
  /** The panel opened: select the page the sheet shows. */
  onOpen: () => void;
  onSelect: (index: number) => void;
  onMove: (index: number, to: number) => void;
  onRotate: (index: number) => void;
  onDuplicate: (index: number) => void;
  onDelete: (index: number) => void;
  onUndo: () => void;
  onAddPage: () => void;
}) {
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => onOpen(), []);
  const thumbs = useMemo(() => pages.map((p) => thumbUrl(p, paper)), [pages, paper]);
  const at = Math.min(Math.max(0, selected), pages.length - 1);
  const thumbW = Math.round((THUMB_H * paper.w) / paper.h);

  return (
    <div className="flex flex-col gap-3" data-doc-print-pages-panel="1">
      <ol
        className="grid gap-2"
        style={{ gridTemplateColumns: `repeat(auto-fill, minmax(${thumbW + 8}px, 1fr))` }}
        aria-label="Pages"
        data-doc-print-page-list={pages.length}
      >
        {pages.map((p, i) => (
          <li key={p.id} className="flex justify-center">
            <button
              type="button"
              aria-label={`Page ${i + 1}`}
              aria-current={i === at ? 'true' : undefined}
              title={`Open page ${i + 1}`}
              data-doc-print-goto={i + 1}
              data-doc-print-page-id={p.id}
              onClick={() => onSelect(i)}
              className={`relative block rounded-md border-2 overflow-hidden ${focusRing}`}
              style={{
                width: thumbW + 4,
                height: THUMB_H + 4,
                borderColor: i === at ? 'hsl(var(--marigold))' : 'hsl(var(--pt-border))',
              }}
            >
              {thumbs[i] ? <img src={thumbs[i]} alt="" width={thumbW} height={THUMB_H} className="block" /> : null}
              <span
                className="absolute bottom-0 right-0 px-1.5 text-[11px] leading-5 font-semibold rounded-tl tabular-nums"
                style={{ background: 'hsl(var(--pt-card) / 0.92)', color: 'hsl(var(--pt-ink))' }}
              >
                {i + 1}
              </span>
            </button>
          </li>
        ))}
      </ol>

      {undoLabel ? (
        <button
          type="button"
          onClick={onUndo}
          data-doc-print-page-undo="1"
          className={`min-h-[40px] px-3 rounded-md text-xs font-semibold inline-flex items-center justify-center gap-1.5 ${focusRing}`}
          style={{ background: 'hsl(var(--marigold) / 0.16)', color: 'hsl(var(--marigold-deep))' }}
        >
          <ArrowCounterClockwise size={14} aria-hidden /> {undoLabel}
        </button>
      ) : null}

      <section className="flex flex-col gap-1.5" role="group" aria-label={`Page ${at + 1} of ${pages.length}`}>
        <h3 className="text-[11px] font-semibold uppercase tracking-[0.06em] select-none" style={{ color: 'hsl(var(--pt-muted))' }}>
          Page {at + 1}
        </h3>
        <div className="grid grid-cols-3 gap-1">
          <Act act="up" label="Earlier" icon={<CaretUp size={18} />} disabled={busy || at === 0} onClick={() => onMove(at, at - 1)} />
          <Act act="down" label="Later" icon={<CaretDown size={18} />} disabled={busy || at >= pages.length - 1} onClick={() => onMove(at, at + 1)} />
          <Act act="rotate" label="Rotate" icon={<ArrowClockwise size={18} />} disabled={busy || !pages[at]?.cells.some((c) => !c.plain)} onClick={() => onRotate(at)} />
          <Act act="duplicate" label="Duplicate" icon={<CopySimple size={18} />} disabled={busy} onClick={() => onDuplicate(at)} />
          <Act act="delete" label="Delete" icon={<Trash size={18} />} disabled={busy || pages.length < 2} onClick={() => onDelete(at)} />
          {!phoneLayout && (
            <button
              type="button"
              onClick={onAddPage}
              data-doc-print-blank="1"
              title="Add a blank page at the end"
              disabled={busy}
              className={`flex flex-col items-center justify-center gap-0.5 w-full h-12 rounded-lg text-[11px] font-medium transition-colors disabled:opacity-40 ${idle} ${focusRing}`}
              style={{ color: 'hsl(var(--pt-ink))' }}
            >
              <FilePlus size={18} />
              <span>+ Page</span>
            </button>
          )}
        </div>
        <p className="text-[11px] leading-snug" style={{ color: 'hsl(var(--pt-muted))' }}>
          Rotate turns the photos on the page. Rotate before adding whiteout, text or drawings: they do not turn.
        </p>
      </section>
    </div>
  );
}
