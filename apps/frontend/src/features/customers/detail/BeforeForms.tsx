/**
 * One short card of what to do before filling a form: empty required details, values read from a
 * document that need a check, and how ready this phone is for the top forms
 * (GET /forms/readiness/:phone, which counts everyone on the phone).
 */
import { useState } from 'react';
import { CheckCircle } from '@phosphor-icons/react';
import { Link } from 'react-router-dom';
import { labelForProfileKey } from '../../../shared/profileSchema';
import type { FormReadiness } from '../model/types';
import type { FieldView } from './profileModel';

const FIRST = 5;

export function BeforeForms({ missing, review, forms, formsFailed, onJump }: {
  missing: FieldView[];
  review: FieldView[];
  forms: FormReadiness[];
  formsFailed: boolean;
  onJump: (key: string) => void;
}) {
  const [all, setAll] = useState(false);
  const shownMissing = all || missing.length <= FIRST + 1 ? missing : missing.slice(0, FIRST);
  const top = forms.slice(0, 3);
  const chip = (f: FieldView, tone: string) => (
    <li key={f.key}>
      <button type="button" className={`cx-chip ${tone} cx-chip-btn`} onClick={() => onJump(f.key)}>{f.label}</button>
    </li>
  );

  return (
    <section aria-labelledby="cx-before-h" className="hub-card p-4 space-y-3">
      <h2 id="cx-before-h" className="text-[14px] font-semibold hub-ink">Before filling a form</h2>
      {missing.length === 0 && review.length === 0 && (
        <p className="flex items-center gap-1.5 text-[13px]" style={{ color: 'hsl(var(--confidence))' }}>
          <CheckCircle size={16} weight="fill" aria-hidden /> Main details are filled.
        </p>
      )}
      {missing.length > 0 && (
        <div>
          <p className="text-[12px] hub-muted">Missing. Tap to fill:</p>
          <ul className="flex flex-wrap gap-1.5 mt-1.5" aria-label="Empty required details">
            {shownMissing.map((f) => chip(f, 'low'))}
            {shownMissing.length < missing.length && (
              <li><button type="button" className="cx-chip cx-chip-btn" onClick={() => setAll(true)}>+{missing.length - shownMissing.length} more</button></li>
            )}
          </ul>
        </div>
      )}
      {review.length > 0 && (
        <div>
          <p className="text-[12px] hub-muted">Read from a document. Check against the paper:</p>
          <ul className="flex flex-wrap gap-1.5 mt-1.5" aria-label="Details to check">{review.map((f) => chip(f, 'warn'))}</ul>
        </div>
      )}
      <div className="pt-3 border-t" style={{ borderColor: 'hsl(var(--pt-border-soft))' }}>
        <div className="flex items-baseline justify-between gap-2">
          <h3 className="text-[12px] hub-muted">Form readiness</h3>
          <Link className="hub-link text-[12px]" to="/app/forms">All forms</Link>
        </div>
        {formsFailed ? (
          <p className="text-[13px] hub-muted mt-1">Could not check the forms. Reload the page to try again.</p>
        ) : !top.length ? (
          <p className="text-[13px] hub-muted mt-1">No forms to compare yet.</p>
        ) : (
          <ul className="mt-1.5 space-y-1">
            {top.map((f) => {
              const tone = f.percent >= 80 ? 'ok' : f.percent >= 50 ? 'warn' : 'low';
              const need = f.missing?.length
                ? `Needs ${labelForProfileKey(f.missing[0]).toLowerCase()}${f.missing.length > 1 ? ` +${f.missing.length - 1}` : ''}`
                : '';
              return (
                <li key={f.id} className="flex items-center gap-2 min-w-0 text-[13px] py-0.5">
                  <span className={`cx-chip ${tone} tabular-nums w-12 justify-center`}>{f.percent}%</span>
                  <span className="font-semibold hub-ink truncate min-w-0">{f.short_name}</span>
                  <span className="flex-1" />
                  {f.percent === 100 && f.url
                    ? <a className="hub-link text-[12px] shrink-0" href={f.url} target="_blank" rel="noopener noreferrer">Open form</a>
                    : <span className="hidden sm:inline text-[12px] hub-muted truncate shrink-0 max-w-[45%] text-right">{need}</span>}
                </li>
              );
            })}
          </ul>
        )}
      </div>
    </section>
  );
}
