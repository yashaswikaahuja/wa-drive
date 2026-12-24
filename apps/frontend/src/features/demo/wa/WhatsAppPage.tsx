/**
 * WhatsApp: every phone that sent files, newest first, with the saved name when the cafe knows the
 * person (else the WhatsApp name or the number). Filters: All, New, Not named, To sort.
 * From 768 px the list and the open chat sit side by side; on phones they are separate screens.
 */
import { useMemo, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { MagnifyingGlass } from '@phosphor-icons/react';
import { useIsNarrow } from '../../../shared/useIsNarrow';
import { ago, chatSummary, files, phoneLabel } from '../model';
import { useDemo } from '../store';
import { ChatView } from './ChatView';

type Filter = 'all' | 'new' | 'unnamed' | 'sort';
const FILTERS: [Filter, string][] = [['all', 'All'], ['new', 'New'], ['unnamed', 'Not named'], ['sort', 'To sort']];

export default function WhatsAppPage() {
  const { phone: raw } = useParams<{ phone?: string }>();
  const phone = raw ? decodeURIComponent(raw) : null;
  const navigate = useNavigate();
  const narrow = useIsNarrow('(max-width: 767px)');
  const senders = useDemo((s) => s.senders);
  const persons = useDemo((s) => s.persons);
  const docs = useDemo((s) => s.docs);
  const [q, setQ] = useState('');
  const [filter, setFilter] = useState<Filter>('all');

  const rows = useMemo(() => senders.map((s) => ({ s, sum: chatSummary(docs, s.phone), label: phoneLabel(s.phone, persons, senders) }))
    .sort((a, b) => b.sum.last - a.sum.last), [senders, docs, persons]);
  const count = (f: Filter) => rows.filter((r) => match(r, f)).length;
  const t = q.trim().toLowerCase();
  const digits = t.replace(/\D/g, '');
  const shown = rows.filter((r) => match(r, filter) && (!t || r.label.title.toLowerCase().includes(t) || r.s.waName.toLowerCase().includes(t) || (digits.length >= 3 && r.s.phone.replace(/\D/g, '').includes(digits))));

  const list = (
    <section className="wa-list" aria-label="WhatsApp chats">
      <div className="wa-listhead">
        <h1 className="ui-title text-[22px]">WhatsApp</h1>
        <div className="relative mt-2">
          <MagnifyingGlass size={16} className="absolute left-3 top-1/2 -translate-y-1/2 ui-muted" aria-hidden />
          <input className="ui-input" style={{ paddingLeft: '2.2rem' }} value={q} onChange={(e) => setQ(e.target.value)} placeholder="Name, WhatsApp name or phone" aria-label="Search chats" />
        </div>
        <div className="ui-chips mt-2" role="group" aria-label="Show">
          {FILTERS.map(([f, label]) => <button key={f} type="button" className="ui-chip" aria-pressed={filter === f} onClick={() => setFilter(f)}>{label} <span className="n">{count(f)}</span></button>)}
        </div>
      </div>
      <ul className="ui-list">
        {shown.map(({ s, sum, label }) => (
          <li key={s.phone}>
            <button type="button" className="ui-row" aria-current={phone === s.phone ? 'true' : undefined} onClick={() => navigate(`/demo/wa/${encodeURIComponent(s.phone)}`)}>
              <span className="ui-avatar" style={{ background: `hsl(${s.hue} 45% 45% / 0.18)`, color: `hsl(${s.hue} 45% 38%)` }} aria-hidden>{label.named ? label.title[0] : (s.waName.trim()[0] || '#')}</span>
              <span className="flex-1 min-w-0">
                <span className="flex items-center gap-1.5">
                  <span className="text-[15px] font-semibold truncate">{label.title}</span>
                  {label.family > 1 && <span className="ui-badge muted">+{label.family - 1}</span>}
                </span>
                <span className="block text-[12.5px] ui-muted truncate">
                  {label.named ? `WhatsApp: ${s.waName}` : s.phone} · {files(sum.total)}
                </span>
                <span className="flex gap-1.5 mt-1">
                  {!label.named && <span className="ui-badge details">Not named</span>}
                  {sum.toSort > 0 && label.named && <span className="ui-badge details">{sum.toSort} to sort</span>}
                </span>
              </span>
              <span className="flex flex-col items-end gap-1 shrink-0">
                <span className="text-[11.5px] ui-muted">{ago(sum.last)}</span>
                {sum.unseen > 0 && <span className="wa-unread" aria-label={`${sum.unseen} new`}>{sum.unseen}</span>}
              </span>
            </button>
          </li>
        ))}
        {shown.length === 0 && <li className="p-6 text-center text-[14px] ui-muted">No chat matches.</li>}
      </ul>
    </section>
  );

  if (narrow) return phone ? <ChatView key={phone} phone={phone} onBack={() => navigate('/demo/wa')} /> : list;
  return (
    <div className="wa-split">
      {list}
      <div className="min-w-0 min-h-0">
        {phone ? <ChatView key={phone} phone={phone} /> : (
          <div className="h-full grid place-items-center p-8 text-center ui-muted text-[14px]">Open a chat to see its files.</div>
        )}
      </div>
    </div>
  );
}

function match(r: { sum: ReturnType<typeof chatSummary>; label: ReturnType<typeof phoneLabel> }, f: Filter) {
  if (f === 'new') return r.sum.unseen > 0;
  if (f === 'unnamed') return !r.label.named;
  if (f === 'sort') return r.label.named && r.sum.toSort > 0;
  return true;
}
