/** What to fix before filling a form: required details that are empty, and values to check. */
import type { FieldView } from './profileModel';

export function AttentionCard({ missing, review, onJump }: {
  missing: FieldView[];
  review: FieldView[];
  onJump: (key: string) => void;
}) {
  if (!missing.length && !review.length) return null;
  const chip = (f: FieldView, tone: string) => (
    <li key={f.key}>
      <button type="button" className={`cx-chip ${tone} h-7 px-3 text-[12px]`} onClick={() => onJump(f.key)}>{f.label}</button>
    </li>
  );
  return (
    <section aria-labelledby="cx-attn-h" className="cx-card p-4 sm:p-5">
      <h2 id="cx-attn-h" className="text-[14px] font-semibold cx-ink">Needs attention</h2>
      {missing.length > 0 && (
        <>
          <p className="text-[13px] cx-muted mt-1">Most forms ask for these. Tap one to fill it.</p>
          <ul className="flex flex-wrap gap-1.5 mt-2" aria-label="Empty required details">{missing.map((f) => chip(f, ''))}</ul>
        </>
      )}
      {review.length > 0 && (
        <>
          <p className="text-[13px] cx-muted mt-3">Read from a document and may be misread. Check them against the paper.</p>
          <ul className="flex flex-wrap gap-1.5 mt-2" aria-label="Details to check">{review.map((f) => chip(f, 'warn'))}</ul>
        </>
      )}
    </section>
  );
}
