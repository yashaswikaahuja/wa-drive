/**
 * One search for the whole app (top bar, or Ctrl+K / "/"): customers by name or phone digits,
 * forms, and tools. Arrow keys move, Enter opens.
 */
import { useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import * as D from '@radix-ui/react-dialog';
import { FileText, MagnifyingGlass, Wrench } from '@phosphor-icons/react';
import { FORMS } from './data';
import { initials, statusOf, useDemo } from './store';
import { StatusBadge } from './ui';

const TOOLS = [
  { label: 'Passport photo', to: '/demo/tools?tool=photo' },
  { label: 'Print a document', to: '/demo/tools?tool=print' },
  { label: 'PDF tools', to: '/demo/tools?tool=pdf' },
  { label: 'All files', to: '/demo/files' },
];

export function SearchDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
  const customers = useDemo((s) => s.customers);
  const navigate = useNavigate();
  const [q, setQ] = useState('');
  const [active, setActive] = useState(0);
  useEffect(() => { if (open) { setQ(''); setActive(0); } }, [open]);

  const results = useMemo(() => {
    const t = q.trim().toLowerCase();
    const digits = t.replace(/\D/g, '');
    const people = customers
      .filter((c) => !t || c.name.toLowerCase().includes(t) || (digits.length >= 3 && c.phone.replace(/\D/g, '').includes(digits)))
      .slice(0, t ? 6 : 4)
      .map((c) => ({ kind: 'customer' as const, id: c.id, label: c.name, sub: c.phone, to: `/demo/c/${c.id}`, c }));
    const forms = FORMS.filter((f) => t && (f.short.toLowerCase().includes(t) || f.name.toLowerCase().includes(t) || f.portal.toLowerCase().includes(t)))
      .slice(0, 5).map((f) => ({ kind: 'form' as const, id: f.id, label: f.short, sub: f.name, to: `/demo/forms?form=${f.id}`, c: null }));
    const tools = TOOLS.filter((x) => t && x.label.toLowerCase().includes(t)).map((x) => ({ kind: 'tool' as const, id: x.to, label: x.label, sub: 'Tool', to: x.to, c: null }));
    return [...people, ...forms, ...tools];
  }, [q, customers]);

  const go = (to: string) => { onClose(); navigate(to); };

  return (
    <D.Root open={open} onOpenChange={(o) => { if (!o) onClose(); }}>
      <D.Portal>
        <D.Overlay className="ui-overlay" />
        <D.Content className="ui-dialog wide" aria-describedby={undefined} style={{ top: '6vh', bottom: 'auto', borderRadius: '1rem' }}>
          <D.Title className="sr-only">Search</D.Title>
          <div className="relative p-3 border-b" style={{ borderColor: 'hsl(var(--pt-border))' }}>
            <MagnifyingGlass size={18} className="absolute left-6 top-1/2 -translate-y-1/2 ui-muted" aria-hidden />
            <input
              autoFocus value={q} onChange={(e) => { setQ(e.target.value); setActive(0); }}
              onKeyDown={(e) => {
                if (e.key === 'ArrowDown') { e.preventDefault(); setActive((a) => Math.min(a + 1, results.length - 1)); }
                if (e.key === 'ArrowUp') { e.preventDefault(); setActive((a) => Math.max(a - 1, 0)); }
                if (e.key === 'Enter' && results[active]) go(results[active].to);
              }}
              placeholder="Customer name, phone or form" className="ui-input" style={{ paddingLeft: '2.5rem' }}
              role="combobox" aria-expanded aria-controls="demo-search-results" aria-activedescendant={results[active] ? `sr-${active}` : undefined}
            />
          </div>
          <ul id="demo-search-results" role="listbox" className="overflow-y-auto p-2" aria-label="Results">
            {!q.trim() && <li className="ui-eyebrow px-3 pt-1 pb-2">Recent customers</li>}
            {results.length === 0 && <li className="px-3 py-6 text-center text-[14px] ui-muted">Nothing found for "{q}"</li>}
            {results.map((r, i) => (
              <li key={r.kind + r.id} id={`sr-${i}`} role="option" aria-selected={i === active}>
                <button type="button" className="ui-row rounded-xl" style={{ minHeight: '3.25rem', background: i === active ? 'hsl(var(--pt-secondary))' : undefined }}
                  onMouseEnter={() => setActive(i)} onClick={() => go(r.to)}>
                  {r.kind === 'customer' ? <span className="ui-avatar" style={{ width: '2.25rem', height: '2.25rem', fontSize: 13 }}>{initials(r.label)}</span>
                    : <span className="ui-avatar" style={{ width: '2.25rem', height: '2.25rem' }}>{r.kind === 'form' ? <FileText size={18} /> : <Wrench size={18} />}</span>}
                  <span className="flex-1 min-w-0">
                    <span className="block text-[14px] font-semibold truncate">{r.label}</span>
                    <span className="block text-[12px] ui-muted truncate">{r.sub}</span>
                  </span>
                  {r.c && <StatusBadge status={statusOf(r.c)} />}
                </button>
              </li>
            ))}
          </ul>
        </D.Content>
      </D.Portal>
    </D.Root>
  );
}
