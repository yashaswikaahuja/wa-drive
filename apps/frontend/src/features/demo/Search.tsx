/**
 * One search for the whole app (top bar, Ctrl+K or "/"): customers by name, WhatsApp chats by
 * WhatsApp name, phone digits, forms and tools. Arrow keys move, Enter opens.
 */
import { useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import * as D from '@radix-ui/react-dialog';
import { ChatCircle, FileText, MagnifyingGlass, Wrench } from '@phosphor-icons/react';
import { FORMS } from './data';
import { initials, phoneLabel } from './model';
import { useDemo } from './store';

const TOOLS = [
  { label: 'Photo Editor (passport photo)', to: '/demo/tools?tool=photo' },
  { label: 'Print Doc (xerox, print)', to: '/demo/tools?tool=print' },
  { label: 'Aadhaar print', to: '/demo/tools?tool=aadhaar' },
  { label: 'Scan to PDF', to: '/demo/tools?tool=scan' },
  { label: 'PDF Tool (compress, merge)', to: '/demo/tools?tool=pdf' },
  { label: 'Files', to: '/demo/files' },
];

type Hit = { key: string; kind: 'person' | 'chat' | 'form' | 'tool'; label: string; sub: string; to: string };

export function SearchDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
  const persons = useDemo((s) => s.persons);
  const senders = useDemo((s) => s.senders);
  const navigate = useNavigate();
  const [q, setQ] = useState('');
  const [active, setActive] = useState(0);
  useEffect(() => { if (open) { setQ(''); setActive(0); } }, [open]);

  const results = useMemo<Hit[]>(() => {
    const t = q.trim().toLowerCase();
    const digits = t.replace(/\D/g, '');
    const byPhone = (ph: string) => digits.length >= 3 && ph.replace(/\D/g, '').includes(digits);
    const people: Hit[] = persons.filter((p) => !t || p.name.toLowerCase().includes(t) || byPhone(p.phone)).slice(0, t ? 6 : 4)
      .map((p) => ({ key: p.id, kind: 'person', label: p.name, sub: `${p.phone} · ${p.relation}`, to: `/demo/c/${p.id}` }));
    const chats: Hit[] = t ? senders.filter((s) => !phoneLabel(s.phone, persons, senders).named && (s.waName.toLowerCase().includes(t) || byPhone(s.phone))).slice(0, 4)
      .map((s) => ({ key: s.phone, kind: 'chat', label: phoneLabel(s.phone, persons, senders).title, sub: `WhatsApp · ${s.waName} · not named yet`, to: `/demo/wa/${encodeURIComponent(s.phone)}` })) : [];
    const forms: Hit[] = FORMS.filter((f) => t && `${f.short} ${f.name} ${f.portal}`.toLowerCase().includes(t)).slice(0, 5)
      .map((f) => ({ key: f.id, kind: 'form', label: f.short, sub: f.name, to: `/demo/forms?form=${f.id}` }));
    const tools: Hit[] = TOOLS.filter((x) => t && x.label.toLowerCase().includes(t)).map((x) => ({ key: x.to, kind: 'tool', label: x.label, sub: 'Tool', to: x.to }));
    return [...people, ...chats, ...forms, ...tools];
  }, [q, persons, senders]);

  const go = (to: string) => { onClose(); navigate(to); };

  return (
    <D.Root open={open} onOpenChange={(o) => { if (!o) onClose(); }}>
      <D.Portal>
        <D.Overlay className="ui-overlay" />
        <D.Content className="ui-dialog wide ui-search" aria-describedby={undefined}>
          <D.Title className="sr-only">Search</D.Title>
          <div className="relative p-3 border-b" style={{ borderColor: 'hsl(var(--pt-border))' }}>
            <MagnifyingGlass size={18} className="absolute left-6 top-1/2 -translate-y-1/2 ui-muted" aria-hidden />
            <input autoFocus value={q} onChange={(e) => { setQ(e.target.value); setActive(0); }}
              onKeyDown={(e) => {
                if (e.key === 'ArrowDown') { e.preventDefault(); setActive((a) => Math.min(a + 1, results.length - 1)); }
                if (e.key === 'ArrowUp') { e.preventDefault(); setActive((a) => Math.max(a - 1, 0)); }
                if (e.key === 'Enter' && results[active]) go(results[active].to);
              }}
              placeholder="Name, phone, WhatsApp name, form or tool" className="ui-input" style={{ paddingLeft: '2.5rem' }}
              role="combobox" aria-expanded aria-controls="demo-search-results" aria-activedescendant={results[active] ? `sr-${active}` : undefined} />
          </div>
          <ul id="demo-search-results" role="listbox" className="overflow-y-auto p-2" aria-label="Results">
            {!q.trim() && <li className="ui-eyebrow px-3 pt-1 pb-2">Customers</li>}
            {results.length === 0 && <li className="px-3 py-6 text-center text-[14px] ui-muted">Nothing found for "{q}"</li>}
            {results.map((r, i) => (
              <li key={r.kind + r.key} id={`sr-${i}`} role="option" aria-selected={i === active}>
                <button type="button" className="ui-row rounded-xl" style={{ minHeight: '3.25rem', background: i === active ? 'hsl(var(--pt-secondary))' : undefined }}
                  onMouseEnter={() => setActive(i)} onClick={() => go(r.to)}>
                  <span className="ui-avatar" style={{ width: '2.25rem', height: '2.25rem', fontSize: 13 }} aria-hidden>
                    {r.kind === 'person' ? initials(r.label) : r.kind === 'chat' ? <ChatCircle size={18} /> : r.kind === 'form' ? <FileText size={18} /> : <Wrench size={18} />}
                  </span>
                  <span className="flex-1 min-w-0"><span className="block text-[14px] font-semibold truncate">{r.label}</span><span className="block text-[12px] ui-muted truncate">{r.sub}</span></span>
                </button>
              </li>
            ))}
          </ul>
        </D.Content>
      </D.Portal>
    </D.Root>
  );
}
