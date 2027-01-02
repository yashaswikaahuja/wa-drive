/**
 * Print Doc's "Save to customer": keeps the document as a PDF in the customer's files in the Hub
 * (Drive), next to what they sent. With a customer already known (opened from their file, chat or
 * profile, or after picking their files) it is one tap; for a walk-in the operator types the
 * customer's mobile number (and name, if they want it on the file).
 */
import { useState } from 'react';
import { Link } from 'react-router-dom';
import { CheckCircle, FloppyDisk, SpinnerGap } from '@phosphor-icons/react';

const focusRing =
  'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[hsl(var(--marigold))] focus-visible:ring-offset-1 focus-visible:ring-offset-[hsl(var(--pt-card))]';

/**
 * The Hub's customer id for a typed mobile number: 91 and the 10 digits. Accepts the 10 digits, or
 * 91 or +91 in front of them. Anything else is not a mobile number the Hub knows, so null.
 */
export function customerIdFromInput(raw: string): string | null {
  const digits = raw.replace(/[\s\-().+]/g, '');
  if (!/^\d+$/.test(digits)) return null;
  if (/^[6-9]\d{9}$/.test(digits)) return `91${digits}`;
  if (/^91[6-9]\d{9}$/.test(digits)) return digits;
  return null;
}

export type SavedDoc = { fileId: string; fileName: string };

export default function PrintDocSave({
  phone,
  name,
  busy,
  canSave,
  onSave,
}: {
  /** The customer the document is for, when known (their Hub id). */
  phone: string;
  name: string;
  busy: boolean;
  canSave: boolean;
  /** Save the document for this customer. Returns what was saved, or null when it failed. */
  onSave: (who: { phone: string; name: string }) => Promise<SavedDoc | null>;
}) {
  const [typedPhone, setTypedPhone] = useState('');
  const [typedName, setTypedName] = useState('');
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState<{ doc: SavedDoc; who: string } | null>(null);
  const known = !!phone;
  const typedId = customerIdFromInput(typedPhone);
  const problem = !known && typedPhone.trim() !== '' && !typedId ? 'Enter the 10-digit mobile number.' : '';
  const who = known ? name || phone : typedName.trim() || typedPhone.trim();
  const ready = canSave && !busy && !saving && (known || !!typedId);

  const save = async () => {
    const id = known ? phone : typedId;
    if (!id) return;
    setSaving(true);
    try {
      const doc = await onSave({ phone: id, name: known ? name : typedName.trim() });
      if (doc) setSaved({ doc, who });
    } finally {
      setSaving(false);
    }
  };

  return (
    <section className="flex flex-col gap-2" role="group" aria-label="Save to customer" data-doc-print-save="1">
      <h3 className="text-[11px] font-semibold uppercase tracking-[0.06em] select-none" style={{ color: 'hsl(var(--pt-muted))' }}>
        Save
      </h3>
      {known ? (
        <p className="text-xs" style={{ color: 'hsl(var(--pt-ink))' }} data-doc-print-save-customer="1">
          For <b>{name || phone}</b>
        </p>
      ) : (
        <div className="flex flex-col gap-2">
          <label className="flex flex-col gap-1 text-[11px] font-medium" style={{ color: 'hsl(var(--pt-ink))' }}>
            <span>Customer mobile</span>
            <input
              type="tel"
              inputMode="numeric"
              autoComplete="off"
              placeholder="10-digit mobile number"
              value={typedPhone}
              onChange={(e) => { setTypedPhone(e.target.value); setSaved(null); }}
              aria-invalid={!!problem}
              data-doc-print-save-phone="1"
              className={`h-9 w-full max-w-[220px] text-xs rounded-md border px-2 font-medium ${focusRing}`}
              style={{ borderColor: 'hsl(var(--pt-border))', color: 'hsl(var(--pt-ink))', background: 'hsl(var(--pt-card))' }}
            />
          </label>
          <label className="flex flex-col gap-1 text-[11px] font-medium" style={{ color: 'hsl(var(--pt-ink))' }}>
            <span>Name (optional)</span>
            <input
              type="text"
              autoComplete="off"
              value={typedName}
              onChange={(e) => setTypedName(e.target.value)}
              data-doc-print-save-name="1"
              className={`h-9 w-full max-w-[220px] text-xs rounded-md border px-2 font-medium ${focusRing}`}
              style={{ borderColor: 'hsl(var(--pt-border))', color: 'hsl(var(--pt-ink))', background: 'hsl(var(--pt-card))' }}
            />
          </label>
          {problem && (
            <p role="alert" className="text-[11px]" style={{ color: 'hsl(var(--destructive, 0 70% 42%))' }} data-doc-print-save-problem="1">
              {problem}
            </p>
          )}
        </div>
      )}
      <button
        type="button"
        onClick={() => void save()}
        disabled={!ready}
        data-doc-print-save-button="1"
        title="Save this document as a PDF in the customer's files"
        className={`min-h-[44px] px-3 rounded-lg text-xs font-semibold inline-flex items-center justify-center gap-2 disabled:opacity-40 disabled:cursor-not-allowed ${focusRing}`}
        style={{ background: 'hsl(var(--pt-secondary))', border: '1px solid hsl(var(--pt-border))', color: 'hsl(var(--pt-ink))' }}
      >
        {saving ? <SpinnerGap size={16} className="animate-spin" /> : <FloppyDisk size={16} />}
        Save to customer
      </button>
      {saved && (
        <p className="text-[11px] leading-snug flex items-start gap-1.5" role="status" data-doc-print-saved="1" style={{ color: 'hsl(var(--pt-ink))' }}>
          <CheckCircle size={14} weight="fill" className="shrink-0 mt-px" style={{ color: 'hsl(var(--marigold-deep))' }} />
          <span>
            Saved to {saved.who || 'the customer'}.{' '}
            <Link to={`/app/files?file=${encodeURIComponent(saved.doc.fileId)}`} className="underline font-semibold" data-doc-print-saved-link="1">
              Open in Files
            </Link>
          </span>
        </p>
      )}
    </section>
  );
}
