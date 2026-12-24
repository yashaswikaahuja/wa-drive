/**
 * Fill a form for this customer: forms sorted by how many of their details are saved, then one
 * form's checklist (missing details link to Details) and "Open and fill", which hands the form to
 * the extension and shows its progress.
 */
import { useState } from 'react';
import { ArrowLeft, ArrowSquareOut, CheckCircle, Circle, MagnifyingGlass, Warning } from '@phosphor-icons/react';
import { FORMS, DOC_LABEL, fieldLabel, type Customer } from '../data';
import { ago, readiness, useDemo } from '../store';

export function FillFormPanel({ customer: c, formId, onPickForm, onFix }: {
  customer: Customer; formId: string | null; onPickForm: (id: string) => void; onFix: (key: string) => void;
}) {
  const [q, setQ] = useState('');
  const form = FORMS.find((f) => f.id === formId);
  if (form) return <FormChecklist c={c} formId={form.id} onBack={() => onPickForm('')} onFix={onFix} />;

  const t = q.trim().toLowerCase();
  const list = FORMS.filter((f) => !t || `${f.short} ${f.name} ${f.portal}`.toLowerCase().includes(t))
    .map((f) => readiness(c, f.id)).sort((a, b) => b.have / b.total - a.have / a.total);

  return (
    <section aria-label="Fill a form">
      <div className="relative mb-3">
        <MagnifyingGlass size={18} className="absolute left-3 top-1/2 -translate-y-1/2 ui-muted" aria-hidden />
        <input className="ui-input" style={{ paddingLeft: '2.4rem' }} value={q} onChange={(e) => setQ(e.target.value)} placeholder="Which form? SSC, Railway, Police…" aria-label="Search forms" />
      </div>
      {c.fills.length > 0 && !t && (
        <p className="text-[13px] ui-muted mb-3">Last filled: <span className="ui-ink font-semibold">{FORMS.find((f) => f.id === c.fills[0].formId)?.short}</span>, {ago(c.fills[0].at)}</p>
      )}
      <ul className="ui-card overflow-hidden ui-list">
        {list.map((r) => {
          const pct = Math.round((r.have / r.total) * 100);
          return (
            <li key={r.form.id}>
              <button type="button" className="ui-row" onClick={() => onPickForm(r.form.id)}>
                <span className="flex-1 min-w-0">
                  <span className="flex items-center justify-between gap-2">
                    <span className="text-[14.5px] font-semibold truncate">{r.form.short}</span>
                    <span className={`text-[12px] font-semibold shrink-0 ${r.missing.length ? 'ui-muted' : 'ui-ok'}`}>{r.missing.length ? `${r.missing.length} missing` : 'Ready'}</span>
                  </span>
                  <span className={`ui-bar mt-1.5 block ${r.missing.length ? 'warn' : ''}`}><span style={{ width: `${pct}%` }} /></span>
                  <span className="block text-[12px] ui-muted mt-1 truncate">{r.have} of {r.total} details · {r.form.portal}</span>
                </span>
              </button>
            </li>
          );
        })}
        {list.length === 0 && <li className="p-6 text-center text-[14px] ui-muted">No form matches "{q}".</li>}
      </ul>
    </section>
  );
}

