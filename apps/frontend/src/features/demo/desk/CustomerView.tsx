/**
 * One customer: header with the next step, then Documents, Details and Fill a form.
 * Below 1280 px these are tabs (?tab=); from 1280 px documents sit left and details / forms right.
 */
import { useEffect } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { ArrowLeft, Camera, FileText, PaperPlaneTilt, Phone } from '@phosphor-icons/react';
import { useIsNarrow } from '../../../shared/useIsNarrow';
import type { Customer } from '../data';
import { initials, statusOf, toRead, useDemo } from '../store';
import { StatusBadge } from '../ui';
import { DocumentsPanel } from './DocumentsPanel';
import { DetailsPanel } from './DetailsPanel';
import { FillFormPanel } from './FillFormPanel';
import { NextStep } from './NextStep';

export type Tab = 'docs' | 'details' | 'fill';

export function CustomerView({ customer: c }: { customer: Customer }) {
  const [params, setParams] = useSearchParams();
  const navigate = useNavigate();
  const wide = !useIsNarrow('(max-width: 1279px)');
  const phone = useIsNarrow('(max-width: 767px)');
  const seen = useDemo((s) => s.seen);
  const toast = useDemo((s) => s.toast);
  const upload = useDemo((s) => s.upload);

  // The "new" mark clears a moment after the operator opens the customer, so it does not vanish under the click.
  useEffect(() => { const t = setTimeout(() => seen(c.id), 2500); return () => clearTimeout(t); }, [c.id, seen]);

  const raw = params.get('tab') as Tab | null;
  const tab: Tab = raw === 'details' || raw === 'fill' ? raw : wide ? 'details' : 'docs';
  const setTab = (t: Tab, extra: Record<string, string> = {}) => {
    const next = new URLSearchParams(params);
    next.set('tab', t);
    Object.entries(extra).forEach(([k, v]) => next.set(k, v));
    setParams(next, { replace: true });
  };
  const pending = toRead(c).length;
  const filled = Object.keys(c.details).length;
  const ask = () => toast(`Asked ${c.name.split(' ')[0]} on WhatsApp to send documents`);

  const tabs = (only?: Tab[]) => (
    <div className="ui-tabs px-4" role="tablist" aria-label="Customer">
      {([['docs', 'Documents', c.docs.length, pending > 0], ['details', 'Details', filled, false], ['fill', 'Fill a form', 0, false]] as const)
        .filter(([t]) => !only || only.includes(t))
        .map(([t, label, n, hot]) => (
          <button key={t} type="button" role="tab" aria-selected={tab === t} className="ui-tab" onClick={() => setTab(t)}>
            {label}{n > 0 && <span className={`n ${hot ? 'hot' : ''}`}>{n}</span>}
          </button>
        ))}
    </div>
  );

  const docs = <DocumentsPanel customer={c} />;
  const details = <DetailsPanel customer={c} focusKey={params.get('field')} />;
  const fill = <FillFormPanel customer={c} formId={params.get('form')} onPickForm={(id) => setTab('fill', { form: id })} onFix={(key) => setTab('details', { field: key })} />;

  return (
    <article className="cust" aria-labelledby="cust-name">
      <div className="cust-head">
        <div className="flex items-center gap-3 px-4 py-3">
          {phone && <button type="button" className="ui-icon -ml-2" onClick={() => navigate('/demo')} aria-label="Back to the desk"><ArrowLeft size={20} /></button>}
          <span className="ui-avatar lg" aria-hidden>{initials(c.name)}</span>
          <div className="flex-1 min-w-0">
            <h2 id="cust-name" className="ui-title text-[20px] leading-tight truncate">{c.name}</h2>
            <p className="text-[13px] ui-muted flex items-center gap-2 flex-wrap">
              <span className="inline-flex items-center gap-1"><Phone size={13} aria-hidden />{c.phone}</span>
              <StatusBadge status={statusOf(c)} />
            </p>
          </div>
          <div className="hidden md:flex items-center gap-2">
            <button type="button" className="ui-btn sm" onClick={ask}><PaperPlaneTilt size={15} aria-hidden /> Ask for documents</button>
            <button type="button" className="ui-btn sm" onClick={() => { upload(c.id); toast('Added 1 document from this computer'); }}><Camera size={15} aria-hidden /> Upload</button>
          </div>
        </div>
        {c.note && <p className="px-4 pb-2 -mt-1 text-[13px]"><span className="ui-muted">Note:</span> {c.note}</p>}
        <NextStep customer={c} onGo={setTab} />
        {!wide && tabs()}
      </div>

      {wide ? (
        <div className="cust-cols">
          <div className="p-4">{docs}</div>
          <div className="cust-side">
            {tabs(['details', 'fill'])}
            <div className="p-4">{tab === 'fill' ? fill : details}</div>
          </div>
        </div>
      ) : (
        <div className="p-4 pb-8" role="tabpanel">{tab === 'docs' ? docs : tab === 'details' ? details : fill}</div>
      )}

      {phone && (
        <div className="cust-actionbar">
          <button type="button" className="ui-btn wa" onClick={ask}><PaperPlaneTilt size={16} aria-hidden /> Ask</button>
          <button type="button" className="ui-btn" onClick={() => { upload(c.id); setTab('docs'); toast('Added 1 photo from the camera'); }}><Camera size={16} aria-hidden /> Upload</button>
          <button type="button" className="ui-btn primary" onClick={() => setTab('fill')}><FileText size={16} aria-hidden /> Fill</button>
        </div>
      )}
    </article>
  );
}
