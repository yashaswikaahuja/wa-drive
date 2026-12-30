/**
 * Print Doc editor chrome, laid out like Canva: the sheet in the middle and the
 * tools in side panels. It wraps the sheet (`children`).
 *   - Top bar (all widths): Back, title with the page count, the print-job
 *     summary, Undo / Redo (tablet and desktop), PDF and Print.
 *   - Tablet/desktop (>=768px): a left rail (Files, Pages, Photo, Edit, Print).
 *     One panel is open beside the sheet; clicking the open rail item hides it
 *     so the sheet gets the room. The last choice is kept in localStorage.
 *   - Phone (<768px): a thumb-reachable bottom bar with the most-used tools and
 *     a "More" bottom sheet with the same sections as the panels.
 * Every control is a real button with a visible label, a 44px touch target,
 * aria-pressed for toggles, and a focus ring. All data-doc-print-* hooks are kept.
 * Inactive tools tint under the mouse; the active tool is tinted, outlined and
 * underlined.
 */
import { useEffect, useRef, useState, type ReactNode } from 'react';
import {
  ArrowClockwise,
  ArrowCounterClockwise,
  CaretLeft,
  Crop,
  Cursor,
  DotsThree,
  DownloadSimple,
  FilePlus,
  Files as FilesIcon,
  FolderOpen,
  Highlighter,
  Eraser,
  Image as ImageIcon,
  MagicWand,
  PencilSimple,
  PencilSimpleLine,
  Printer,
  SpinnerGap,
  Square,
  TextT,
  X,
} from '@phosphor-icons/react';
import type { PdfEditorMode } from '@cybercontrol/media-viewer';
import type { DocPaperId } from './documentPrintLayout';
import { DOC_SCAN_FILTERS, type DocScanFilter } from './docScanFilters';
import { useIsNarrow } from './hub';
import { printJob } from './printJob';
import { PrintJobBar, PrintJobLine } from './PrintJobSummary';

export type PrintTool = PdfEditorMode | 'whiteout';

/** Side panels, in the operator's order of work. */
export type PrintPanel = 'files' | 'pages' | 'photo' | 'edit' | 'print';

const PANELS: { id: PrintPanel; label: string; icon: ReactNode; hint: string }[] = [
  { id: 'files', label: 'Files', icon: <FolderOpen size={22} />, hint: 'Bring in photos and pages' },
  { id: 'pages', label: 'Pages', icon: <FilesIcon size={22} />, hint: 'Go to a page, add a page' },
  { id: 'photo', label: 'Photo', icon: <MagicWand size={22} />, hint: 'Crop, clean and filter photos' },
  { id: 'edit', label: 'Edit', icon: <PencilSimpleLine size={22} />, hint: 'Text, drawing, highlight, whiteout' },
  { id: 'print', label: 'Print', icon: <Printer size={22} />, hint: 'Paper, copies, per sheet' },
];

/** The last panel the operator had open (or 'none'), so a reload opens it again. */
const PANEL_KEY = 'cc-print-doc-panel';

function savedPanel(): PrintPanel | null {
  try {
    const v = localStorage.getItem(PANEL_KEY);
    if (v === 'none') return null;
    if (PANELS.some((x) => x.id === v)) return v as PrintPanel;
  } catch {
    /* storage blocked: use the default */
  }
  return 'photo';
}

const PAPER_LABEL: Record<DocPaperId, string> = { a4: 'A4', 'a4-landscape': 'A4 wide', '4x6': '4×6' };
// A4 wide (landscape) is rare for documents; keep the code, hide it from the bar.
const PAPERS: DocPaperId[] = ['a4', '4x6'];

const focusRing =
  'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[hsl(var(--marigold))] focus-visible:ring-offset-1 focus-visible:ring-offset-[hsl(var(--pt-card))]';

/**
 * Inactive tool feedback: a tint under the mouse (pointer devices only, so a tap
 * on a phone does not leave it stuck), the same tint while pressed, none when disabled.
 */
const idleTool =
  '[@media(hover:hover){&:hover}]:bg-[hsl(var(--pt-secondary))] active:bg-[hsl(var(--pt-secondary))] disabled:!bg-transparent';