function FormChecklist({ c, formId, onBack, onFix }: { c: Customer; formId: string; onBack: () => void; onFix: (key: string) => void }) {
  const r = readiness(c, formId);
  const fill = useDemo((s) => (s.fill?.customerId === c.id && s.fill.formId === formId ? s.fill : null));
  const extension = useDemo((s) => s.extension);
  const startFill = useDemo((s) => s.startFill);
  const closeFill = useDemo((s) => s.closeFill);
  const { form } = r;

  return (
    <section aria-label={`Fill ${form.short}`} className="space-y-4">
      <button type="button" className="ui-btn sm ghost -ml-2" onClick={() => { closeFill(); onBack(); }}><ArrowLeft size={14} aria-hidden /> All forms</button>
      <div>
        <h3 className="ui-title text-[19px]">{form.short}</h3>
        <p className="text-[13px] ui-muted">{form.name} · {form.fee}</p>
      </div>

      {fill ? (
        <div className="ui-card p-4" role="status" aria-live="polite">
          {fill.step === 'check' ? (
            <>
              <p className="flex items-center gap-2 text-[15px] font-semibold ui-ok"><CheckCircle size={20} weight="fill" aria-hidden /> Filled {fill.done} of {fill.total} fields</p>
              <p className="text-[13px] ui-muted mt-1">Check the form in the browser tab{r.missing.length ? `, type the ${r.missing.length} missing ${r.missing.length === 1 ? 'field' : 'fields'}` : ''}, upload the photo, then submit.</p>
              <button type="button" className="ui-btn sm mt-3" onClick={closeFill}>Done</button>
            </>
          ) : (
            <>
              <p className="text-[15px] font-semibold">{fill.step === 'opening' ? `Opening ${form.portal}…` : `Filling ${fill.done} of ${fill.total}…`}</p>
              <span className="ui-bar block mt-2"><span style={{ width: `${(fill.done / fill.total) * 100}%` }} /></span>
              <p className="text-[12px] ui-muted mt-2">The extension types the details into the form. Keep the tab open.</p>
            </>
          )}
        </div>
      ) : (
        <div className="space-y-2">
          <button type="button" className="ui-btn lg primary block" disabled={!extension} onClick={() => startFill(c.id, formId)}>
            Open {form.short} and fill <ArrowSquareOut size={16} weight="bold" aria-hidden />
          </button>
          {!extension && <p className="text-[13px] ui-warn flex items-center gap-1.5"><Warning size={15} aria-hidden /> The extension is off. Open Chrome with CyberControl signed in.</p>}
          {extension && r.missing.length > 0 && <p className="text-[13px] ui-muted">{r.missing.length} {r.missing.length === 1 ? 'field stays' : 'fields stay'} empty for you to type. Add {r.missing.length === 1 ? 'it' : 'them'} first to save time.</p>}
        </div>
      )}

      <div>
        <h4 className="ui-eyebrow mb-1">Details · {r.have} of {r.total}</h4>
        <ul>
          {[...r.missing, ...form.needs.filter((k) => !r.missing.includes(k))].map((k) => {
            const ok = !!c.details[k];
            return (
              <li key={k} className="flex items-center gap-2 min-h-[2.5rem] text-[14px]" style={{ borderTop: '1px solid hsl(var(--pt-border) / 0.6)' }}>
                {ok ? <CheckCircle size={18} weight="fill" className="ui-ok shrink-0" aria-hidden /> : <Circle size={18} className="ui-warn shrink-0" aria-hidden />}
                <span className="flex-1 min-w-0 truncate"><span className={ok ? 'ui-muted' : 'font-semibold'}>{fieldLabel(k)}</span>{ok && <span className="ui-ink"> · {c.details[k]}</span>}</span>
                {!ok && <button type="button" className="ui-btn sm" onClick={() => onFix(k)}>Add</button>}
              </li>
            );
          })}
        </ul>
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
        <div>
          <h4 className="ui-eyebrow mb-1">Documents</h4>
          <ul className="text-[14px] space-y-1">
            {form.docs.map((k) => {
              const has = c.docs.some((d) => d.kind === k);
              return <li key={k} className="flex items-center gap-2">{has ? <CheckCircle size={16} weight="fill" className="ui-ok" aria-hidden /> : <Circle size={16} className="ui-warn" aria-hidden />}{DOC_LABEL[k]}{!has && <span className="ui-muted text-[12px]">· ask</span>}</li>;
            })}
          </ul>
        </div>
        {(form.photo || form.signature) && (
          <div>
            <h4 className="ui-eyebrow mb-1">Photo and signature</h4>
            {form.photo && <p className="text-[13px]"><span className="ui-muted">Photo:</span> {form.photo}</p>}
            {form.signature && <p className="text-[13px]"><span className="ui-muted">Signature:</span> {form.signature}</p>}
          </div>
        )}
      </div>
    </section>
  );
}
