/**
 * Profile data, grouped as on government forms. A section shows only what is filled; "Show N empty"
 * opens the rest for filling. Sections with nothing in them are listed as buttons under "Add more
 * details", so a new customer is a short page instead of a wall of empty rows.
 */
import { useState } from 'react';
import { Plus } from '@phosphor-icons/react';
import { FieldRow } from './FieldRow';
import { fieldKeyFrom, type SectionView } from './profileModel';

export function ProfileSections({ sections, flat, editing, flash, open, onToggle, onEdit, onDone, onSave, onSaveMany }: {
  sections: SectionView[];
  flat: Record<string, string>;
  editing: string | null;
  flash: string | null;
  /** Section id -> its empty fields are shown. */
  open: Record<string, boolean>;
  onToggle: (id: string) => void;
  onEdit: (key: string) => void;
  onDone: (key: string) => void;
  onSave: (key: string, value: string) => Promise<void>;
  onSaveMany: (fields: Record<string, any>) => Promise<void>;
}) {
  const visible = (s: SectionView) => s.filled > 0 || !!open[s.id] || s.fields.some((f) => f.key === editing);
  const shown = sections.filter(visible);
  const unused = sections.filter((s) => !visible(s));

  return (
    <section aria-labelledby="cx-profile-h" className="space-y-3">
      <h2 id="cx-profile-h" className="hub-eyebrow px-1">Details</h2>
      {shown.map((s) => {
        const showEmpty = !!open[s.id];
        const empty = s.fields.length - s.filled;
        // A field being edited stays on screen even if it is still empty.
        const fields = showEmpty ? s.fields : s.fields.filter((f) => f.value || f.key === editing);
        const bodyId = `cx-sec-${s.id}`;
        return (
          <div key={s.id} className="hub-card overflow-hidden" data-section={s.id}>
            <div className="flex items-center gap-3 px-4 pt-3.5 pb-1">
              <h3 className="flex-1 min-w-0 text-[14px] font-semibold hub-ink truncate">{s.title}</h3>
              {empty > 0 && (
                <button type="button" className="hub-link shrink-0" aria-expanded={showEmpty} aria-controls={bodyId} onClick={() => onToggle(s.id)}>
                  {showEmpty ? 'Hide empty' : `Show ${empty} empty`}
                </button>
              )}
            </div>
            <div id={bodyId} className="cx-fields">
              {fields.map((f) => (
                <FieldRow
                  key={f.key} field={f} flat={flat} editing={editing === f.key} flash={flash === f.key}
                  onEdit={() => onEdit(f.key)} onDone={() => onDone(f.key)}
                  onSave={(v) => onSave(f.key, v)} onSaveMany={onSaveMany}
                />
              ))}
            </div>
          </div>
        );
      })}
      <div className="hub-card p-4">
        <h3 className="text-[14px] font-semibold hub-ink">Add more details</h3>
        <div className="flex flex-wrap gap-2 mt-2.5">
          {unused.map((s) => (
            <button key={s.id} type="button" className="hub-btn" onClick={() => {
              onToggle(s.id);
              // The button leaves with the click; continue at the first field of the new section.
              requestAnimationFrame(() => {
                const sec = document.getElementById(`cx-sec-${s.id}`);
                sec?.querySelector<HTMLElement>('.cx-value')?.focus({ preventScroll: true });
                sec?.parentElement?.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
              });
            }}>
              <Plus size={14} aria-hidden /> {s.title}
            </button>
          ))}
          <AddField onAdd={onSave} />
        </div>
      </div>
    </section>
  );
}

/** A field the schema does not have (a form asked for something new). */
function AddField({ onAdd }: { onAdd: (key: string, value: string) => Promise<void> }) {
  const [adding, setAdding] = useState(false);
  const [name, setName] = useState('');
  const [value, setValue] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const key = fieldKeyFrom(name);
  if (!adding) {
    return <button type="button" className="hub-btn ghost" onClick={() => setAdding(true)}><Plus size={14} aria-hidden /> Other field</button>;
  }
  const save = async () => {
    if (!key || !value.trim()) { setError('Enter a field name and a value.'); return; }
    setBusy(true); setError('');
    try { await onAdd(key, value.trim()); setAdding(false); setName(''); setValue(''); } catch (e: any) { setError(e?.message || 'Not saved.'); } finally { setBusy(false); }
  };
  return (
    <div className="w-full space-y-2 pt-1">
      <div className="grid gap-2 sm:grid-cols-2">
        <input className="hub-input" placeholder="Field name, e.g. Caste certificate no." aria-label="New field name" value={name} onChange={(e) => setName(e.target.value)} autoFocus />
        <input className="hub-input" placeholder="Value" aria-label="New field value" value={value} onChange={(e) => setValue(e.target.value)}
          onKeyDown={(e) => { if (e.key === 'Enter') void save(); if (e.key === 'Escape') setAdding(false); }} />
      </div>
      {error && <p role="alert" className="text-[12px]" style={{ color: 'hsl(var(--chaos))' }}>{error}</p>}
      <div className="flex gap-2">
        <button type="button" className="hub-btn primary" onClick={save} disabled={busy}>{busy ? 'Saving…' : 'Save field'}</button>
        <button type="button" className="hub-btn ghost" onClick={() => { setAdding(false); setError(''); }} disabled={busy}>Cancel</button>
      </div>
    </div>
  );
}
