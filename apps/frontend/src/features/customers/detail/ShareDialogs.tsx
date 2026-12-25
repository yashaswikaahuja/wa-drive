/** Share a profile with another cafe (a code valid 7 days), and import one shared with this cafe. */
import { useEffect, useState } from 'react';
import { customersApi } from '../model/customersApi';
import { errorText } from '../model/types';
import { CopyButton } from '../ui/CopyButton';
import { Dialog } from '../ui/Dialog';

export function ShareDialog({ open, onClose, personId, personName }: { open: boolean; onClose: () => void; personId: string; personName: string }) {
  const [email, setEmail] = useState('');
  const [phone, setPhone] = useState('');
  const [token, setToken] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  useEffect(() => { if (open) { setEmail(''); setPhone(''); setToken(''); setError(''); } }, [open]);
  const link = token ? `${window.location.origin}/shared/${token}` : '';

  const create = async () => {
    setBusy(true); setError('');
    try { setToken(await customersApi.share(personId, { targetEmail: email.trim() || undefined, targetPhone: phone.trim() || undefined })); }
    catch (e) { setError(errorText(e, 'Could not create a share code. Try again.')); }
    finally { setBusy(false); }
  };

  return (
    <Dialog open={open} onClose={onClose} title={`Share ${personName}`}
      description={token ? 'Send the code or the link. It works for 7 days.' : 'Another cafe can import this profile with a code. Optionally limit it to one recipient.'}
      footer={token
        ? <button type="button" className="hub-btn primary" onClick={onClose}>Done</button>
        : <>
          <button type="button" className="hub-btn ghost" onClick={onClose}>Cancel</button>
          <button type="button" className="hub-btn primary" onClick={create} disabled={busy}>{busy ? 'Creating…' : 'Create share code'}</button>
        </>}>
      {!token ? (
        <div className="space-y-3">
          <div>
            <label htmlFor="cx-share-email" className="block text-[12px] font-semibold hub-ink mb-1">Recipient email (optional)</label>
            <input id="cx-share-email" type="email" className="hub-input" value={email} onChange={(e) => setEmail(e.target.value)} />
          </div>
          <div>
            <label htmlFor="cx-share-phone" className="block text-[12px] font-semibold hub-ink mb-1">Recipient phone (optional)</label>
            <input id="cx-share-phone" inputMode="numeric" className="hub-input" value={phone} onChange={(e) => setPhone(e.target.value)} />
          </div>
          {error && <p role="alert" className="text-[13px]" style={{ color: 'hsl(var(--chaos))' }}>{error}</p>}
        </div>
      ) : (
        <dl className="space-y-3">
          {[['Share code', token], ['Link', link]].map(([label, value]) => (
            <div key={label}>
              <dt className="text-[12px] font-semibold hub-ink mb-1">{label}</dt>
              <dd className="flex items-center gap-1.5">
                <input readOnly className="hub-input font-mono text-[12px]" value={value} aria-label={label} onFocus={(e) => e.target.select()} />
                <CopyButton value={value} label={label} />
              </dd>
            </div>
          ))}
        </dl>
      )}
    </Dialog>
  );
}

export function ImportDialog({ open, onClose, onImported }: { open: boolean; onClose: () => void; onImported: () => void }) {
  const [token, setToken] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [done, setDone] = useState('');
  useEffect(() => { if (open) { setToken(''); setError(''); setDone(''); } }, [open]);
  const run = async () => {
    if (!token.trim()) return;
    setBusy(true); setError('');
    try {
      const r = await customersApi.importShared(token.trim());
      setDone(`Imported ${r.name} with ${r.fieldsImported} details.`);
      onImported();
    } catch (e) { setError(errorText(e, 'Could not import. Check the code and try again.')); }
    finally { setBusy(false); }
  };
  return (
    <Dialog open={open} onClose={onClose} title="Import a shared profile" description="Paste the code another cafe sent you."
      footer={done
        ? <button type="button" className="hub-btn primary" onClick={onClose}>Done</button>
        : <>
          <button type="button" className="hub-btn ghost" onClick={onClose}>Cancel</button>
          <button type="button" className="hub-btn primary" onClick={run} disabled={busy || !token.trim()}>{busy ? 'Importing…' : 'Import'}</button>
        </>}>
      {done ? <p role="status" className="text-[13px]" style={{ color: 'hsl(var(--confidence))' }}>{done}</p> : (
        <>
          <label htmlFor="cx-import-code" className="block text-[12px] font-semibold hub-ink mb-1">Share code</label>
          <input id="cx-import-code" className="hub-input font-mono" value={token} onChange={(e) => setToken(e.target.value)} autoComplete="off"
            onKeyDown={(e) => { if (e.key === 'Enter' && !busy) void run(); }} />
          {error && <p role="alert" className="text-[13px] mt-2" style={{ color: 'hsl(var(--chaos))' }}>{error}</p>}
        </>
      )}
    </Dialog>
  );
}
