/**
 * Read details: shows what the documents say for one person, ticked and editable, with the saved
 * value when it differs (unticked, the operator decides). Nothing is saved until Save.
 */
import { useEffect, useState } from 'react';
import { DOC_LABEL, fieldLabel } from '../data';
import { useDemo, type Reading } from '../store';
import { Dialog } from '../ui';

export function ReviewDialog({ personId, docIds, onClose }: { personId: string | null; docIds: string[] | null; onClose: () => void }) {
  const read = useDemo((s) => s.read);
  const save = useDemo((s) => s.save);
  const toast = useDemo((s) => s.toast);
  const person = useDemo((s) => s.persons.find((p) => p.id === personId));
  const [phase, setPhase] = useState<'reading' | 'review'>('reading');
  const [rows, setRows] = useState<Reading[]>([]);
  const [keep, setKeep] = useState<Record<string, boolean>>({});
  const [values, setValues] = useState<Record<string, string>>({});
  const open = !!docIds && !!personId;

  useEffect(() => {
    if (!docIds || !personId) return;
    setPhase('reading');
    const t = setTimeout(() => {
      const r = read(personId, docIds);
      setRows(r);
      setKeep(Object.fromEntries(r.map((x) => [x.key, !x.old])));
      setValues(Object.fromEntries(r.map((x) => [x.key, x.value])));
      setPhase('review');
    }, 1000);
    return () => clearTimeout(t);
  }, [docIds, personId, read]);

  const chosen = rows.filter((r) => keep[r.key]);
  const onSave = () => {
    if (!personId) return;
    save(personId, Object.fromEntries(chosen.map((r) => [r.key, values[r.key]])), docIds || []);
    toast(chosen.length ? `Saved ${chosen.length} details for ${person?.name.split(' ')[0]}` : 'Documents marked as read');
    onClose();
  };
  const n = docIds?.length || 0;

  return (
    <Dialog open={open} onClose={onClose} wide
      title={phase === 'reading' ? `Reading ${n} ${n === 1 ? 'document' : 'documents'}…` : `Check the details for ${person?.name || ''}`}
      description={phase === 'review' ? 'Untick anything wrong, or fix it here. Empty is better than wrong.' : undefined}
      footer={phase === 'review' && (
        <>
          <button type="button" className="ui-btn" onClick={onClose}>Cancel</button>
          <button type="button" className="ui-btn primary" onClick={onSave}>{chosen.length ? `Save ${chosen.length} details` : 'Mark as read'}</button>
        </>
      )}>
      {phase === 'reading' ? (
        <div className="space-y-2 py-2" aria-busy="true"><div className="ui-skel h-10" /><div className="ui-skel h-10" /><div className="ui-skel h-10" /></div>
      ) : rows.length === 0 ? (
        <p className="text-[14px] ui-muted py-4">No new details on these documents. Everything is already saved.</p>
      ) : (
        <ul className="space-y-1">
          {rows.map((r) => (
            <li key={r.key} className="flex items-start gap-3 py-1.5">
              <input type="checkbox" className="mt-3 w-5 h-5 accent-[hsl(var(--marigold))]" checked={!!keep[r.key]}
                onChange={(e) => setKeep({ ...keep, [r.key]: e.target.checked })} aria-label={`Save ${fieldLabel(r.key)}`} />
              <label className="flex-1 min-w-0">
                <span className="flex items-baseline justify-between gap-2 text-[12px] ui-muted"><span>{fieldLabel(r.key)}</span><span>from {DOC_LABEL[r.from]}</span></span>
                <input className="ui-input mt-0.5" value={values[r.key] || ''} disabled={!keep[r.key]} onChange={(e) => setValues({ ...values, [r.key]: e.target.value })} />
                {r.old && <span className="block text-[12px] ui-warn mt-1">Saved now: {r.old}. Tick to replace it.</span>}
              </label>
            </li>
          ))}
        </ul>
      )}
    </Dialog>
  );
}
