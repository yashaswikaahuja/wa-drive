/**
 * One person: header, the family on this phone, warnings when documents disagree, "Before filling a
 * form" (missing details, forms closest to ready, last filled), documents and details.
 * Phones get tabs (To do / Documents / Details); wide screens show documents and details side by side.
 */
import { useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { ArrowLeft, ChatCircle, FolderOpen, Plus, ShareNetwork, UploadSimple, Warning } from '@phosphor-icons/react';
import { FORMS, fieldLabel, type Person } from '../data';
import { ago, bestForms, docsOf, familyOf } from '../model';
import { useDemo } from '../store';
import { DocGrid } from '../shared/DocGrid';
import { PersonPicker } from '../shared/PersonPicker';
import { DetailsPanel } from './DetailsPanel';
import { FillDialog } from './FillDialog';

type Tab = 'todo' | 'docs' | 'details';

export function CustomerView({ person: p, phoneLayout, onBack }: { person: Person; phoneLayout: boolean; onBack?: () => void }) {
  const persons = useDemo((s) => s.persons);
  const docs = useDemo((s) => s.docs);
  const senders = useDemo((s) => s.senders);
  const toast = useDemo((s) => s.toast);
  const upload = useDemo((s) => s.upload);
  const navigate = useNavigate();
  const [params, setParams] = useSearchParams();
  const [scope, setScope] = useState<'mine' | 'unsorted' | 'all'>('mine');
  const [adding, setAdding] = useState(false);
  const [tab, setTab] = useState<Tab>('todo');
  const fillForm = params.get('fill');
  const focus = params.get('field');
  const setParam = (k: string, v: string | null) => { const n = new URLSearchParams(params); if (v) n.set(k, v); else n.delete(k); setParams(n, { replace: true }); };

  const family = familyOf(persons, p.phone);
  const phoneDocs = docsOf(docs, p.phone);
  const mine = phoneDocs.filter((d) => d.personId === p.id);
  const unsorted = phoneDocs.filter((d) => !d.personId);
  const scoped = scope === 'mine' ? mine : scope === 'unsorted' ? unsorted : phoneDocs;
  const forms = bestForms(p, docs, 4);
  const missing = forms[0]?.missing || [];
  const hasChat = senders.some((s) => s.phone === p.phone);
  const fix = (key: string) => { setTab('details'); setParam('field', key); };

  const todo = (
    <div className="space-y-4">
      {p.conflicts.length > 0 && (
        <section className="ui-card p-4" style={{ borderColor: 'hsl(var(--marigold) / 0.5)', background: 'hsl(var(--marigold) / 0.06)' }} aria-label="Documents disagree">
          <h3 className="flex items-center gap-2 text-[15px] font-semibold"><Warning size={18} weight="fill" className="ui-accent" aria-hidden /> Documents disagree: check before filling</h3>
          <p className="text-[13px] ui-muted mt-0.5">Portals reject a form when these differ. Confirm the right value with the customer.</p>
          {p.conflicts.map((c) => (
            <div key={c.field} className="mt-2">
              <p className="text-[13px] font-semibold">{fieldLabel(c.field)}</p>
              {c.values.map((v) => <p key={v.from} className="text-[13.5px]"><span className="font-mono">{v.value}</span> <span className="ui-muted">· {v.from}</span></p>)}
            </div>
          ))}
        </section>
      )}
      <section className="ui-card p-4" aria-label="Before filling a form">
        <h3 className="text-[15px] font-semibold">Before filling a form</h3>
        {missing.length > 0 && (
          <div className="mt-2">
            <p className="text-[13px] ui-muted">Missing for {forms[0].form.short}. Tap to add:</p>
            <div className="ui-chips flex-wrap mt-1.5">{missing.slice(0, 6).map((k) => <button key={k} type="button" className="ui-chip" style={{ color: 'hsl(var(--chaos))' }} onClick={() => fix(k)}>{fieldLabel(k)}</button>)}</div>
          </div>
        )}
        <ul className="mt-3">
          {forms.map((r) => (
            <li key={r.form.id} className="flex items-center gap-3 min-h-[3rem]" style={{ borderTop: '1px solid hsl(var(--pt-border) / 0.6)' }}>
              <span className={`ui-badge ${r.missing.length ? 'details' : 'ready'}`}>{Math.round((r.have / r.total) * 100)}%</span>
              <span className="flex-1 min-w-0 text-[14px] font-semibold truncate">{r.form.short}</span>
              <button type="button" className={`ui-btn sm ${r.missing.length ? '' : 'primary'}`} onClick={() => setParam('fill', r.form.id)}>Fill</button>
            </li>
          ))}
        </ul>
        <div className="flex items-center justify-between mt-2 text-[13px]">
          {p.fills[0] ? <span className="ui-muted">Last filled: <b className="ui-ink">{FORMS.find((f) => f.id === p.fills[0].formId)?.short}</b>, {ago(p.fills[0].at)}</span> : <span className="ui-muted">No form filled yet.</span>}
          <Link to="/demo/forms" className="font-semibold ui-accent">Other forms</Link>
        </div>
      </section>
    </div>
  );

  const documents = (
    <section aria-label="Documents">
      <div className="flex items-center justify-between gap-2 mb-3 flex-wrap">
        <div className="ui-chips" role="group" aria-label="Which documents">
          <button type="button" className="ui-chip" aria-pressed={scope === 'mine'} onClick={() => setScope('mine')}>{p.name.split(' ')[0]} <span className="n">{mine.length}</span></button>
          {unsorted.length > 0 && <button type="button" className="ui-chip" aria-pressed={scope === 'unsorted'} onClick={() => setScope('unsorted')}>Unsorted <span className="n">{unsorted.length}</span></button>}
          {family.length > 1 && <button type="button" className="ui-chip" aria-pressed={scope === 'all'} onClick={() => setScope('all')}>Whole family <span className="n">{phoneDocs.length}</span></button>}
        </div>
        <button type="button" className="ui-btn sm" onClick={() => { upload(p.phone, p.id); toast(`Added 1 file for ${p.name.split(' ')[0]}`); }}><UploadSimple size={14} aria-hidden /> Upload</button>
      </div>
      <DocGrid docs={scoped} phone={p.phone} showOwner={scope !== 'mine'} empty="No documents yet. Ask on WhatsApp or upload." />
    </section>
  );
  const details = <section aria-label="Details"><h3 className="ui-eyebrow mb-2">Details</h3><DetailsPanel person={p} focusKey={focus} /></section>;

  return (
    <article className="cust" aria-labelledby="cust-name">
      <header className="cust-head">
        <div className="flex items-center gap-3 px-4 pt-3 pb-2">
          {onBack && <button type="button" className="ui-icon -ml-2" onClick={onBack} aria-label="Back to customers"><ArrowLeft size={20} /></button>}
          <div className="flex-1 min-w-0">
            <h2 id="cust-name" className="ui-title text-[21px] leading-tight truncate">{p.name}</h2>
            <p className="text-[13px] ui-muted">{p.phone} · {p.relation}{family.length > 1 ? ` · ${family.length} people on this phone` : ''}</p>
          </div>
          <div className="chat-actions">
            {hasChat && <Link to={`/demo/wa/${encodeURIComponent(p.phone)}`} className="ui-btn sm wa"><ChatCircle size={15} aria-hidden /> WhatsApp</Link>}
            <Link to={`/demo/files?phone=${encodeURIComponent(p.phone)}`} className="ui-btn sm"><FolderOpen size={15} aria-hidden /> Files</Link>
            <button type="button" className="ui-btn sm" onClick={() => toast('Share code copied. It works for 7 days in another cafe.')}><ShareNetwork size={15} aria-hidden /> Share</button>
          </div>
        </div>
        <div className="ui-chips px-4 pb-3" role="group" aria-label="Family on this phone">
          {family.map((f) => <button key={f.id} type="button" className="ui-chip" aria-pressed={f.id === p.id} onClick={() => navigate(`/demo/c/${f.id}`)}>{f.name} <span className="n">{f.relation}</span></button>)}
          <button type="button" className="ui-chip" onClick={() => setAdding(true)}><Plus size={14} aria-hidden /> Add person</button>
        </div>
        {phoneLayout && (
          <div className="ui-tabs px-4" role="tablist">
            {([['todo', 'To do'], ['docs', 'Documents'], ['details', 'Details']] as [Tab, string][]).map(([t, l]) => <button key={t} type="button" role="tab" aria-selected={tab === t} className="ui-tab" onClick={() => setTab(t)}>{l}</button>)}
          </div>
        )}
      </header>
      {phoneLayout ? (
        <div className="p-4">{tab === 'todo' ? todo : tab === 'docs' ? documents : details}</div>
      ) : (
        <div className="cust-cols">
          <div className="p-4 space-y-5">{todo}{documents}</div>
          <div className="cust-side p-4">{details}</div>
        </div>
      )}
      {phoneLayout && (
        <div className="ui-actionbar">
          {hasChat && <Link to={`/demo/wa/${encodeURIComponent(p.phone)}`} className="ui-btn wa"><ChatCircle size={16} aria-hidden /> WhatsApp</Link>}
          <button type="button" className="ui-btn" onClick={() => { upload(p.phone, p.id); setTab('docs'); toast('Added 1 photo from the camera'); }}><UploadSimple size={16} aria-hidden /> Upload</button>
          <button type="button" className="ui-btn primary" onClick={() => setParam('fill', forms[0].form.id)}>Fill {forms[0]?.form.short}</button>
        </div>
      )}
      <FillDialog person={p} formId={fillForm} onClose={() => setParam('fill', null)} onFix={fix} />
      <PersonPicker open={adding} phone={p.phone} startNew title="Add someone on this phone" onClose={() => setAdding(false)} onPick={(pid) => { setAdding(false); if (pid) navigate(`/demo/c/${pid}`); }} />
    </article>
  );
}
