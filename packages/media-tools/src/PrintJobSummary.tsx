/**
 * Print Doc job summary: document pages, copies, pages per sheet, and the
 * sheets of paper that come out. Every number comes from printJob(), the same
 * rules composePrintPdf uses, so the summary matches the PDF that prints.
 *   - PrintJobBar: desktop top bar, next to PDF / Print.
 *   - PrintJobLine: phone, under the header and in the "More" sheet.
 * data-pages / data-copies / data-per-sheet / data-sheets carry the numbers for tests.
 */
import { WarningCircle } from '@phosphor-icons/react';
import { COMPOSE_MAX_PAGES, type PrintJob } from './printJob';

const plural = (n: number, one: string, many: string) => (n === 1 ? one : many);

/** One sentence for screen readers and the tooltip. */
export function printJobSentence(job: PrintJob, paper: string): string {
  const s = `${job.pages} ${plural(job.pages, 'page', 'pages')}, ${job.copies} ${plural(job.copies, 'copy', 'copies')}, ${job.perSheet} per sheet: ${job.sheets} ${paper} ${plural(job.sheets, 'sheet', 'sheets')}`;
  return job.dropped > 0 ? `${s}. Copies and pages per sheet print the first ${COMPOSE_MAX_PAGES} pages only.` : s;
}

type Props = { job: PrintJob; /** Short paper name, e.g. "A4". */ paper: string };

function Stat({ value, label, result }: { value: number; label: string; result?: boolean }) {
  return (
    <span
      // Below lg the tool row already shows Copies and Per sheet; keep only the sheets.
      className={`${result ? 'flex' : 'hidden lg:flex'} flex-col items-center justify-center gap-1 min-w-[52px] px-2.5 leading-none`}
      style={
        result
          ? { background: 'hsl(var(--marigold) / 0.14)' }
          : { borderRight: '1px solid hsl(var(--pt-border-soft))' }
      }
    >
      <span
        className={`tabular-nums ${result ? 'text-[15px] font-bold' : 'text-[13px] font-semibold'}`}
        style={{ color: 'hsl(var(--pt-ink))' }}
      >
        {value}
      </span>
      <span
        className={`text-[10px] whitespace-nowrap ${result ? 'font-semibold' : 'font-medium'}`}
        style={{ color: result ? 'hsl(var(--pt-ink))' : 'hsl(var(--pt-muted))' }}
      >
        {label}
      </span>
    </span>
  );
}

function DroppedNote({ compact }: { compact?: boolean }) {
  return (
    <span
      className={`flex items-center gap-1 whitespace-nowrap font-medium ${compact ? 'text-[11px]' : 'text-[10px] px-2'}`}
      style={{ color: 'hsl(var(--pt-ink))' }}
    >
      <WarningCircle size={14} weight="bold" style={{ color: 'hsl(var(--marigold-deep))' }} aria-hidden="true" />
      First {COMPOSE_MAX_PAGES} pages
    </span>
  );
}

/** Desktop: number over label, the sheets that print last and tinted (only the sheets below lg). */
export function PrintJobBar({ job, paper }: Props) {
  const sentence = printJobSentence(job, paper);
  return (
    <div
      data-doc-print-summary="bar"
      data-pages={job.pages}
      data-copies={job.copies}
      data-per-sheet={job.perSheet}
      data-sheets={job.sheets}
      title={sentence}
      className="flex items-stretch h-11 shrink-0 rounded-md overflow-hidden"
      style={{ border: '1px solid hsl(var(--pt-border))', background: 'hsl(var(--pt-card))' }}
    >
      <span className="sr-only" aria-live="polite">{`Print job: ${sentence}`}</span>
      <span aria-hidden="true" className="flex items-stretch">
        <Stat value={job.pages} label={plural(job.pages, 'page', 'pages')} />
        <Stat value={job.copies} label={plural(job.copies, 'copy', 'copies')} />
        <Stat value={job.perSheet} label="per sheet" />
        <Stat value={job.sheets} label={`${paper} ${plural(job.sheets, 'sheet', 'sheets')}`} result />
        {job.dropped > 0 && <DroppedNote />}
      </span>
    </div>
  );
}

function Num({ n }: { n: number }) {
  return (
    <b className="font-semibold tabular-nums" style={{ color: 'hsl(var(--pt-ink))' }}>
      {n}
    </b>
  );
}

/**
 * Phone: one line. "strip" sits under the header; "sheet" sits beside Copies and
 * Per sheet in the More sheet and announces changes there.
 */
export function PrintJobLine({ job, paper, place }: Props & { place: 'strip' | 'sheet' }) {
  const sentence = printJobSentence(job, paper);
  const strip = place === 'strip';
  return (
    <div
      data-doc-print-summary={place}
      data-pages={job.pages}
      data-copies={job.copies}
      data-per-sheet={job.perSheet}
      data-sheets={job.sheets}
      className={`flex items-center justify-between gap-2 px-3 text-[12px] ${strip ? 'h-8 border-t' : 'min-h-[40px] py-1.5 rounded-md border'}`}
      style={{ borderColor: 'hsl(var(--pt-border))', background: strip ? 'hsl(var(--pt-bg))' : 'hsl(var(--pt-card))' }}
    >
      <span className="sr-only" aria-live={strip ? undefined : 'polite'}>{`Print job: ${sentence}`}</span>
      <span aria-hidden="true" className="min-w-0 truncate" style={{ color: 'hsl(var(--pt-muted))' }}>
        <Num n={job.pages} /> {plural(job.pages, 'page', 'pages')} · <Num n={job.copies} />{' '}
        {plural(job.copies, 'copy', 'copies')} · <Num n={job.perSheet} /> per sheet
      </span>
      <span aria-hidden="true" className="flex items-center gap-2 shrink-0">
        {job.dropped > 0 && <DroppedNote compact />}
        <span
          className="rounded px-2 py-0.5 font-semibold tabular-nums whitespace-nowrap"
          style={{ background: 'hsl(var(--marigold) / 0.14)', color: 'hsl(var(--pt-ink))' }}
        >
          {job.sheets} {paper} {plural(job.sheets, 'sheet', 'sheets')}
        </span>
      </span>
    </div>
  );
}
