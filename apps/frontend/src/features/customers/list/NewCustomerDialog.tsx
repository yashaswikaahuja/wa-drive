/**
 * New customer: name and a 10-digit mobile. A phone that is already on file is not created twice
 * by accident: the dialog names who is on it and offers to add this person to that family.
 */
import { useEffect, useMemo, useState, type FormEvent } from 'react';
import { phoneDigits, phonesMatch } from '../../../shared/phone';
import { customersApi } from '../model/customersApi';
import { errorText, personLabel, RELATIONSHIPS, type Household } from '../model/types';
import { Dialog } from '../ui/Dialog';

/** 10 digits, or 10 digits after +91 / 91 / 0. */
export function normalisedMobile(raw: string): string | null {
  const d = phoneDigits(raw);
  const ten = d.length === 12 && d.startsWith('91') ? d.slice(2) : d.length === 11 && d.startsWith('0') ? d.slice(1) : d;
  return /^[6-9]\d{9}$/.test(ten) ? ten : null;
}

export function NewCustomerDialog({ open, onClose, households, onCreated }: {
  open: boolean;
  onClose: () => void;
  households: Household[];
  /** Called with the phone as stored and the new person's id. */
  onCreated: (phone: string, personId: string) => void;
}) {
  const [name, setName] = useState('');
  const [phone, setPhone] = useState('');
  const [relationship, setRelationship] = useState('self');
  const [touched, setTouched] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => { if (open) { setName(''); setPhone(''); setRelationship('self'); setTouched(false); setError(''); } }, [open]);

  const mobile = normalisedMobile(phone);
  const existing = useMemo(() => (mobile ? households.find((h) => phonesMatch(h.phone, mobile)) || null : null), [households, mobile]);
  // A second "Self" on one phone is almost always a mistake; start from Spouse as Add family member does.
  useEffect(() => { setRelationship(existing ? 'spouse' : 'self'); }, [existing]);
  const sameName = existing?.persons.find((p) => personLabel(p).toLowerCase() === name.trim().toLowerCase()) || null;
  const phoneError = touched && !mobile ? 'Enter a 10-digit mobile number.' : '';
  const nameError = touched && name.trim().length < 2 ? 'Enter the name as on their documents.' : '';

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setTouched(true);
    if (!mobile || name.trim().length < 2 || sameName) return;
    setBusy(true); setError('');
    // An existing family keeps its stored phone format, so its WhatsApp files stay together.
    const storedPhone = existing ? existing.phone : mobile;
    try {
      const r = await customersApi.createPerson({ phone: storedPhone, name: name.trim(), relationship: existing ? relationship : 'self' });
      onCreated(storedPhone, r.id);
    } catch (err) {
      setError(errorText(err, 'Could not save the customer. Try again.'));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog
      open={open}
      onClose={() => { if (!busy) onClose(); }}
      title="New customer"
      footer={<>
        <button type="button" className="hub-btn ghost" onClick={onClose} disabled={busy}>Cancel</button>
        <button type="submit" form="cx-new-customer" className="hub-btn primary" disabled={busy || !!sameName}>
          {busy ? 'Saving…' : existing ? 'Add to this family' : 'Save customer'}
        </button>
      </>}
    >
      <form id="cx-new-customer" onSubmit={submit} className="space-y-3" noValidate>
        <div>
          <label htmlFor="cx-new-name" className="block text-[12px] font-semibold hub-ink mb-1">Name</label>
          <input id="cx-new-name" className="hub-input" value={name} onChange={(e) => setName(e.target.value)} autoComplete="off"
            aria-invalid={!!nameError} aria-describedby={nameError ? 'cx-new-name-err' : undefined} />
          {nameError && <p id="cx-new-name-err" className="text-[12px] mt-1" style={{ color: 'hsl(var(--chaos))' }}>{nameError}</p>}
        </div>
        <div>
          <label htmlFor="cx-new-phone" className="block text-[12px] font-semibold hub-ink mb-1">Mobile number</label>
          <input id="cx-new-phone" className="hub-input" inputMode="numeric" value={phone} onChange={(e) => setPhone(e.target.value)} autoComplete="off"
            placeholder="10 digits" aria-invalid={!!phoneError} aria-describedby={phoneError ? 'cx-new-phone-err' : existing ? 'cx-new-phone-family' : undefined} />
          {phoneError && <p id="cx-new-phone-err" className="text-[12px] mt-1" style={{ color: 'hsl(var(--chaos))' }}>{phoneError}</p>}
        </div>
        {existing && (
          <div id="cx-new-phone-family" role="status" className="rounded-xl p-3 text-[13px]" style={{ background: 'hsl(var(--saffron) / 0.1)', border: '1px solid hsl(var(--saffron) / 0.45)' }}>
            <p className="hub-ink">This phone already has {existing.persons.map((p) => personLabel(p)).join(', ')}.</p>
            {sameName
              ? <p className="mt-1 font-semibold" style={{ color: 'hsl(var(--chaos))' }}>{personLabel(sameName)} is already saved on this phone. Open them from the list instead of adding again.</p>
              : <p className="hub-muted mt-1">The new person is added to the same family.</p>}
            <label htmlFor="cx-new-rel" className="block text-[12px] font-semibold hub-ink mt-2 mb-1">Relationship</label>
            <select id="cx-new-rel" className="hub-input" value={relationship} onChange={(e) => setRelationship(e.target.value)}>
              {RELATIONSHIPS.map((r) => <option key={r.value} value={r.value}>{r.label}</option>)}
            </select>
          </div>
        )}
        {error && <p role="alert" className="text-[13px]" style={{ color: 'hsl(var(--chaos))' }}>{error}</p>}
      </form>
    </Dialog>
  );
}
