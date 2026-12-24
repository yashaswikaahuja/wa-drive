/**
 * Profile data, grouped as on government forms. Every field of a section is listed, empty ones
 * included, so the operator can see and fill what a form will ask. Sections with nothing in them
 * (beyond Personal, Identity and Contact) start folded.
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
  open: Record<string, boolean>;
  onToggle: (id: string) => void;
  onEdit: (key: string) => void;
  onDone: (key: string) => void;
  onSave: (key: string, value: string) => Promise<void>;
  onSaveMany: (fields: Record<string, any>) => Promise<void>;
}) {
  return (
    <section aria-labelledby="cx-profile-h" className="space-y-3">
      <h2 id="cx-profile-h" className="cx-eyebrow px-1">Profile details</h2>
      {sections.map((s) => {
        const isOpen = open[s.id] ?? s.openByDefault;
        const bodyId = `cx-sec-${s.id}`;
        return (
          <div key={s.id} className="cx-card overflow-hidden">
            <button type="button" className="cx-section-toggle" aria-expanded={isOpen} aria-controls={bodyId} onClick={() => onToggle(s.id)}>
              <span className="flex-1 min-w-0 text-[14px] font-semibold cx-ink">{s.title}</span>
              <span className={`cx-chip ${s.filled === s.fields.length ? 'ok' : ''}`}>{s.filled} of {s.fields.length}</span>
              <span className="cx-chevron" aria-hidden />
            </button>
            {isOpen && (
              <div id={bodyId}>
                {s.fields.map((f) => (
                  <FieldRow
                    key={f.key} field={f} flat={flat} editing={editing === f.key} flash={flash === f.key}
                    onEdit={() => onEdit(f.key)} onDone={() => onDone(f.key)}
                    onSave={(v) => onSave(f.key, v)} onSaveMany={onSaveMany}
                  />
                ))}
                <AddField onAdd={onSave} />
              </div>
            )}
          </div>
        );
      })}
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
    return (
      <div className="px-4 py-2.5 border-t" style={{ borderColor: 'hsl(var(--pt-border-soft))' }}>
        <button type="button" className="cx-link inline-flex items-center gap-1" onClick={() => setAdding(true)}><Plus size={13} aria-hidden /> Add another field</button>
      </div>
    );
  }
  const save = async () => {
    if (!key || !value.trim()) { setError('Enter a field name and a value.'); return; }
    setBusy(true); setError('');
    try { await onAdd(key, value.trim()); setAdding(false); setName(''); setValue(''); } catch (e: any) { setError(e?.message || 'Not saved.'); } finally { setBusy(false); }
  };
  return (
    <div className="px-4 py-3 border-t space-y-2" style={{ borderColor: 'hsl(var(--pt-border-soft))' }}>
      <div className="grid gap-2 sm:grid-cols-2">
        <input className="cx-input" placeholder="Field name, e.g. Caste certificate no." aria-label="New field name" value={name} onChange={(e) => setName(e.target.value)} autoFocus />
        <input className="cx-input" placeholder="Value" aria-label="New field value" value={value} onChange={(e) => setValue(e.target.value)}
          onKeyDown={(e) => { if (e.key === 'Enter') void save(); if (e.key === 'Escape') setAdding(false); }} />
      </div>
      {error && <p role="alert" className="text-[12px]" style={{ color: 'hsl(var(--chaos))' }}>{error}</p>}
      <div className="flex gap-2">
        <button type="button" className="cx-btn primary" onClick={save} disabled={busy}>{busy ? 'Saving…' : 'Save field'}</button>
        <button type="button" className="cx-btn ghost" onClick={() => { setAdding(false); setError(''); }} disabled={busy}>Cancel</button>
      </div>
    </div>
  );
}
