/**
 * Print Doc's page strip: a thumbnail per page, and for the selected page Move left / right,
 * Rotate, Duplicate and Delete (with Undo). The work is in pageStripOps.ts (pure, unit-tested) and in
 * DocumentPrintPage, which rebuilds the sheet. Thumbnails show the photos only; text and drawings
 * are on the page itself.
 */
import { useMemo, type ReactNode } from 'react';
import { ArrowCounterClockwise, ArrowClockwise, CaretLeft, CaretRight, CopySimple, Trash } from '@phosphor-icons/react';
import type { DocCell, DocPage, DocPaperDef } from './documentPrintLayout';

const FOCUS = 'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[hsl(var(--marigold))]';
const THUMB_H = 56;

/** Where the photo sits in its cell (contain letterboxes, cover fills), in page units. */
function photoBox(c: DocCell) {
  if ((c.fitMode || 'contain') === 'cover') return { x: c.x, y: c.y, w: c.w, h: c.h };
  const sa = c.canvas.width / Math.max(1, c.canvas.height);
  const da = c.w / Math.max(1, c.h);
  if (sa > da) { const h = c.w / sa; return { x: c.x, y: c.y + (c.h - h) / 2, w: c.w, h }; }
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
    try { g.drawImage(c.canvas, b.x * s, b.y * s, b.w * s, b.h * s); } catch { /* not drawable yet */ }
  }
  return canvas.toDataURL('image/jpeg', 0.7);
}

function Act({ label, onClick, disabled, children, ...rest }: { label: string; onClick: () => void; disabled?: boolean; children: ReactNode } & Record<`data-${string}`, string>) {
  return (
    <button type="button" aria-label={label} title={label} disabled={disabled} onClick={onClick}
      className={`grid place-items-center w-8 h-8 rounded-md disabled:opacity-40 hover:bg-[hsl(var(--marigold)/0.12)] ${FOCUS}`}
      style={{ color: 'hsl(var(--pt-ink))' }} {...rest}>
      {children}
    </button>
  );
}

export default function PageStrip({
  pages, paper, selected, busy, undoLabel, onSelect, onMove, onRotate, onDuplicate, onDelete, onUndo,
}: {
  pages: DocPage[];
  paper: DocPaperDef;
  selected: number;
  busy: boolean;
  /** Shown after a delete, with Undo. */
  undoLabel?: string;
  onSelect: (index: number) => void;
  onMove: (index: number, to: number) => void;
  onRotate: (index: number) => void;
  onDuplicate: (index: number) => void;
  onDelete: (index: number) => void;
  onUndo: () => void;
}) {
  const thumbs = useMemo(() => pages.map((p) => thumbUrl(p, paper)), [pages, paper]);
  const at = Math.min(Math.max(0, selected), pages.length - 1);
  const thumbW = Math.round((THUMB_H * paper.w) / paper.h);

  return (
    <div className="flex items-center gap-2 px-2 py-1.5 border-b shrink-0" style={{ borderColor: 'hsl(var(--pt-border))', background: 'hsl(var(--pt-card))' }}
      data-doc-print-strip="1">
      <ol className="flex-1 min-w-0 flex gap-1.5 overflow-x-auto py-0.5" aria-label="Pages">
        {pages.map((p, i) => (
          <li key={p.id} className="shrink-0">
            <button
              type="button"
              aria-label={`Page ${i + 1}`}
              aria-current={i === at ? 'true' : undefined}
              data-doc-print-strip-page={i}
              data-doc-print-strip-id={p.id}
              onClick={() => onSelect(i)}
              className={`relative block rounded border-2 overflow-hidden ${FOCUS}`}
              style={{ width: thumbW + 4, height: THUMB_H + 4, borderColor: i === at ? 'hsl(var(--marigold))' : 'hsl(var(--pt-border))' }}
            >
              {thumbs[i] ? <img src={thumbs[i]} alt="" width={thumbW} height={THUMB_H} className="block" /> : null}
              <span className="absolute bottom-0 right-0 px-1 text-[10px] leading-4 font-semibold rounded-tl"
                style={{ background: 'hsl(var(--pt-card) / 0.9)', color: 'hsl(var(--pt-ink))' }}>{i + 1}</span>
            </button>
          </li>
        ))}
      </ol>
      <div className="flex items-center shrink-0" role="group" aria-label={`Page ${at + 1} of ${pages.length}`}>
        {undoLabel ? (
          <button type="button" onClick={onUndo} data-doc-print-strip-undo="1"
            className={`text-xs px-2 py-1.5 rounded-md font-semibold inline-flex items-center gap-1 ${FOCUS}`}
            style={{ background: 'hsl(var(--marigold) / 0.16)', color: 'hsl(var(--marigold-deep))' }}>
            <ArrowCounterClockwise size={14} aria-hidden /> {undoLabel}
          </button>
        ) : null}
        <Act label="Move page left" data-doc-print-strip-act="left" disabled={busy || at === 0} onClick={() => onMove(at, at - 1)}><CaretLeft size={16} /></Act>
        <Act label="Move page right" data-doc-print-strip-act="right" disabled={busy || at >= pages.length - 1} onClick={() => onMove(at, at + 1)}><CaretRight size={16} /></Act>
        <Act label="Rotate page" data-doc-print-strip-act="rotate" disabled={busy || !pages[at]?.cells.length} onClick={() => onRotate(at)}><ArrowClockwise size={16} /></Act>
        <Act label="Duplicate page" data-doc-print-strip-act="duplicate" disabled={busy} onClick={() => onDuplicate(at)}><CopySimple size={16} /></Act>
        <Act label="Delete page" data-doc-print-strip-act="delete" disabled={busy || pages.length < 2} onClick={() => onDelete(at)}><Trash size={16} /></Act>
      </div>
    </div>
  );
}
