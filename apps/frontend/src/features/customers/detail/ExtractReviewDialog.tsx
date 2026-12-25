/**
 * Values read from a document, before they are saved: untick to skip, edit to correct, and choose
 * the family member they belong to (a passbook may carry no name).
 */
import { useEffect, useState } from 'react';
import { ExtractProfileTarget, type ExtractSaveTarget } from '../../../shared/ExtractProfileTarget';
import { labelForProfileKey } from '../../../shared/profileSchema';
import { QrNote } from '../../../shared/QrNote';
import { Dialog } from '../ui/Dialog';

const HIDDEN = new Set(['document_type', 'needs_type', 'document_label', 'qr']);

export function ExtractReviewDialog({ suggestions, phone, saving, error, onClose, onConfirm }: {
  suggestions: Record<string, any> | null;
  phone: string;
  saving: boolean;
  error: string;
  onClose: () => void;
  onConfirm: (fields: Record<string, any>, target: ExtractSaveTarget) => void;
}) {
  const [accepted, setAccepted] = useState<Record<string, any>>({});
  const [target, setTarget] = useState<ExtractSaveTarget>({ chooseProfile: false, chosenPersonId: null, chosenLabel: null });
  useEffect(() => {
    setAccepted(suggestions ? { ...suggestions } : {});
    setTarget({ chooseProfile: false, chosenPersonId: null, chosenLabel: null });
  }, [suggestions]);

  const entries = Object.entries(suggestions || {}).filter(([k, v]) => !HIDDEN.has(k) && v != null);
  const valueOf = (k: string) => {
    const v = accepted[k] ?? suggestions?.[k];
    return String(v && typeof v === 'object' ? v.value ?? '' : v ?? '');
  };
  const toggle = (k: string) => setAccepted((prev) => {
    const next = { ...prev };
    if (next[k]) delete next[k]; else next[k] = suggestions![k];
    return next;
  });
  const edit = (k: string, value: string) => setAccepted((prev) => ({
    ...prev, [k]: { ...(typeof prev[k] === 'object' ? prev[k] : {}), value, source: 'document_corrected' },
  }));
  const picked = entries.filter(([k]) => accepted[k]).length;

  return (
    <Dialog open={!!suggestions} onClose={() => { if (!saving) onClose(); }} size="lg" title="Check what was read"
      description="Untick anything wrong or not needed. Edit a value to correct it."
      footer={<>
        <button type="button" className="hub-btn ghost" onClick={onClose} disabled={saving}>Cancel</button>
        <button type="button" className="hub-btn primary" disabled={saving || !picked || (target.chooseProfile && !target.chosenPersonId)}
          onClick={() => onConfirm(accepted, target)}>
          {saving ? 'Saving…' : `Save ${picked} detail${picked === 1 ? '' : 's'}`}
        </button>
      </>}>
      {suggestions && <QrNote suggestions={suggestions} />}
      <ExtractProfileTarget value={target} onChange={setTarget} phone={phone}
        hint="Only people on this phone. Pick who these details belong to, for example a passbook with no name." />
      {!entries.length ? (
        <p className="text-[13px] hub-muted">Nothing could be read from this document.</p>
      ) : (
        <ul className="space-y-2 mt-2">
          {entries.map(([k]) => {
            const on = !!accepted[k];
            const id = `cx-x-${k}`;
            return (
              <li key={k} className="grid grid-cols-[auto_9rem_minmax(0,1fr)] items-center gap-2">
                <input id={id} type="checkbox" checked={on} onChange={() => toggle(k)} className="w-4 h-4" style={{ accentColor: 'hsl(var(--marigold))' }} />
                <label htmlFor={id} className="text-[12px] hub-muted truncate">{labelForProfileKey(k)}</label>
                <input className="hub-input h-9 text-[13px]" value={valueOf(k)} disabled={!on} aria-label={labelForProfileKey(k)} onChange={(e) => edit(k, e.target.value)} />
              </li>
            );
          })}
        </ul>
      )}
      {error && <p role="alert" className="text-[13px] mt-3" style={{ color: 'hsl(var(--chaos))' }}>{error}</p>}
    </Dialog>
  );
}
