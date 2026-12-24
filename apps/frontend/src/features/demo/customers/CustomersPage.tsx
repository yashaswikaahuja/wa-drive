/**
 * Customers: every saved person, grouped by phone (family), searchable by name or phone digits.
 * Walk-ins without WhatsApp live here too. From 1024 px the list and the person sit side by side.
 */
import { useEffect, useMemo, useState } from 'react';
import { useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { MagnifyingGlass, Plus } from '@phosphor-icons/react';
import { useIsNarrow } from '../../../shared/useIsNarrow';
import { ago, initials, isReady } from '../model';
import { useDemo } from '../store';
import { PersonPicker } from '../shared/PersonPicker';
import { CustomerView } from './CustomerView';

export default function CustomersPage() {
  const { id } = useParams<{ id?: string }>();
  const navigate = useNavigate();
  const narrow = useIsNarrow('(max-width: 1023px)');
  const persons = useDemo((s) => s.persons);
  const docs = useDemo((s) => s.docs);
  const [q, setQ] = useState('');
  const [newPhone, setNewPhone] = useState('');
  const [creating, setCreating] = useState<string | null>(null);
  const person = persons.find((p) => p.id === id);
  const [params, setParams] = useSearchParams();
  // Today's "New customer" walk-in button lands here with ?new=1.
  useEffect(() => { if (params.get('new')) { setNewPhone(' '); setParams({}, { replace: true }); } }, [params, setParams]);

  const rows = useMemo(() => persons.map((p) => ({ p, last: Math.max(0, ...docs.filter((d) => d.personId === p.id).map((d) => d.at)) })).sort((a, b) => b.last - a.last), [persons, docs]);
  const t = q.trim().toLowerCase();
  const digits = t.replace(/\D/g, '');
  const shown = rows.filter(({ p }) => !t || p.name.toLowerCase().includes(t) || (digits.length >= 3 && p.phone.replace(/\D/g, '').includes(digits)));
  useEffect(() => { if (!narrow && !id && rows[0] && !params.get('new')) navigate(`/demo/c/${rows[0].p.id}`, { replace: true }); }, [narrow, id, rows, navigate]);

  const list = (
    <section className="wa-list" aria-label="Customers">
      <div className="wa-listhead">
        <div className="flex items-center justify-between gap-2">
          <h1 className="ui-title text-[22px]">Customers</h1>
          <button type="button" className="ui-btn sm primary" onClick={() => setNewPhone(' ')}><Plus size={14} aria-hidden /> New</button>
        </div>
        <p className="text-[12.5px] ui-muted">{persons.length} people · {new Set(persons.map((p) => p.phone)).size} phones</p>
        <div className="relative mt-2">
          <MagnifyingGlass size={16} className="absolute left-3 top-1/2 -translate-y-1/2 ui-muted" aria-hidden />
          <input className="ui-input" style={{ paddingLeft: '2.2rem' }} value={q} onChange={(e) => setQ(e.target.value)} placeholder="Name or phone" aria-label="Search customers" />
        </div>
      </div>
      <ul className="ui-list">
        {shown.map(({ p, last }) => (
          <li key={p.id}>
            <button type="button" className="ui-row" aria-current={id === p.id ? 'true' : undefined} onClick={() => navigate(`/demo/c/${p.id}`)}>
              <span className="ui-avatar" aria-hidden>{initials(p.name)}</span>
              <span className="flex-1 min-w-0">
                <span className="block text-[15px] font-semibold truncate">{p.name}</span>
                <span className="block text-[12.5px] ui-muted truncate">{p.phone}{p.relation !== 'Self' ? ` · ${p.relation}` : ''}{last ? ` · ${ago(last)}` : ''}</span>
              </span>
              {isReady(p, docs) && <span className="ui-badge ready">Ready</span>}
              {p.conflicts.length > 0 && <span className="ui-badge details">Check</span>}
            </button>
          </li>
        ))}
      </ul>
    </section>
  );

  const dialogs = (
    <>
      {newPhone && (
        <div className="ui-overlay" onClick={() => setNewPhone('')}>
          <form className="ui-dialog p-5 space-y-3" onClick={(e) => e.stopPropagation()} onSubmit={(e) => { e.preventDefault(); const d = newPhone.replace(/\D/g, ''); if (d.length === 10) { setCreating(`+91 ${d.slice(0, 5)} ${d.slice(5)}`); setNewPhone(''); } }}>
            <h2 className="ui-title text-[18px]">New customer</h2>
            <p className="text-[13px] ui-muted">Walk-in or WhatsApp: start with their mobile number.</p>
            <input className="ui-input" autoFocus inputMode="numeric" placeholder="10-digit mobile" value={newPhone.trim()} onChange={(e) => setNewPhone(e.target.value || ' ')} aria-label="Mobile number" />
            <div className="flex justify-end gap-2"><button type="button" className="ui-btn" onClick={() => setNewPhone('')}>Cancel</button><button type="submit" className="ui-btn primary">Next</button></div>
          </form>
        </div>
      )}
      <PersonPicker open={!!creating} phone={creating || ''} title="Who is the customer?" onClose={() => setCreating(null)}
        onPick={(pid) => { setCreating(null); if (pid) navigate(`/demo/c/${pid}`); }} />
    </>
  );

  if (narrow) return <>{person ? <CustomerView key={person.id} person={person} phoneLayout onBack={() => navigate('/demo/c')} /> : list}{dialogs}</>;
  return (
    <div className="wa-split">
      {list}
      <div className="min-w-0 min-h-0 overflow-y-auto">{person && <CustomerView key={person.id} person={person} phoneLayout={false} />}</div>
      {dialogs}
    </div>
  );
}
