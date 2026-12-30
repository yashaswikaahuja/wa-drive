/**
 * Pick several of the cafe's files (WhatsApp and uploads) to open in Print Doc, newest first.
 * Shows one customer's files when the start screen has a customer, else every customer's, and
 * the picked files must belong to one customer (the print is saved to that customer).
 */
import { useEffect, useMemo, useRef, useState } from 'react';
import { Check, FilePdf, MagnifyingGlass, SpinnerGap, X } from '@phosphor-icons/react';
import { api, toast } from './hub';
import { isCardType } from './documentPrintLayout';

export type HubFile = {
  id: string;
  fileName?: string;
  customerId?: string;
  customerName?: string;
  timestamp?: string;
  tag?: string;
  source?: string;
  mimeType?: string;
  driveFileId?: string;
};

export type PickedFiles = { driveIds: string[]; phone: string; name: string; docType: string };

const FOCUS = 'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[hsl(var(--marigold))]';
const SHOWN = 60;
export const MAX_PICK = 10;

export const driveIdOf = (f: HubFile) => f.driveFileId || f.id;
const isPdf = (f: HubFile) => (f.mimeType || '').includes('pdf') || /\.pdf$/i.test(f.fileName || '');
/** HEIC/HEIF (iPhone photos): most browsers can't draw them, so they can't be placed here. */
const isHeic = (f: HubFile) => /hei[cf]/i.test(f.mimeType || '') || /\.hei[cf]$/i.test(f.fileName || '');
const isImage = (f: HubFile) => !isHeic(f) && ((f.mimeType || '').startsWith('image/') || /\.(jpe?g|png|webp)$/i.test(f.fileName || ''));
const digits = (s?: string) => (s || '').replace(/\D/g, '').slice(-10);

