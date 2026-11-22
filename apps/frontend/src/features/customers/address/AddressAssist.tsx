import { useRef, useState } from 'react';
import { CheckCircle, MapPin, QrCode, Warning, X } from '@phosphor-icons/react';
import api from '../../../shared/api';
import { toast } from '../../../shared/toast';
import { PickRow, ReadyRow } from './AddressSuggestionRow';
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

/** Fields whose choice changes the rest of the address, so picking one re-runs the check. */
const RERUN_FIELDS = new Set(['village', 'district', 'pincode']);

/**
 * Address check for the Contact & Address card (layout from the Stitch design).
 * Tries the Aadhaar QR first when one is scanned, then the address engine.
 * Safe changes are listed under "Ready to apply" and pre-ticked; anything the engine
 * doubts goes under "Pick one" and changes only when the operator picks a value.
 * The QR text is sent once and cleared; it is never saved.
 */
export function AddressAssist({ personId, flat, onApplied }: Props) {
  const [showQr, setShowQr] = useState(false);
  const [qrText, setQrText] = useState('');
  const [busy, setBusy] = useState(false);
  const [rows, setRows] = useState<SuggestionRow[] | null>(null);
  const [ticked, setTicked] = useState<Set<string>>(new Set());
  const [picks, setPicks] = useState<Record<string, string>>({});
  const [status, setStatus] = useState<string | null>(null);
  const qrRef = useRef<HTMLTextAreaElement>(null);

  const ready = rows?.filter((r) => r.recommended) ?? [];
  const toPick = rows?.filter((r) => !r.recommended) ?? [];
  const changeCount = ready.filter((r) => ticked.has(r.field)).length + toPick.filter((r) => picks[r.field]).length;

  const run = async (overrides: AddressInput = {}, qr?: string, keepPicks: Record<string, string> = {}) => {
    setBusy(true);
    setStatus(null);
    try {
      const input = { ...inputFromProfile(flat), ...overrides };
      const result = await resolveAddress({ input, qr: qr || undefined, profileId: personId });
      const next = suggestionRows(result, flat);
      setRows(next);
      setTicked(new Set(next.filter((r) => r.recommended).map((r) => r.field)));
      setPicks(Object.fromEntries(Object.entries(keepPicks).filter(([f]) => next.some((r) => r.field === f && !r.recommended))));
      setStatus([qrMessage(result.qr), next.length ? null : 'Address looks complete. Nothing to change.'].filter(Boolean).join(' ') || null);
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

  const pick = (row: SuggestionRow, value: string) => {
    if (picks[row.field] === value) {
      setPicks(({ [row.field]: _, ...rest }) => rest);
      return;
    }
    if (RERUN_FIELDS.has(row.field) && value !== row.suggested) {
      const overrides: AddressInput = row.field === 'village'
        ? (({ village, subDistrict }) => ({ village, ...(subDistrict ? { sub_district: subDistrict } : {}) }))(splitVillageOption(value))
        : { [row.field]: value };
      void run(overrides, undefined, picks);
      return;
    }
    setPicks((p) => ({ ...p, [row.field]: value }));
  };

  const toggle = (field: string) => setTicked((t) => {
    const n = new Set(t);
    if (n.has(field)) n.delete(field); else n.add(field);
    return n;
  });

  const dismiss = () => { setRows(null); setPicks({}); setStatus(null); };

  const apply = async () => {
    const fields: Record<string, { value: string; source: string; confidence: number }> = {};
    for (const r of ready) {
      if (ticked.has(r.field)) fields[r.profileKey] = { value: r.suggested, source: ENGINE_SOURCE, confidence: r.confidence };
    }
    for (const r of toPick) {
      const v = picks[r.field];
      if (v) fields[r.profileKey] = { value: splitVillageOption(v).village, source: ENGINE_SOURCE, confidence: 1 };
    }
    const n = Object.keys(fields).length;
    if (!n) return;
    setBusy(true);
    try {
      await api.patch(`/customers/persons/${personId}`, { fields, createIfMissing: false });
      toast.success(`Updated ${n} address field${n === 1 ? '' : 's'}`);
      dismiss();
      await onApplied();
    } catch (e: any) {
      setStatus(e?.response?.data?.error || 'Could not save. Try again.');
    } finally {
      setBusy(false);
    }
  };

  const muted = { color: 'hsl(var(--pt-muted))' };

  return (
    <div className="px-4 pb-4 pt-3" style={{ borderTop: '1px solid hsl(var(--pt-border-soft, var(--pt-border)))' }}>
      <div className="grid grid-cols-2 gap-2">
        <button
          type="button"
          onClick={() => void run()}
          disabled={busy}
          className="inline-flex items-center justify-center gap-2 h-10 rounded-xl text-[14px] font-medium transition-colors disabled:opacity-50"
          style={{ border: '1px solid hsl(var(--pt-border))', color: 'hsl(var(--ink))', background: 'hsl(var(--pt-card))' }}
        >
          <MapPin size={16} aria-hidden="true" /> {busy && !showQr ? 'Checking…' : 'Check address'}
        </button>
        <button
          type="button"
          onClick={() => { setShowQr((s) => !s); setTimeout(() => qrRef.current?.focus(), 0); }}
          disabled={busy}
          aria-expanded={showQr}
          className="inline-flex items-center justify-center gap-2 h-10 rounded-xl text-[14px] font-medium transition-colors hover:bg-[hsl(var(--pt-secondary))] disabled:opacity-50"
          style={{ color: 'hsl(var(--ink))' }}
        >
          <QrCode size={16} aria-hidden="true" /> Scan Aadhaar QR
        </button>
      </div>

      {showQr && (
        <div className="mt-3">
          <label htmlFor="aadhaar-qr" className="block text-[12px] mb-1.5" style={muted}>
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

      <p role="status" aria-live="polite" className={status ? 'mt-3 text-[12px]' : 'sr-only'} style={muted}>
        {status}
      </p>

      {rows && rows.length > 0 && (
        <section
          aria-label="Address suggestions"
          className="mt-3 rounded-xl px-4 pt-3"
          style={{ background: 'hsl(var(--marigold) / 0.05)', border: '1px solid hsl(var(--marigold) / 0.18)' }}
        >
          <p className="text-[14px] font-medium" style={{ color: 'hsl(var(--ink))' }}>
            {[ready.length && `${ready.length} ready`, toPick.length && `${toPick.length} need your check`].filter(Boolean).join(' · ')}
          </p>

          {ready.length > 0 && (
            <>
              <h3 className="mt-3 flex items-center gap-1.5 text-[13px] font-semibold" style={{ color: 'hsl(var(--confidence))' }}>
                <CheckCircle size={16} weight="bold" aria-hidden="true" /> Ready to apply
              </h3>
              <ul className="mt-1">
                {ready.map((r) => (
                  <ReadyRow key={r.field} row={r} checked={ticked.has(r.field)} onToggle={() => toggle(r.field)} disabled={busy} />
                ))}
              </ul>
            </>
          )}

          {toPick.length > 0 && (
            <div className={ready.length ? 'mt-2 pt-3' : 'mt-3'} style={ready.length ? { borderTop: '1px solid hsl(var(--pt-border-soft, var(--pt-border)))' } : undefined}>
              <h3 className="flex items-center gap-1.5 text-[13px] font-semibold" style={{ color: 'hsl(35 92% 34%)' }}>
                <Warning size={16} weight="bold" aria-hidden="true" /> Pick one
              </h3>
              <ul className="mt-1">
                {toPick.map((r) => (
                  <PickRow key={r.field} row={r} picked={picks[r.field] ?? null} onPick={(v) => pick(r, v)} disabled={busy} />
                ))}
              </ul>
            </div>
          )}

          <div className="mt-2 flex items-center justify-between py-3" style={{ borderTop: '1px solid hsl(var(--pt-border-soft, var(--pt-border)))' }}>
            <button type="button" onClick={dismiss} className="text-[14px] px-1 py-2 transition-opacity hover:opacity-70" style={muted}>
              Dismiss
            </button>
            <button type="button" onClick={() => void apply()} disabled={busy || changeCount === 0} className="btn-marigold">
              {changeCount ? `Apply ${changeCount} change${changeCount === 1 ? '' : 's'}` : 'Pick a value to apply'}
            </button>
          </div>
        </section>
      )}
    </div>
  );
}