const activeStyle = {
  // Ink label stays readable on the tint; the icon, outline and bar carry the colour.
  color: 'hsl(var(--pt-ink))',
  background: 'hsl(var(--marigold) / 0.16)',
  outline: '1px solid hsl(var(--marigold) / 0.55)',
  outlineOffset: '-1px',
};

type ToolProps = {
  label: string;
  icon: ReactNode;
  active?: boolean;
  onClick: () => void;
  title?: string;
  data: string;
  viewer: string;
  disabled?: boolean;
  /** Stretch to fill a grid cell (panels and the phone "More" sheet). */
  block?: boolean;
};

function Tool({ label, icon, active, onClick, title, data, viewer, disabled, block }: ToolProps) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      title={title || label}
      aria-pressed={active === undefined ? undefined : active}
      data-doc-print-tool={data}
      data-doc-print-viewer-tool={viewer}
      className={`relative flex flex-col items-center justify-center gap-0.5 ${
        block ? 'w-full' : 'min-w-[52px]'
      } h-12 px-1.5 shrink-0 rounded-lg text-[11px] font-medium transition-colors disabled:opacity-40 disabled:cursor-not-allowed ${
        active ? '' : idleTool
      } ${focusRing}`}
      style={active ? activeStyle : { color: 'hsl(var(--pt-ink))' }}
    >
      <span className="flex" style={active ? { color: 'hsl(var(--marigold-deep))' } : undefined}>
        {icon}
      </span>
      <span className={active ? 'font-semibold' : undefined}>{label}</span>
      {active && (
        <span
          aria-hidden="true"
          data-doc-print-tool-on="1"
          className="absolute bottom-0.5 left-1/2 -translate-x-1/2 h-[3px] w-5 rounded-full"
          style={{ background: 'hsl(var(--marigold))' }}
        />
      )}
    </button>
  );
}

/** A titled block inside a panel or the phone "More" sheet. */
function Section({ label, children }: { label: string; children: ReactNode }) {
  return (
    <section className="flex flex-col gap-2" role="group" aria-label={label}>
      <h3
        className="text-[11px] font-semibold uppercase tracking-[0.06em] select-none"
        style={{ color: 'hsl(var(--pt-muted))' }}
      >
        {label}
      </h3>
      {children}
    </section>
  );
}

export type PrintToolbarProps = {
  title: string;
  paperId: DocPaperId;
  paperSizeLabel: string;
  busy: boolean;
  canExport: boolean;
  activeTool: PrintTool;
  cropOpen: boolean;
  filter: DocScanFilter;
  filterScope: 'selected' | 'all';
  onFilterScope: (scope: 'selected' | 'all') => void;
  onBack: () => void;
  onDownload: () => void;
  onPrint: () => void;
  onTool: (mode: PdfEditorMode) => void;
  onWhiteout: () => void;
  onImage: () => void;
  onFiles: () => void;
  onCrop: () => void;
  cleanupOpen: boolean;
  onCleanup: () => void;
  onFilter: (id: DocScanFilter) => void;
  canUndo: boolean;
  canRedo: boolean;
  onUndo: () => void;
  onRedo: () => void;
  onAddPage: () => void;
  /** Open page N (1-based) in the sheet. */
  onGoToPage: (page: number) => void;
  onPaper: (id: DocPaperId) => void;
  copies: number;
  onCopies: (n: number) => void;
  nUp: 1 | 2 | 4;
  onNUp: (n: 1 | 2 | 4) => void;
  /** Paper name without the size, for the phone subtitle (e.g. "A4 Portrait"). */
  paperLabel: string;
  /** Pages in the document that prints, at one per sheet. */
  pageCount: number;
  /** The sheet (PDF viewer). */
  children: ReactNode;
};

const ICON = 20;

