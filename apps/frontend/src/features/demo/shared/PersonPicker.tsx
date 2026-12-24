/**
 * "Who is this for?": the people saved on this phone, Unsorted, or a new person (name + relation).
 * Used to file documents, to name a WhatsApp sender, and before reading details.
 */
import { useEffect, useState } from 'react';
import { Plus, UserCircle } from '@phosphor-icons/react';
import { familyOf, initials } from '../model';
import { useDemo } from '../store';
import { Dialog } from '../ui';

const RELATIONS = ['Self', 'Son', 'Daughter', 'Wife', 'Husband', 'Father', 'Mother', 'Brother', 'Sister', 'Other'];

export function PersonPicker({ open, phone, title, description, allowUnsorted, startNew, onPick, onClose }: {
  open: boolean; phone: string; title: string; description?: string; allowUnsorted?: boolean; startNew?: boolean;
  onPick: (personId: string | null) => void; onClose: () => void;
}) {
  const persons = useDemo((s) => s.persons);
  const addPerson = useDemo((s) => s.addPerson);
  const family = familyOf(persons, phone);
  const [adding, setAdding] = useState(false);
  const [name, setName] = useState('');
  const [relation, setRelation] = useState('Self');
  useEffect(() => {
    if (!open) return;
    setAdding(!!startNew || family.length === 0);
    setName('');
    setRelation(family.length ? 'Son' : 'Self');
  }, [open]); // eslint-disable-line react-hooks/exhaustive-deps

  const create = () => {
    if (name.trim().length < 2) return;
    onPick(addPerson(phone, name.trim(), relation));
  };

  return (
    <Dialog open={open} onClose={onClose} title={title} description={description || phone}
      footer={adding ? (
        <>
          {family.length > 0 && <button type="button" className="ui-btn" onClick={() => setAdding(false)}>Back</button>}
          <button type="button" className="ui-btn primary" disabled={name.trim().length < 2} onClick={create}>Save person</button>
        </>
      ) : undefined}>
      {adding ? (
        <div className="space-y-3">
          <label className="block">
            <span className="text-[13px] font-semibold">Name as on Aadhaar</span>
            <input className="ui-input mt-1" value={name} autoFocus onChange={(e) => setName(e.target.value)}
              onKeyDown={(e) => { if (e.key === 'Enter') create(); }} placeholder="For example Rahul Kumar" />
          </label>
          <div>
            <span className="text-[13px] font-semibold">Relation to the phone owner</span>
            <div className="ui-chips flex-wrap mt-1.5" role="group" aria-label="Relation">
              {RELATIONS.map((r) => <button key={r} type="button" className="ui-chip" aria-pressed={relation === r} onClick={() => setRelation(r)}>{r}</button>)}
            </div>
          </div>
        </div>
      ) : (
        <ul className="space-y-1.5">
          {family.map((p) => (
            <li key={p.id}>
              <button type="button" className="ui-row rounded-xl border" style={{ borderColor: 'hsl(var(--pt-border))', minHeight: '3.5rem' }} onClick={() => onPick(p.id)}>
                <span className="ui-avatar" style={{ width: '2.25rem', height: '2.25rem', fontSize: 13 }} aria-hidden>{initials(p.name)}</span>
                <span className="flex-1 min-w-0"><span className="block text-[15px] font-semibold truncate">{p.name}</span><span className="block text-[12px] ui-muted">{p.relation}</span></span>
              </button>
            </li>
          ))}
          <li>
            <button type="button" className="ui-row rounded-xl border border-dashed" style={{ borderColor: 'hsl(var(--pt-border))' }} onClick={() => setAdding(true)}>
              <span className="ui-avatar" style={{ width: '2.25rem', height: '2.25rem' }} aria-hidden><Plus size={16} /></span>
              <span className="text-[15px] font-semibold">Someone new on this phone</span>
            </button>
          </li>
          {allowUnsorted && (
            <li>
              <button type="button" className="ui-row rounded-xl" onClick={() => onPick(null)}>
                <span className="ui-avatar" style={{ width: '2.25rem', height: '2.25rem', background: 'hsl(var(--pt-secondary))', color: 'hsl(var(--pt-muted))' }} aria-hidden><UserCircle size={18} /></span>
                <span className="text-[14px] ui-muted">Leave in Unsorted</span>
              </button>
            </li>
          )}
        </ul>
      )}
    </Dialog>
  );
}