function when(ts?: string) {
  if (!ts) return '';
  const d = new Date(ts);
  return Number.isNaN(d.getTime()) ? '' : d.toLocaleString(undefined, { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' });
}

/** Thumbnail through the Hub API (signed-in), loaded when the tile is shown. */
function Thumb({ f }: { f: HubFile }) {
  const [url, setUrl] = useState('');
  useEffect(() => {
    if (!isImage(f)) return;
    let gone = false;
    let made = '';
    api.get(`/drive/thumb/${driveIdOf(f)}`, { responseType: 'blob', skipErrorToast: true } as any)
      .then((r) => { if (!gone) { made = URL.createObjectURL(r.data as Blob); setUrl(made); } })
      .catch(() => { /* the name and type still show */ });
    return () => { gone = true; if (made) URL.revokeObjectURL(made); };
  }, [f]);
  if (isPdf(f)) return <FilePdf size={28} aria-hidden style={{ color: 'hsl(var(--pt-muted))' }} />;
  return url ? <img src={url} alt="" className="w-full h-full object-cover" /> : null;
}

export default function PrintDocFilePicker({
  open, phone, cardsOnly, onClose, onPick,
}: {
  open: boolean;
  /** Only this customer's files, when known. */
  phone?: string;
  /** Aadhaar both sides: only ID cards (Aadhaar, PAN, voter ID, ...). */
  cardsOnly?: boolean;
  onClose: () => void;
  onPick: (picked: PickedFiles) => void;
}) {
  const [files, setFiles] = useState<HubFile[] | null>(null);
  const [query, setQuery] = useState('');
  const [chosen, setChosen] = useState<string[]>([]);
  const dialogRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    setChosen([]);
    setQuery('');
    setFiles(null);
    // With a customer, ask the server for theirs only; it matches the stored spelling, so when
    // nothing comes back (91 vs 10 digits) the full list is filtered here by the last 10 digits.
    const load = async () => {
      if (phone) {
        const r = await api.get('/drive/files/ws', { params: { customerId: phone } });
        if (Array.isArray(r.data) && r.data.length) return r.data as HubFile[];
      }
      const all = await api.get('/drive/files/ws');
      return Array.isArray(all.data) ? (all.data as HubFile[]) : [];
    };
    load().then(setFiles).catch(() => { setFiles([]); toast.error('Could not load files'); });
    dialogRef.current?.focus();
  }, [open, phone]);

  const shown = useMemo(() => {
    const q = query.trim().toLowerCase();
    return (files || [])
      .filter((f) => isImage(f) || isPdf(f) || isHeic(f))
      .filter((f) => !phone || digits(f.customerId) === digits(phone))
      .filter((f) => !cardsOnly || isCardType(f.tag))
      .filter((f) => !q || [f.customerName, f.customerId, f.tag, f.fileName].some((v) => (v || '').toLowerCase().includes(q)))
      .sort((a, b) => String(b.timestamp || '').localeCompare(String(a.timestamp || '')))
      .slice(0, SHOWN);
  }, [files, phone, cardsOnly, query]);

  if (!open) return null;
  const byId = new Map((files || []).map((f) => [f.id, f]));
  const toggle = (f: HubFile) => {
    if (isHeic(f)) { toast.error('This iPhone photo (HEIC) cannot open here. Open it in File Manager and save it as JPG.'); return; }
    setChosen((cur) => {
      if (cur.includes(f.id)) return cur.filter((id) => id !== f.id);
      if (cur.length >= MAX_PICK) { toast.error(`At most ${MAX_PICK} files at once`); return cur; }
      const first = cur.length ? byId.get(cur[0]!) : null;
      if (first && digits(first.customerId) !== digits(f.customerId)) {
        toast.error('Pick files of one customer');
        return cur;
      }
      return [...cur, f.id];
    });
  };
  const open_ = () => {
    const picked = chosen.map((id) => byId.get(id)).filter(Boolean) as HubFile[];
    if (!picked.length) return;
    // The cards layout is for the whole document, so only when every page is a card (or the
    // Aadhaar job): one Aadhaar among other papers must not shrink the papers to card size.
    const allCards = picked.every((f) => isCardType(f.tag));
    onPick({
      driveIds: picked.map(driveIdOf),
      phone: picked[0]!.customerId || phone || '',
      name: picked[0]!.customerName || '',
      docType: cardsOnly || allCards ? picked.find((f) => isCardType(f.tag))?.tag || '' : (picked.length === 1 ? picked[0]!.tag || '' : ''),
    });
  };

  return (
    <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/40" onClick={onClose}>
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-label={cardsOnly ? 'Pick the card photos' : 'Pick files'}
        tabIndex={-1}
        data-print-doc-picker="1"
        className="w-full sm:w-[min(92vw,720px)] max-h-[85vh] flex flex-col rounded-t-xl sm:rounded-xl outline-none"
        style={{ background: 'hsl(var(--pt-card))', border: '1px solid hsl(var(--pt-border))', color: 'hsl(var(--pt-ink))' }}
        onClick={(e) => e.stopPropagation()}
        onKeyDown={(e) => {
          if (e.key === 'Escape') { onClose(); return; }
          if (e.key !== 'Tab') return;
          // Keep Tab inside the dialog.
          const items = Array.from(dialogRef.current?.querySelectorAll<HTMLElement>('button:not([disabled]), input') || []);
          if (!items.length) return;
          const first = items[0]!;
          const last = items[items.length - 1]!;
          if (e.shiftKey && (document.activeElement === first || document.activeElement === dialogRef.current)) { e.preventDefault(); last.focus(); }
          else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
        }}
      >
        <div className="flex items-center gap-2 p-3 border-b" style={{ borderColor: 'hsl(var(--pt-border))' }}>
          <h2 className="text-sm font-semibold flex-1">{cardsOnly ? 'Pick the front and back' : 'Pick files'}</h2>
          <button type="button" aria-label="Close" className={`p-1.5 rounded-md ${FOCUS}`} onClick={onClose}><X size={18} /></button>
        </div>
        <label className="flex items-center gap-2 mx-3 mt-3 px-2.5 py-2 rounded-lg border text-sm" style={{ borderColor: 'hsl(var(--pt-border))' }}>
          <MagnifyingGlass size={16} aria-hidden style={{ color: 'hsl(var(--pt-muted))' }} />
          <input
            className="flex-1 bg-transparent outline-none"
            placeholder={phone ? 'Search type or name' : 'Search customer, phone or type'}
            aria-label="Search files"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
        </label>
        <div className="flex-1 min-h-0 overflow-y-auto p-3">
          {files === null ? (
            <p className="flex items-center gap-2 text-sm py-8 justify-center" style={{ color: 'hsl(var(--pt-muted))' }}>
              <SpinnerGap size={18} className="animate-spin" /> Loading files…
            </p>
          ) : shown.length === 0 ? (
            <p role="status" className="text-sm py-8 text-center" style={{ color: 'hsl(var(--pt-muted))' }}>
              {cardsOnly
                ? 'No ID card photos yet. A card photo still marked "Needs type" shows here once its type is set in File Manager.'
                : 'No photos or PDFs yet.'}
            </p>
          ) : (
            <ul className="grid grid-cols-3 sm:grid-cols-4 gap-2" role="list">
              {shown.map((f) => {
                const n = chosen.indexOf(f.id);
                return (
                  <li key={f.id}>
                    <button
                      type="button"
                      aria-pressed={n >= 0}
                      aria-disabled={isHeic(f) || undefined}
                      data-print-doc-pick={f.id}
                      onClick={() => toggle(f)}
                      className={`relative w-full text-left rounded-lg border-2 overflow-hidden ${FOCUS}`}
                      style={{ borderColor: n >= 0 ? 'hsl(var(--marigold))' : 'hsl(var(--pt-border))' }}
                    >
                      <span className="grid place-items-center aspect-[4/3] overflow-hidden" style={{ background: 'hsl(var(--pt-secondary, var(--pt-card)))' }}>
                        <Thumb f={f} />
                      </span>
                      <span className="block px-1.5 py-1 text-[11px] leading-tight">
                        <span className="block font-medium truncate">{f.tag || (isPdf(f) ? 'PDF' : 'Photo')}{isHeic(f) ? ' · HEIC, can’t open' : ''}</span>
                        <span className="block truncate" style={{ color: 'hsl(var(--pt-muted))' }}>
                          {phone ? when(f.timestamp) : `${f.customerName || f.customerId || 'No customer'} · ${when(f.timestamp)}`}
                        </span>
                      </span>
                      {n >= 0 && (
                        <span className="absolute top-1 right-1 grid place-items-center w-5 h-5 rounded-full text-[11px] font-semibold"
                          style={{ background: 'hsl(var(--marigold))', color: 'hsl(var(--marigold-ink, 24 30% 16%))' }}>
                          {n + 1}
                        </span>
                      )}
                    </button>
                  </li>
                );
              })}
            </ul>
          )}
        </div>
        <div className="flex items-center gap-2 p-3 border-t" style={{ borderColor: 'hsl(var(--pt-border))' }}>
          <span className="text-xs flex-1" style={{ color: 'hsl(var(--pt-muted))' }}>
            {chosen.length
              ? `${chosen.length} picked · pages follow this order`
              : cardsOnly ? 'Tap the front first, then the back' : 'Tap files in the order they should print'}
          </span>
          <button type="button" className={`btn-secondary text-sm ${FOCUS}`} onClick={onClose}>Cancel</button>
          <button
            type="button"
            disabled={!chosen.length}
            data-print-doc-pick-open="1"
            className={`text-sm px-3 py-2 rounded-lg font-semibold inline-flex items-center gap-1.5 disabled:opacity-50 ${FOCUS}`}
            style={{ background: 'hsl(var(--marigold))', color: 'hsl(var(--marigold-ink, 24 30% 16%))' }}
            onClick={open_}
          >
            <Check size={16} aria-hidden /> Open {chosen.length > 1 ? `${chosen.length} files` : ''}
          </button>
        </div>
      </div>
    </div>
  );
}
