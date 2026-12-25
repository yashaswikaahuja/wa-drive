/** Add a family member to this phone, and rename a person (folder name and extracted fields). */
import { useEffect, useState, type FormEvent } from 'react';
import { RELATIONSHIPS } from '../model/types';
import { Dialog } from '../ui/Dialog';

function useForm(open: boolean, initial: string) {
  const [name, setName] = useState(initial);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  useEffect(() => { if (open) { setName(initial); setError(''); setBusy(false); } }, [open, initial]);
  return { name, setName, busy, setBusy, error, setError };
}

export function AddPersonDialog({ open, onClose, onAdd }: {
  open: boolean;
  onClose: () => void;
  onAdd: (name: string, relationship: string) => Promise<void>;
}) {
  const f = useForm(open, '');
  const [relationship, setRelationship] = useState('spouse');
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (f.name.trim().length < 2) { f.setError('Enter the name as on their documents.'); return; }
    f.setBusy(true); f.setError('');
    try { await onAdd(f.name.trim(), relationship); } catch (err: any) { f.setError(err?.message || 'Not saved. Try again.'); f.setBusy(false); }
  };
  return (
    <Dialog open={open} onClose={() => { if (!f.busy) onClose(); }} title="Add family member"
      description="They share this phone number. Their documents and details are kept separately."
      footer={<>
        <button type="button" className="hub-btn ghost" onClick={onClose} disabled={f.busy}>Cancel</button>
        <button type="submit" form="cx-add-person" className="hub-btn primary" disabled={f.busy}>{f.busy ? 'Adding…' : 'Add'}</button>
      </>}>
      <form id="cx-add-person" onSubmit={submit} className="space-y-3">
        <div>
          <label htmlFor="cx-add-name" className="block text-[12px] font-semibold hub-ink mb-1">Name</label>
          <input id="cx-add-name" className="hub-input" value={f.name} onChange={(e) => f.setName(e.target.value)} autoComplete="off" />
        </div>
        <div>
          <label htmlFor="cx-add-rel" className="block text-[12px] font-semibold hub-ink mb-1">Relationship to the phone owner</label>
          <select id="cx-add-rel" className="hub-input" value={relationship} onChange={(e) => setRelationship(e.target.value)}>
            {RELATIONSHIPS.map((r) => <option key={r.value} value={r.value}>{r.label}</option>)}
          </select>
        </div>
        {f.error && <p role="alert" className="text-[13px]" style={{ color: 'hsl(var(--chaos))' }}>{f.error}</p>}
      </form>
    </Dialog>
  );
}

export function RenameDialog({ open, onClose, current, onRename }: {
  open: boolean;
  onClose: () => void;
  current: string;
  onRename: (name: string) => Promise<void>;
}) {
  const f = useForm(open, current);
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    const name = f.name.trim();
    if (name.length < 2) { f.setError('Enter the name as on their documents.'); return; }
    if (name === current) { onClose(); return; }
    f.setBusy(true); f.setError('');
    try { await onRename(name); } catch (err: any) { f.setError(err?.message || 'Not renamed. Try again.'); f.setBusy(false); }
  };
  return (
    <Dialog open={open} onClose={() => { if (!f.busy) onClose(); }} title="Rename" description="Use the name as printed on their documents."
      footer={<>
        <button type="button" className="hub-btn ghost" onClick={onClose} disabled={f.busy}>Cancel</button>
        <button type="submit" form="cx-rename" className="hub-btn primary" disabled={f.busy}>{f.busy ? 'Saving…' : 'Save'}</button>
      </>}>
      <form id="cx-rename" onSubmit={submit}>
        <label htmlFor="cx-rename-name" className="block text-[12px] font-semibold hub-ink mb-1">Name</label>
        <input id="cx-rename-name" className="hub-input" value={f.name} onChange={(e) => f.setName(e.target.value)} autoComplete="off" />
        {f.error && <p role="alert" className="text-[13px] mt-2" style={{ color: 'hsl(var(--chaos))' }}>{f.error}</p>}
      </form>
    </Dialog>
  );
}
