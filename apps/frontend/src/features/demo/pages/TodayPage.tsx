/**
 * Today: what came in on WhatsApp, what still needs sorting, who is ready to fill, and one-tap
 * walk-in jobs (photo, print, Aadhaar, scan, PDF) that need no saved customer.
 */
import { useMemo } from 'react';
import { Link } from 'react-router-dom';
import { ArrowRight, Camera, FilePdf, IdentificationCard, Printer, Scan, UserPlus } from '@phosphor-icons/react';
import { ago, bestForms, chatSummary, files, initials, isReady, phoneLabel } from '../model';
import { useDemo } from '../store';

const WALK_IN = [
  { label: 'Passport photo', hi: 'फोटो', to: '/demo/tools?tool=photo', icon: Camera },
  { label: 'Print / Xerox', hi: 'प्रिंट', to: '/demo/tools?tool=print', icon: Printer },
  { label: 'Aadhaar print', hi: 'आधार', to: '/demo/tools?tool=aadhaar', icon: IdentificationCard },
  { label: 'Scan to PDF', hi: 'स्कैन', to: '/demo/tools?tool=scan', icon: Scan },
  { label: 'Compress PDF', hi: 'पीडीएफ', to: '/demo/tools?tool=pdf', icon: FilePdf },
  { label: 'New customer', hi: 'ग्राहक', to: '/demo/c?new=1', icon: UserPlus },
];

export default function TodayPage() {
  const senders = useDemo((s) => s.senders);
  const persons = useDemo((s) => s.persons);
  const docs = useDemo((s) => s.docs);
  const chats = useMemo(() => senders.map((s) => ({ s, sum: chatSummary(docs, s.phone), label: phoneLabel(s.phone, persons, senders) })).sort((a, b) => b.sum.last - a.sum.last), [senders, docs, persons]);
  const fresh = chats.filter((c) => c.sum.unseen > 0);
  const unnamed = chats.filter((c) => !c.label.named);
  const toSort = docs.filter((d) => d.kind === 'unknown' || !d.personId).length;
  const ready = persons.filter((p) => isReady(p, docs));
  const today = new Date().toLocaleDateString('en-IN', { weekday: 'long', day: 'numeric', month: 'long' });

  return (
    <div className="ui-page space-y-5">
      <header>
        <h1 className="ui-title text-[26px]">Today</h1>
        <p className="text-[13px] ui-muted">{today}</p>
      </header>

      <div className="grid gap-3 grid-cols-2 lg:grid-cols-4">
        <Stat to="/demo/wa" n={fresh.length} label="sent new files" tone="new" />
        <Stat to="/demo/wa" n={unnamed.length} label="senders not named" tone="details" />
        <Stat to="/demo/wa" n={toSort} label="files to sort" tone="details" />
        <Stat to="/demo/c" n={ready.length} label="ready to fill" tone="ready" />
      </div>

      <section aria-labelledby="walkin">
        <h2 id="walkin" className="ui-eyebrow mb-2">Walk-in jobs</h2>
        <ul className="grid gap-2 grid-cols-2 sm:grid-cols-3 lg:grid-cols-6">
          {WALK_IN.map((w) => (
            <li key={w.label}>
              <Link to={w.to} className="ui-card flex flex-row sm:flex-col items-center sm:items-start gap-2 p-3 h-full hover:border-[hsl(var(--ink)/0.25)]">
                <span className="ui-avatar" style={{ width: '2.25rem', height: '2.25rem' }} aria-hidden><w.icon size={18} /></span>
                <span><span className="block text-[14px] font-semibold">{w.label}</span><span className="block text-[12px] ui-muted">{w.hi}</span></span>
              </Link>
            </li>
          ))}
        </ul>
      </section>

      <div className="grid gap-4 lg:grid-cols-2 items-start">
        <section className="ui-card overflow-hidden" aria-labelledby="t-new">
          <div className="flex items-center justify-between px-4 pt-3 pb-2"><h2 id="t-new" className="text-[15px] font-semibold">New on WhatsApp</h2><Link to="/demo/wa" className="text-[13px] font-semibold ui-accent">All chats</Link></div>
          <ul className="ui-list">
            {(fresh.length ? fresh : chats.slice(0, 4)).slice(0, 6).map(({ s, sum, label }) => (
              <li key={s.phone}>
                <Link to={`/demo/wa/${encodeURIComponent(s.phone)}`} className="ui-row">
                  <span className="ui-avatar" style={{ background: `hsl(${s.hue} 45% 45% / 0.18)`, color: `hsl(${s.hue} 45% 38%)` }} aria-hidden>{label.named ? initials(label.title) : (s.waName.trim()[0] || '#')}</span>
                  <span className="flex-1 min-w-0">
                    <span className="block text-[15px] font-semibold truncate">{label.title}</span>
                    <span className="block text-[12.5px] ui-muted truncate">{sum.unseen ? `${sum.unseen} new ${sum.unseen === 1 ? 'file' : 'files'}` : files(sum.total)} · {ago(sum.last)}</span>
                  </span>
                  <span className={`ui-badge ${label.named ? 'muted' : 'details'}`}>{label.named ? (sum.toSort ? `${sum.toSort} to sort` : 'Sorted') : 'Name sender'}</span>
                </Link>
              </li>
            ))}
          </ul>
        </section>
        <section className="ui-card overflow-hidden" aria-labelledby="t-ready">
          <div className="flex items-center justify-between px-4 pt-3 pb-2"><h2 id="t-ready" className="text-[15px] font-semibold">Ready to fill</h2><Link to="/demo/c" className="text-[13px] font-semibold ui-accent">All customers</Link></div>
          <ul className="ui-list">
            {ready.slice(0, 6).map((p) => (
              <li key={p.id}>
                <Link to={`/demo/c/${p.id}`} className="ui-row">
                  <span className="ui-avatar" aria-hidden>{initials(p.name)}</span>
                  <span className="flex-1 min-w-0"><span className="block text-[15px] font-semibold truncate">{p.name}</span><span className="block text-[12.5px] ui-muted truncate">{readyLine(p, docs)}</span></span>
                  <ArrowRight size={16} className="ui-muted" aria-hidden />
                </Link>
              </li>
            ))}
            {ready.length === 0 && <li className="p-5 text-[13px] ui-muted">Read documents into a profile and they show up here.</li>}
          </ul>
        </section>
      </div>
    </div>
  );
}

function Stat({ to, n, label, tone }: { to: string; n: number; label: string; tone: 'new' | 'details' | 'ready' }) {
  return (
    <Link to={to} className="ui-card p-3 hover:border-[hsl(var(--ink)/0.25)]">
      <span className={`block ui-title text-[26px] ${tone === 'ready' ? 'ui-ok' : tone === 'new' ? 'ui-accent' : 'ui-warn'}`}>{n}</span>
      <span className="block text-[13px] ui-muted">{label}</span>
    </Link>
  );
}

function readyLine(p: Parameters<typeof bestForms>[0], docs: Parameters<typeof bestForms>[1]) {
  const b = bestForms(p, docs, 1)[0];
  return `${b.form.short} · ${Math.round((b.have / b.total) * 100)}% of details`;
}
