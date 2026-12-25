/**
 * One profile field. The value is a button: click (or Enter) to edit in place. Enter or leaving the
 * box saves, Esc cancels. The village field opens the LGD village picker instead of a text box.
 */
import { useEffect, useRef, useState } from 'react';
import { Sparkle } from '@phosphor-icons/react';
import { VillageField } from '../village-field/VillageField';
import { CopyButton } from '../ui/CopyButton';
import type { FieldView } from './profileModel';

export function FieldRow({ field, editing, flash, flat, onEdit, onDone, onSave, onSaveMany }: {
  field: FieldView;
  editing: boolean;
  flash: boolean;
  flat: Record<string, string>;
  onEdit: () => void;
  onDone: () => void;
  /** Rejects with a message to keep the box open. */
  onSave: (value: string) => Promise<void>;
  onSaveMany: (fields: Record<string, any>) => Promise<void>;
}) {
  const [draft, setDraft] = useState(field.value);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const input = useRef<HTMLInputElement>(null);
  const valueBtn = useRef<HTMLButtonElement>(null);
  // Esc unmounts the box; a blur that some browsers send on removal must not save it.
  const cancelled = useRef(false);

  useEffect(() => {
    if (editing) { cancelled.current = false; setDraft(field.value); setError(''); input.current?.focus(); input.current?.select(); }
  }, [editing, field.value]);

  // Close only this row's editor, and take focus back only if it was not moved to another field.
  const finish = () => {
    onDone();
    requestAnimationFrame(() => {
      const a = document.activeElement;
      if (!a || a === document.body) valueBtn.current?.focus();
    });
  };
  const commit = async (value: string) => {
    if (saving || cancelled.current) return;
    if (value.trim() === field.value.trim()) { finish(); return; }
    setSaving(true); setError('');
    try { await onSave(value.trim()); finish(); } catch (e: any) { setError(e?.message || 'Not saved. Try again.'); } finally { setSaving(false); }
  };

  const inputId = `cx-f-${field.key}`;
  let control;
  if (editing && field.key === 'village') {
    const saveVillage = async (f: Record<string, any>) => {
      setError('');
      try { await onSaveMany(f); finish(); } catch (e: any) { setError(e?.message || 'Not saved. Try again.'); }
    };
    control = (
      <div className="flex-1 min-w-0">
        <VillageField initial={field.value} profile={flat} onSave={saveVillage} onCancel={finish} />
        {error && <p role="alert" className="text-[12px] mt-1" style={{ color: 'hsl(var(--chaos))' }}>{error}</p>}
      </div>
    );
  } else if (editing) {
    control = (
      <div className="flex-1 min-w-0">
        <div className="flex items-center gap-1.5">
          <input
            id={inputId} ref={input} className="hub-input" value={draft} disabled={saving} aria-label={field.label}
            aria-invalid={!!error} onChange={(e) => setDraft(e.target.value)} onBlur={() => void commit(draft)}
            enterKeyHint="done"
            onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); void commit(draft); } if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); cancelled.current = true; finish(); } }}
          />
        </div>
        {/* Buttons for touch screens, where there is no Esc key. mousedown keeps the box focused so
            the blur does not save before Cancel runs. */}
        <div className="flex flex-wrap items-center gap-1.5 mt-1.5">
          <button type="button" className="hub-btn primary" onMouseDown={(e) => e.preventDefault()} onClick={() => void commit(draft)} disabled={saving}>
            {saving ? 'Saving…' : 'Save'}
          </button>
          <button type="button" className="hub-btn ghost" onMouseDown={(e) => e.preventDefault()} disabled={saving}
            onClick={() => { cancelled.current = true; finish(); }}>Cancel</button>
          {field.value && (
            <button type="button" className="hub-btn ghost" onMouseDown={(e) => e.preventDefault()} onClick={() => void commit('')} disabled={saving}>Clear</button>
          )}
          <span className="cx-hint text-[11px] hub-muted">Enter to save · Esc to cancel</span>
        </div>
        {error && <p role="alert" className="text-[12px] mt-1" style={{ color: 'hsl(var(--chaos))' }}>{error}</p>}
      </div>
    );
  } else {
    control = (
      <>
        <button ref={valueBtn} type="button" className={`cx-value ${field.value ? '' : 'empty'} ${field.required ? 'req' : ''}`} onClick={onEdit}
          aria-label={field.value ? `${field.label}: ${field.value}. Edit` : `Add ${field.label}${field.required ? ' (required)' : ''}`}>
          {field.value || '+ Add'}
          {field.needsReview && <span className="cx-chip warn ml-2 align-middle">Check this</span>}
        </button>
        {field.fromDocument && !field.needsReview && (
          <span className="mt-1.5 hub-accent" title="Read from a document"><Sparkle size={12} weight="fill" aria-label="Read from a document" /></span>
        )}
        {field.value && <CopyButton value={field.value} label={field.label} />}
      </>
    );
  }

  return (
    <div className="cx-field" data-field={field.key} data-flash={flash ? 'true' : undefined} data-editing={editing ? 'true' : undefined} id={`field-${field.key}`}>
      <span className="cx-field-label">
        {field.label}
        {field.required && !field.value && !editing && <span className="cx-req" aria-hidden>Required</span>}
      </span>
      <div className="cx-field-value">{control}</div>
    </div>
  );
}
