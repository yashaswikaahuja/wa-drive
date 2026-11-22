import { useRef, useState } from 'react';
import { MapPin, QrCode, X } from '@phosphor-icons/react';
import api from '../../../shared/api';
import { toast } from '../../../shared/toast';
import { AddressSuggestionRow } from './AddressSuggestionRow';
import {
  ENGINE_SOURCE, inputFromProfile, qrMessage, resolveAddress, splitVillageOption, suggestionRows,
  type AddressInput, type SuggestionRow,
} from './addressApi';

interface Props {
  personId: string;
  /** Flattened profile values (flattenProfileData). */
  flat: Record<string, string>;
  onApplied: () => void | Promise<void>;
}

/**
 * Address check for the Contact & Address card. Tries the Aadhaar QR first when one is
 * scanned, then the address engine. Nothing changes until the operator applies the rows
 * they ticked. The QR text is sent once and cleared; it is never saved.
 */
export function AddressAssist({ personId, flat, onApplied }: Props) {
  const [showQr, setShowQr] = useState(false);
  const [qrText, setQrText] = useState('');
  const [busy, setBusy] = useState(false);
  const [rows, setRows] = useState<SuggestionRow[] | null>(null);
  const [ticked, setTicked] = useState<Set<string>>(new Set());
  const [status, setStatus] = useState<string | null>(null);
  const qrRef = useRef<HTMLTextAreaElement>(null);

  const run = async (overrides: AddressInput = {}, qr?: string) => {
    setBusy(true);
    setStatus(null);
    try {
      const input = { ...inputFromProfile(flat), ...overrides };
      const result = await resolveAddress({ input, qr: qr || undefined, profileId: personId });
      const next = suggestionRows(result, { ...flat, ...overrides });
      setRows(next);
      setTicked(new Set(next.filter((r) => r.recommended).map((r) => r.field)));
      const qrNote = qrMessage(result.qr);
      setStatus([qrNote, next.length ? null : 'Address looks complete. Nothing to change.'].filter(Boolean).join(' ') || null);
    } catch (e: any) {
      const code = e?.response?.data?.error;
      setRows(null);
      if (code === 'address_engine_not_installed') setStatus('Address check is not set up on the server yet.');
      else if (e?.response?.status === 400 && code) setStatus(code);
      else setStatus('Address check failed. Try again.');
    } finally {
      setBusy(false);
      setQrText('');
    }
  };

  const submitQr = () => {
    const digits = qrText.replace(/\s+/g, '');
    if (!digits) return;
    setShowQr(false);
    void run({}, digits);
  };

  const choose = (row: SuggestionRow, choice: string) => {
    // A different village or district changes block, post office and police station too.
    if (row.field === 'village') {
      const { village, subDistrict } = splitVillageOption(choice);
      void run({ village, ...(subDistrict ? { sub_district: subDistrict } : {}) });
      return;
    }
    if (row.field === 'district' || row.field === 'pincode') { void run({ [row.field]: choice }); return; }
    setRows((rs) => rs?.map((r) => (r.field === row.field
      ? { ...r, suggested: choice, source: 'operator', confidence: 1, needsReview: false, choices: [r.suggested, ...r.choices.filter((c) => c !== choice)] }
      : r)) ?? null);
    setTicked((t) => new Set(t).add(row.field));
  };

  const toggle = (field: string) => setTicked((t) => {
    const n = new Set(t);
    if (n.has(field)) n.delete(field); else n.add(field);
    return n;
  });

  const apply = async () => {
    if (!rows) return;
    const fields: Record<string, { value: string; source: string; confidence: number }> = {};
    for (const r of rows) {
      if (ticked.has(r.field)) fields[r.profileKey] = { value: r.suggested, source: ENGINE_SOURCE, confidence: r.confidence };
    }
    if (!Object.keys(fields).length) return;
    setBusy(true);
    try {
      await api.patch(`/customers/persons/${personId}`, { fields, createIfMissing: false });
      toast.success(`Updated ${Object.keys(fields).length} address field${Object.keys(fields).length === 1 ? '' : 's'}`);
      setRows(null);
      setStatus(null);
      await onApplied();
    } catch (e: any) {
      setStatus(e?.response?.data?.error || 'Could not save. Try again.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div style={{ borderTop: '1px solid hsl(var(--pt-border-soft, var(--pt-border)))' }}>
      <div className="flex flex-wrap items-center gap-2 px-4 py-3">
        <button type="button" onClick={() => void run()} disabled={busy} className="btn-secondary !px-3 !py-1.5 text-[13px]">
          <MapPin size={14} aria-hidden="true" /> {busy && !showQr ? 'Checking…' : 'Check address'}
        </button>
        <button
          type="button"
          onClick={() => { setShowQr((s) => !s); setTimeout(() => qrRef.current?.focus(), 0); }}
          disabled={busy}
          aria-expanded={showQr}
          className="btn-ghost inline-flex items-center gap-1.5 text-[13px]"
        >
          <QrCode size={14} aria-hidden="true" /> Scan Aadhaar QR
        </button>
      </div>

      {showQr && (
        <div className="px-4 pb-3">
          <label htmlFor="aadhaar-qr" className="block text-[11px] font-medium mb-1" style={{ color: 'hsl(var(--pt-muted))' }}>
            Scan with the barcode scanner, or paste the number a phone scanner shows. Ask the customer first.
          </label>
          <div className="flex gap-2 items-start">
            <textarea
              id="aadhaar-qr"
              ref={qrRef}
              rows={2}
              value={qrText}
              onChange={(e) => setQrText(e.target.value)}
              onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); submitQr(); } if (e.key === 'Escape') setShowQr(false); }}
              autoComplete="off"
              spellCheck={false}
              className="input-field text-[13px] py-2 flex-1 font-mono"
            />
            <button type="button" onClick={submitQr} disabled={!qrText.trim() || busy} className="btn-marigold">Read</button>
            <button type="button" onClick={() => { setShowQr(false); setQrText(''); }} className="pt-toolbtn" aria-label="Close QR input">
              <X size={14} />
            </button>
          </div>
        </div>
      )}

      <p role="status" aria-live="polite" className={status ? 'px-4 pb-3 text-[12px]' : 'sr-only'} style={{ color: 'hsl(var(--pt-muted))' }}>
        {status}
      </p>

      {rows && rows.length > 0 && (
        <div style={{ background: 'hsl(var(--marigold) / 0.05)' }}>
          <ul className="divide-y divide-[hsl(var(--pt-border-soft))]" aria-label="Address suggestions">
            {rows.map((r) => (
              <AddressSuggestionRow
                key={r.field}
                row={r}
                checked={ticked.has(r.field)}
                onToggle={() => toggle(r.field)}
                onChoose={(c) => choose(r, c)}
                disabled={busy}
              />
            ))}
          </ul>
          <div className="flex items-center justify-end gap-2 px-4 py-3">
            <button type="button" onClick={() => { setRows(null); setStatus(null); }} className="btn-ghost text-[13px]">Dismiss</button>
            <button type="button" onClick={() => void apply()} disabled={busy || ticked.size === 0} className="btn-marigold">
              Apply {ticked.size || ''}
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