/** Segmented control shared by Filter scope, Paper and Per-sheet. */
function Segmented({
  ariaLabel,
  options,
  value,
  onChange,
  getData,
  getTitle,
}: {
  ariaLabel: string;
  options: { key: string; label: string }[];
  value: string;
  onChange: (key: string) => void;
  getData: (key: string) => Record<string, string>;
  getTitle?: (key: string) => string;
}) {
  return (
    <div
      role="radiogroup"
      aria-label={ariaLabel}
      className="flex items-center rounded-md p-0.5 shrink-0 w-fit"
      style={{ background: 'hsl(var(--pt-secondary))', border: '1px solid hsl(var(--pt-border))' }}
    >
      {options.map((o) => {
        const on = value === o.key;
        return (
          <button
            key={o.key}
            type="button"
            role="radio"
            aria-checked={on}
            onClick={() => onChange(o.key)}
            title={getTitle?.(o.key)}
            {...getData(o.key)}
            className={`h-8 min-h-[32px] min-w-[36px] px-2.5 text-[11px] font-semibold rounded-[5px] transition-colors ${
              on
                ? ''
                : 'text-[hsl(var(--pt-muted))] [@media(hover:hover){&:hover}]:bg-[hsl(var(--pt-card))] [@media(hover:hover){&:hover}]:text-[hsl(var(--pt-ink))]'
            } ${focusRing}`}
            style={on ? { background: 'hsl(var(--pt-marigold))', color: 'hsl(var(--pt-marigold-ink, 24 30% 16%))' } : undefined}
          >
            {o.label}
          </button>
        );
      })}
    </div>
  );
}

