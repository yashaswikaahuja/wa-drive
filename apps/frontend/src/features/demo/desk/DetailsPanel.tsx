/**
 * Saved details, by section. Only filled values show; "Add N more" opens the empty ones.
 * Tap a value to change it (Enter or Save keeps it, Esc or Cancel drops it).
 */
import { useEffect, useRef, useState } from 'react';
import { Copy, PencilSimple } from '@phosphor-icons/react';
import { FIELDS, SECTIONS, type Customer, type FieldDef } from '../data';
import { useDemo } from '../store';

export function DetailsPanel({ customer: c, focusKey }: { customer: Customer; focusKey: string | null }) {
  const [editing, setEditing] = useState<string | null>(focusKey);
  const [openSections, setOpen] = useState<string[]>([]);
  useEffect(() => {
    if (!focusKey) return;
    setEditing(focusKey);
    const sec = FIELDS.find((f) => f.key === focusKey)?.section;
    if (sec) setOpen((o) => (o.includes(sec) ? o : [...o, sec]));
  }, [focusKey]);

  const total = Object.keys(c.details).length;
  return (
    <section aria-label="Details" className="space-y-5">
      {total === 0 && (
        <p className="text-[14px] ui-muted">No details saved yet. Read the documents, or add details by hand below.</p>
      )}
      {SECTIONS.map((s) => {
        const fields = FIELDS.filter((f) => f.section === s);
        const filled = fields.filter((f) => c.details[f.key]);
        const empty = fields.filter((f) => !c.details[f.key]);
        const showEmpty = openSections.includes(s);
        const list = showEmpty ? fields : filled;
        return (
          <div key={s}>
            <div className="flex items-center justify-between gap-2 mb-1">
              <h3 className="ui-eyebrow">{s} <span className="normal-case tracking-normal font-medium">· {filled.length} of {fields.length}</span></h3>
              {empty.length > 0 && (
                <button type="button" className="text-[13px] font-semibold ui-accent" onClick={() => setOpen(showEmpty ? openSections.filter((x) => x !== s) : [...openSections, s])}>
                  {showEmpty ? 'Hide empty' : `Add ${empty.length} more`}
                </button>
              )}
            </div>
            {list.length > 0 && (
              <div className="fields">
                {list.map((f) => <Field key={f.key} c={c} f={f} editing={editing === f.key} onEdit={(on) => setEditing(on ? f.key : null)} />)}
              </div>
            )}
          </div>
        );
      })}
    </section>
  );
}

function Field({ c, f, editing, onEdit }: { c: Customer; f: FieldDef; editing: boolean; onEdit: (on: boolean) => void }) {
  const setDetail = useDemo((s) => s.setDetail);
  const toast = useDemo((s) => s.toast);
  const value = c.details[f.key] || '';
  const [draft, setDraft] = useState(value);
  const ref = useRef<HTMLInputElement>(null);
  useEffect(() => { if (editing) { setDraft(value); setTimeout(() => { ref.current?.focus(); ref.current?.scrollIntoView({ block: 'center', behavior: 'smooth' }); }, 30); } }, [editing]); // eslint-disable-line react-hooks/exhaustive-deps

  if (editing) {
    const save = () => { setDetail(c.id, f.key, draft); onEdit(false); if (draft.trim() !== value) toast(`${f.label} saved`); };
    return (
      <div className="field" style={{ gridColumn: '1 / -1', background: 'hsl(var(--pt-secondary) / 0.6)' }}>
        <label className="field-label" htmlFor={`f-${f.key}`}>{f.label}</label>
        <input id={`f-${f.key}`} ref={ref} className="ui-input mt-1" value={draft} onChange={(e) => setDraft(e.target.value)}
          onKeyDown={(e) => { if (e.key === 'Enter') save(); if (e.key === 'Escape') onEdit(false); }} />
        <div className="flex gap-2 mt-2 justify-end">
          <button type="button" className="ui-btn sm" onClick={() => onEdit(false)}>Cancel</button>
          <button type="button" className="ui-btn sm primary" onClick={save}>Save</button>
        </div>
      </div>
    );
  }
  return (
    <div className="group relative">
      <button type="button" className="field w-full" onClick={() => onEdit(true)} aria-label={`${f.label}: ${value || 'empty'}. Change`}>
        <span className="field-label">{f.label}</span>
        {value ? <span className="field-value">{value}</span> : <span className="field-value ui-muted inline-flex items-center gap-1" style={{ fontWeight: 500 }}><PencilSimple size={13} aria-hidden /> Add</span>}
      </button>
      {value && (
        <button type="button" className="absolute right-0 top-1 ui-icon opacity-100 md:opacity-0 group-hover:opacity-100 focus:opacity-100" style={{ width: '2rem', height: '2rem' }}
          aria-label={`Copy ${f.label}`} onClick={() => { void navigator.clipboard?.writeText(value).catch(() => {}); toast(`${f.label} copied`); }}>
          <Copy size={14} />
        </button>
      )}
    </div>
  );
}
