/**
 * Forms: find a form, see what it needs, and start it for a customer ("Fill for a customer" picks
 * who, then opens that customer with the fill checklist for this form).
 */
import { useMemo, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { ArrowSquareOut, CheckCircle, MagnifyingGlass } from '@phosphor-icons/react';
import { DOC_LABEL, FORMS, fieldLabel } from '../data';
import { initials, readiness } from '../model';
import { useDemo } from '../store';
import { Dialog } from '../ui';

export default function FormsPage() {
  const [params, setParams] = useSearchParams();
  const [q, setQ] = useState('');
  const [picking, setPicking] = useState(false);
  const t = q.trim().toLowerCase();
  const list = FORMS.filter((f) => !t || `${f.short} ${f.name} ${f.portal}`.toLowerCase().includes(t));
  const open = FORMS.find((f) => f.id === params.get('form')) || list[0];

  return (
    <div className="ui-page">
      <h1 className="ui-title text-[24px]">Forms</h1>
      <p className="text-[13px] ui-muted mb-4">What each form needs, and start it for a customer.</p>
      <div className="relative mb-4 max-w-xl">
        <MagnifyingGlass size={18} className="absolute left-3 top-1/2 -translate-y-1/2 ui-muted" aria-hidden />
        <input className="ui-input" style={{ paddingLeft: '2.4rem' }} value={q} onChange={(e) => setQ(e.target.value)} placeholder="SSC, Railway, Police, PM Kisan…" aria-label="Search forms" />
      </div>
      <div className="grid gap-4 lg:grid-cols-[minmax(0,22rem)_minmax(0,1fr)] items-start">
        <ul className="ui-card overflow-hidden ui-list">
          {list.map((f) => (
            <li key={f.id}>
              <button type="button" className="ui-row" aria-current={open?.id === f.id ? 'true' : undefined} onClick={() => setParams({ form: f.id }, { replace: true })}>
                <span className="flex-1 min-w-0">
                  <span className="block text-[14.5px] font-semibold truncate">{f.short}</span>
                  <span className="block text-[12px] ui-muted truncate">{f.portal} · {f.fee}</span>
                </span>
                <span className="text-[12px] ui-muted shrink-0">{f.filledByCafe}× filled</span>
              </button>
            </li>
          ))}
          {list.length === 0 && <li className="p-6 text-center text-[14px] ui-muted">No form matches "{q}".</li>}
        </ul>
        {open && (
          <section className="ui-card p-5 space-y-4 lg:sticky lg:top-4" aria-label={open.short}>
            <div>
              <h2 className="ui-title text-[20px]">{open.short}</h2>
              <p className="text-[13px] ui-muted">{open.name} · {open.fee}</p>
            </div>
            <div className="flex flex-wrap gap-2">
              <button type="button" className="ui-btn primary" onClick={() => setPicking(true)}>Fill for a customer</button>
              <button type="button" className="ui-btn"><ArrowSquareOut size={16} aria-hidden /> Open the website</button>
            </div>
            <div>
              <h3 className="ui-eyebrow mb-1.5">Documents to bring</h3>
              <ul className="grid sm:grid-cols-2 gap-1 text-[14px]">{open.docs.map((k) => <li key={k} className="flex items-center gap-2"><CheckCircle size={16} className="ui-muted" aria-hidden />{DOC_LABEL[k]}</li>)}</ul>
            </div>
            {(open.photo || open.signature) && (
              <div className="grid grid-cols-2 gap-2">
                {open.photo && <div className="rounded-xl p-3" style={{ background: 'hsl(var(--pt-secondary) / 0.6)' }}><p className="text-[12px] ui-muted">Photo</p><p className="text-[13px] font-semibold">{open.photo}</p></div>}
                {open.signature && <div className="rounded-xl p-3" style={{ background: 'hsl(var(--pt-secondary) / 0.6)' }}><p className="text-[12px] ui-muted">Signature</p><p className="text-[13px] font-semibold">{open.signature}</p></div>}
              </div>
            )}
            <div>
              <h3 className="ui-eyebrow mb-1.5">Details it asks for · {open.needs.length}</h3>
              <p className="text-[13.5px] leading-relaxed">{open.needs.map(fieldLabel).join(', ')}</p>
            </div>
          </section>
        )}
      </div>
      {open && <PickCustomer open={picking} formId={open.id} onClose={() => setPicking(false)} />}
    </div>
  );
}

function PickCustomer({ open, formId, onClose }: { open: boolean; formId: string; onClose: () => void }) {
  const persons = useDemo((s) => s.persons);
  const docs = useDemo((s) => s.docs);
  const navigate = useNavigate();
  const [q, setQ] = useState('');
  const rows = useMemo(() => persons.map((c) => ({ c, r: readiness(c, docs, formId) }))
    .filter(({ c }) => !q.trim() || c.name.toLowerCase().includes(q.trim().toLowerCase()) || c.phone.replace(/\D/g, '').includes(q.replace(/\D/g, '') || '§'))
    .sort((a, b) => a.r.missing.length - b.r.missing.length), [persons, docs, formId, q]);
  const form = FORMS.find((f) => f.id === formId)!;
  return (
    <Dialog open={open} onClose={onClose} title={`Fill ${form.short} for…`} description="Customers with the most details saved come first.">
      <input className="ui-input mb-2" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Name or phone" aria-label="Find customer" />
      <ul className="ui-list">
        {rows.map(({ c, r }) => (
          <li key={c.id}>
            <button type="button" className="ui-row rounded-xl" onClick={() => { onClose(); navigate(`/demo/c/${c.id}?fill=${formId}`); }}>
              <span className="ui-avatar" style={{ width: '2.25rem', height: '2.25rem', fontSize: 13 }} aria-hidden>{initials(c.name)}</span>
              <span className="flex-1 min-w-0"><span className="block text-[14px] font-semibold truncate">{c.name}</span><span className="block text-[12px] ui-muted">{c.phone}</span></span>
              <span className={`text-[12px] font-semibold ${r.missing.length ? 'ui-muted' : 'ui-ok'}`}>{r.missing.length ? `${r.missing.length} missing` : 'Ready'}</span>
            </button>
          </li>
        ))}
      </ul>
    </Dialog>
  );
}