export default function PrintToolbar(p: PrintToolbarProps) {
  const isNarrow = useIsNarrow();
  const [moreOpen, setMoreOpen] = useState(false);
  /** Open side panel on tablet/desktop; null when the operator hid it. */
  const [panel, setPanelState] = useState<PrintPanel | null>(savedPanel);
  const setPanel = (next: PrintPanel | null) => {
    setPanelState(next);
    try {
      localStorage.setItem(PANEL_KEY, next ?? 'none');
    } catch {
      /* storage blocked: the choice lasts until reload */
    }
  };
  const sheetCloseRef = useRef<HTMLButtonElement>(null);
  const job = printJob(p.pageCount, p.copies, p.nUp);
  const paperShort = PAPER_LABEL[p.paperId];

  // Close the "More" sheet when we grow out of phone width.
  useEffect(() => {
    if (!isNarrow) setMoreOpen(false);
  }, [isNarrow]);

  // Focus the close button when the sheet opens; Esc closes it.
  useEffect(() => {
    if (!moreOpen) return;
    sheetCloseRef.current?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setMoreOpen(false);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [moreOpen]);

  /** Run a tool; on the phone the "More" sheet closes so the sheet is in view. */
  const run = (fn: () => void) => () => {
    fn();
    setMoreOpen(false);
  };

  // ---- Controls (shared by the panels and the phone sheet) ----

  const filterBlock = (
    <div className="flex flex-col gap-2 text-[11px] font-medium" style={{ color: 'hsl(var(--pt-ink))' }}>
      <label className="flex flex-col gap-1">
        <span>Filter</span>
        <select
          aria-label="Filter"
          data-doc-print-filter={p.filter}
          value={p.filter}
          onChange={(e) => p.onFilter(e.target.value as DocScanFilter)}
          className={`h-9 w-full max-w-[220px] text-xs rounded-md border pl-1.5 pr-6 font-medium ${focusRing}`}
          style={{ borderColor: 'hsl(var(--pt-border))', color: 'hsl(var(--pt-ink))', background: 'hsl(var(--pt-card))' }}
        >
          {DOC_SCAN_FILTERS.map((f) => (
            <option key={f.id} value={f.id}>{f.label}</option>
          ))}
        </select>
      </label>
      <div className="flex flex-col gap-1">
        <span>Apply to</span>
        <Segmented
          ariaLabel="Apply filter to"
          value={p.filterScope}
          onChange={(k) => p.onFilterScope(k as 'selected' | 'all')}
          options={[{ key: 'selected', label: 'Selected' }, { key: 'all', label: 'All' }]}
          getData={(k) => ({ 'data-doc-print-filter-scope': k })}
          getTitle={(k) => (k === 'selected' ? 'Apply to the selected photo only' : 'Apply to every page')}
        />
      </div>
    </div>
  );

  const paperBlock = (
    <label className="flex flex-col gap-1 text-[11px] font-medium" style={{ color: 'hsl(var(--pt-ink))' }}>
      <span>Paper</span>
      <Segmented
        ariaLabel="Paper size"
        value={p.paperId}
        onChange={(k) => p.onPaper(k as DocPaperId)}
        options={PAPERS.map((id) => ({ key: id, label: PAPER_LABEL[id] }))}
        getData={(k) => ({ 'data-doc-print-paper-pick': k })}
      />
    </label>
  );

  const addPageBtn = (
    <button
      type="button"
      onClick={run(p.onAddPage)}
      data-doc-print-blank="1"
      title="Add a blank page"
      className={`flex flex-col items-center justify-center gap-0.5 w-full h-12 px-1.5 rounded-lg text-[11px] font-medium transition-colors ${idleTool} ${focusRing}`}
      style={{ color: 'hsl(var(--pt-ink))' }}
    >
      <FilePlus size={ICON} />
      <span>+ Page</span>
    </button>
  );

  const copiesBlock = (
    <label className="flex flex-col gap-1 text-[11px] font-medium" style={{ color: 'hsl(var(--pt-ink))' }}>
      <span>Copies</span>
      <input
        type="number"
        min={1}
        max={99}
        inputMode="numeric"
        aria-label="Copies"
        data-doc-print-copies="1"
        value={p.copies}
        onChange={(e) => {
          const n = Math.max(1, Math.min(99, Math.floor(Number(e.target.value) || 1)));
          p.onCopies(n);
        }}
        className={`h-9 w-20 text-xs rounded-md border px-2 font-medium tabular-nums ${focusRing}`}
        style={{ borderColor: 'hsl(var(--pt-border))', color: 'hsl(var(--pt-ink))', background: 'hsl(var(--pt-card))' }}
      />
    </label>
  );

  const perSheetBlock = (
    <label className="flex flex-col gap-1 text-[11px] font-medium" style={{ color: 'hsl(var(--pt-ink))' }}>
      <span>Per sheet</span>
      <Segmented
        ariaLabel="Documents per sheet"
        value={String(p.nUp)}
        onChange={(k) => p.onNUp(Number(k) as 1 | 2 | 4)}
        options={[1, 2, 4].map((n) => ({ key: String(n), label: String(n) }))}
        getData={(k) => ({ 'data-doc-print-nup': k })}
        getTitle={(k) => (k === '1' ? 'One document per sheet' : `${k} documents on one sheet`)}
      />
    </label>
  );

  /** One button per page; opens that page in the sheet. */
  const pageList = (
    <ol className="grid grid-cols-4 gap-1.5" aria-label="Pages" data-doc-print-page-list={p.pageCount}>
      {Array.from({ length: p.pageCount }, (_, i) => (
        <li key={i}>
          <button
            type="button"
            onClick={run(() => p.onGoToPage(i + 1))}
            data-doc-print-goto={i + 1}
            title={`Open page ${i + 1}`}
            className={`flex flex-col items-center justify-center w-full h-14 rounded-md border text-xs font-semibold tabular-nums transition-colors ${idleTool} ${focusRing}`}
            style={{ borderColor: 'hsl(var(--pt-border))', background: 'hsl(var(--pt-card))', color: 'hsl(var(--pt-ink))' }}
          >
            {i + 1}
          </button>
        </li>
      ))}
    </ol>
  );

  // ---- Individual tools ----
  const tools = {
    crop: (block = true) => <Tool block={block} label="Crop" data="crop" viewer="crop" icon={<Crop size={ICON} />} active={p.cropOpen} onClick={run(p.onCrop)} title="Crop and straighten the photo" />,
    clean: () => <Tool block label="Clean" data="cleanup" viewer="cleanup" icon={<Eraser size={ICON} />} active={p.cleanupOpen} onClick={run(p.onCleanup)} title="Remove stains, marks and fingers by painting over them" />,
    undo: (block = true) => <Tool block={block} label="Undo" data="undo" viewer="undo" icon={<ArrowCounterClockwise size={ICON} />} disabled={!p.canUndo} onClick={p.onUndo} title="Undo (Ctrl+Z)" />,
    redo: (block = true) => <Tool block={block} label="Redo" data="redo" viewer="redo" icon={<ArrowClockwise size={ICON} />} disabled={!p.canRedo} onClick={p.onRedo} title="Redo (Ctrl+Y)" />,
    select: (block = true) => <Tool block={block} label="Select" data="select" viewer="select" icon={<Cursor size={ICON} />} active={p.activeTool === 'none'} onClick={run(() => p.onTool('none'))} title="Select, move and resize" />,
    text: (block = true) => <Tool block={block} label="Text" data="text" viewer="text" icon={<TextT size={ICON} />} active={p.activeTool === 'text'} onClick={run(() => p.onTool('text'))} />,
    draw: (block = true) => <Tool block={block} label="Draw" data="draw" viewer="draw" icon={<PencilSimple size={ICON} />} active={p.activeTool === 'draw'} onClick={run(() => p.onTool('draw'))} title="Draw on the page" />,
    highlight: () => <Tool block label="Highlight" data="highlight" viewer="highlight" icon={<Highlighter size={ICON} />} active={p.activeTool === 'highlight'} onClick={run(() => p.onTool('highlight'))} title="Highlight part of the page" />,
    whiteout: () => <Tool block label="Whiteout" data="box" viewer="whiteout" icon={<Square size={ICON} />} active={p.activeTool === 'whiteout'} onClick={run(p.onWhiteout)} title="Cover part of the page with white" />,
    image: (block = true) => <Tool block={block} label="Image" data="image" viewer="image" icon={<ImageIcon size={ICON} />} active={p.activeTool === 'image'} onClick={run(p.onImage)} title="Add an image from this computer" />,
    files: () => <Tool block label="Files" data="files" viewer="files" icon={<FolderOpen size={ICON} />} onClick={run(p.onFiles)} title="Add an image from File Manager" />,
  };

  // ---- Panel contents. `phone` drops what the phone bar or another section already shows. ----
  const panelBody = (id: PrintPanel, phone: boolean): ReactNode => {
    switch (id) {
      case 'files':
        return (
          <div className="grid grid-cols-3 gap-1">
            {tools.files()}
            {!phone && tools.image()}
            {addPageBtn}
          </div>
        );
      case 'pages':
        return (
          <>
            {pageList}
            {!phone && <div className="grid grid-cols-3 gap-1">{addPageBtn}</div>}
          </>
        );
      case 'photo':
        return (
          <>
            <div className="grid grid-cols-3 gap-1">
              {tools.crop()}
              {tools.clean()}
            </div>
            {filterBlock}
          </>
        );
      case 'edit':
        return (
          <div className="grid grid-cols-3 gap-1">
            {phone && tools.undo()}
            {phone && tools.redo()}
            {tools.select()}
            {tools.text()}
            {tools.draw()}
            {tools.highlight()}
            {tools.whiteout()}
            {!phone && tools.image()}
          </div>
        );
      case 'print':
        return (
          <div className="flex flex-col gap-3">
            {paperBlock}
            {copiesBlock}
            {perSheetBlock}
            {phone && <PrintJobLine job={job} paper={paperShort} place="sheet" />}
          </div>
        );
    }
  };

  const topBar = (
    <div className="min-h-14 py-1 px-2 sm:px-3 flex items-center gap-2">
      <button
        type="button"
        onClick={p.onBack}
        aria-label="Back"
        className={`btn-secondary !px-3 !py-2 min-h-[44px] min-w-[44px] text-xs shrink-0 ${focusRing}`}
      >
        <CaretLeft size={14} weight="bold" />
        <span className="hidden sm:inline">Back</span>
      </button>
      <div className="min-w-0 flex-1">
        <h1 className="text-sm font-semibold truncate leading-tight" title={p.title}>{p.title}</h1>
        <p
          className="text-[11px] truncate"
          style={{ color: 'hsl(var(--pt-muted))' }}
          data-doc-print-subtitle="1"
          data-doc-print-pages={p.pageCount}
        >
          {/* Page count first so a narrow title column never cuts it off. */}
          <span className="font-semibold tabular-nums" style={{ color: 'hsl(var(--pt-ink-soft))' }}>
            {p.pageCount} {p.pageCount === 1 ? 'page' : 'pages'}
          </span>
          {' · '}
          <span className="hidden lg:inline">{p.paperSizeLabel}</span>
          <span className="lg:hidden">{p.paperLabel}</span>
        </p>
      </div>
      <span className="sr-only" data-doc-print-paper={p.paperId}>{p.paperSizeLabel}</span>
      {!isNarrow && <PrintJobBar job={job} paper={paperShort} />}
      {!isNarrow && (
        <div className="flex items-center shrink-0" role="group" aria-label="History">
          {tools.undo(false)}
          {tools.redo(false)}
        </div>
      )}
      <button
        type="button"
        onClick={p.onDownload}
        disabled={p.busy || !p.canExport}
        data-doc-print-download="1"
        title="Save as PDF"
        className={`btn-secondary !px-3 !py-2 min-h-[44px] min-w-[44px] text-xs shrink-0 ${focusRing}`}
      >
        <DownloadSimple size={15} /> <span className="hidden sm:inline">PDF</span>
      </button>
      <button
        type="button"
        onClick={p.onPrint}
        disabled={p.busy || !p.canExport}
        data-doc-print-submit="1"
        className={`btn-primary !px-4 !py-2 min-h-[44px] text-xs shrink-0 ${focusRing}`}
      >
        {p.busy ? <SpinnerGap size={15} className="animate-spin" /> : <Printer size={15} weight="bold" />}
        <span>Print <span className="hidden sm:inline">{PAPER_LABEL[p.paperId]}</span></span>
      </button>
    </div>
  );

  const chrome = { background: 'hsl(var(--pt-card))', borderColor: 'hsl(var(--pt-border))', color: 'hsl(var(--pt-ink))' };

  // ---- Tablet / desktop: rail + one open panel + the sheet ----
  if (!isNarrow) {
    const open = PANELS.find((x) => x.id === panel);
    return (
      <div className="flex flex-col h-full min-h-0">
        <header className="shrink-0 border-b" style={chrome}>
          {topBar}
        </header>
        <div className="flex flex-1 min-h-0">
          <nav
            className="shrink-0 w-[72px] border-r flex flex-col items-stretch gap-1 p-1.5 overflow-y-auto"
            style={chrome}
            data-doc-print-pdf-tools="1"
            aria-label="Tool panels"
          >
            {PANELS.map((x) => {
              const on = panel === x.id;
              return (
                <button
                  key={x.id}
                  type="button"
                  onClick={() => setPanel(on ? null : x.id)}
                  aria-pressed={on}
                  aria-controls={on ? `doc-print-panel-${x.id}` : undefined}
                  title={on ? `Hide ${x.label}` : x.hint}
                  data-doc-print-panel-tab={x.id}
                  className={`flex flex-col items-center justify-center gap-1 h-16 rounded-lg text-[11px] font-medium transition-colors ${on ? '' : idleTool} ${focusRing}`}
                  style={on ? activeStyle : { color: 'hsl(var(--pt-ink))' }}
                >
                  <span className="flex" style={on ? { color: 'hsl(var(--marigold-deep))' } : undefined}>{x.icon}</span>
                  <span className={on ? 'font-semibold' : undefined}>{x.label}</span>
                </button>
              );
            })}
          </nav>
          {open && (
            <aside
              id={`doc-print-panel-${open.id}`}
              role="region"
              aria-label={`${open.label} tools`}
              data-doc-print-panel={open.id}
              className="shrink-0 w-[240px] lg:w-[264px] border-r flex flex-col min-h-0"
              style={chrome}
            >
              <div className="flex items-center justify-between gap-2 px-3 pt-3 pb-1">
                <div className="min-w-0">
                  <h2 className="text-sm font-semibold">{open.label}</h2>
                  <p className="text-[11px] truncate" style={{ color: 'hsl(var(--pt-muted))' }}>{open.hint}</p>
                </div>
                <button
                  type="button"
                  onClick={() => setPanel(null)}
                  aria-label={`Hide ${open.label}`}
                  data-doc-print-panel-close="1"
                  className={`flex items-center justify-center min-h-[36px] min-w-[36px] rounded-lg ${idleTool} ${focusRing}`}
                >
                  <X size={16} weight="bold" />
                </button>
              </div>
              <div className="flex-1 min-h-0 overflow-y-auto px-3 pb-4 pt-2 flex flex-col gap-4" role="toolbar" aria-label={`${open.label} tools`} aria-orientation="vertical">
                {panelBody(open.id, false)}
              </div>
            </aside>
          )}
          <div className="flex-1 min-w-0 min-h-0 flex flex-col">{p.children}</div>
        </div>
      </div>
    );
  }

  // ---- Phone: compact bottom bar + "More" bottom sheet ----
  const primary = [tools.select(false), tools.crop(false), tools.text(false), tools.draw(false), tools.image(false)];

  return (
    <div className="flex flex-col h-full min-h-0">
      <header className="shrink-0 border-b" style={chrome}>
        {topBar}
        {/* Copies and Per sheet live in "More"; this keeps what Print will do in view. */}
        <PrintJobLine job={job} paper={paperShort} place="strip" />
      </header>

      <div className="flex-1 min-h-0 flex flex-col">{p.children}</div>

      {/* Bottom tool bar — thumb-reachable, no sideways scrolling. */}
      <nav
        className="fixed bottom-0 inset-x-0 z-30 border-t flex items-stretch justify-between gap-0.5 px-1 pt-1"
        style={{ ...chrome, paddingBottom: 'max(0.25rem, env(safe-area-inset-bottom))' }}
        data-doc-print-pdf-tools="1"
        role="toolbar"
        aria-label="Edit document"
      >
        {primary.map((t, i) => (
          <div key={i} className="flex-1 flex justify-center">{t}</div>
        ))}
        <div className="flex-1 flex justify-center">
          <button
            type="button"
            onClick={() => setMoreOpen(true)}
            aria-haspopup="dialog"
            aria-expanded={moreOpen}
            data-doc-print-more="1"
            title="More tools"
            className={`flex flex-col items-center justify-center gap-0.5 w-full h-12 px-1.5 rounded-lg text-[11px] font-medium transition-colors ${idleTool} ${focusRing}`}
            style={{ color: 'hsl(var(--pt-ink))' }}
          >
            <DotsThree size={ICON} weight="bold" />
            <span>More</span>
          </button>
        </div>
      </nav>

      {/* More sheet: the same sections as the desktop panels. */}
      {moreOpen && (
        <div className="fixed inset-0 z-40" role="presentation">
          <button
            type="button"
            aria-label="Close tools"
            onClick={() => setMoreOpen(false)}
            className="absolute inset-0 w-full h-full"
            style={{ background: 'hsl(var(--ink) / 0.45)' }}
            tabIndex={-1}
          />
          <div
            role="dialog"
            aria-modal="true"
            aria-label="All tools"
            data-doc-print-more-sheet="1"
            className="absolute bottom-0 inset-x-0 rounded-t-2xl border-t p-4 pb-[max(1rem,env(safe-area-inset-bottom))] flex flex-col gap-4 max-h-[80vh] overflow-y-auto"
            style={chrome}
          >
            <div className="flex items-center justify-between">
              <h2 className="text-sm font-semibold">All tools</h2>
              <button
                ref={sheetCloseRef}
                type="button"
                onClick={() => setMoreOpen(false)}
                aria-label="Close tools"
                data-doc-print-more-close="1"
                className={`flex items-center justify-center min-h-[44px] min-w-[44px] rounded-lg ${focusRing}`}
                style={{ color: 'hsl(var(--pt-ink))' }}
              >
                <X size={20} weight="bold" />
              </button>
            </div>
            {PANELS.map((x) => (
              <Section key={x.id} label={x.label}>
                {panelBody(x.id, true)}
              </Section>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
