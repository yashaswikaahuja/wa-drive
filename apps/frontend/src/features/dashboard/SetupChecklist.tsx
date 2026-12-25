/**
 * First-run setup steps. Hidden once all are done or the operator dismisses it.
 * Renders nothing until every status is known, so a set-up workspace never flashes "incomplete",
 * and remembers completion so later loads skip the status calls.
 */
import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { ArrowRight, CheckCircle, Circle, X } from '@phosphor-icons/react';
import api from '../../shared/api';
import { extensionBridge } from '../../shared/extensionBridge';

const PUBLIC_DOMAIN = String(import.meta.env.VITE_PUBLIC_DOMAIN || 'cybercontrol.fun').replace(/^\./, '');
const SITE_URL = String(import.meta.env.VITE_SITE_URL || `https://${PUBLIC_DOMAIN}`).replace(/\/$/, '');

export function SetupChecklist() {
  const navigate = useNavigate();
  const [cachedComplete] = useState(() => localStorage.getItem('cc-setup-complete') === '1');
  const [dismissed, setDismissed] = useState(() => localStorage.getItem('cc-setup-dismissed') === '1');
  const [extOk, setExtOk] = useState<boolean | null>(cachedComplete ? true : null);
  const [waOk, setWaOk] = useState<boolean | null>(cachedComplete ? true : (localStorage.getItem('cc-wa-connected') === 'true' ? true : null));
  const [driveOk, setDriveOk] = useState<boolean | null>(cachedComplete ? true : (localStorage.getItem('cc-drive-connected') === 'true' ? true : null));

  // Only trust definitive extension states; ignore transient 'unknown' and 'connecting'.
  useEffect(() => extensionBridge.onStatus((s) => {
    if (s === 'connected') setExtOk(true);
    else if (s === 'disconnected') setExtOk(false);
  }), []);

  useEffect(() => {
    if (cachedComplete) return;
    let alive = true;
    api.get('/drive/status').then((r) => {
      const c = !!r.data?.connected;
      localStorage.setItem('cc-drive-connected', c ? 'true' : 'false');
      if (alive) setDriveOk(c);
    }).catch(() => { if (alive) setDriveOk(false); });
    api.get('/whatsapp/status').then((r) => { if (alive) setWaOk(!!r.data?.connected); }).catch(() => { if (alive) setWaOk(false); });
    return () => { alive = false; };
  }, [cachedComplete]);

  const steps = [
    { done: extOk === true, label: 'Install the browser extension', desc: 'Fills government forms for you', action: () => window.open(`${SITE_URL}/#extension`, '_blank', 'noopener') },
    { done: waOk === true, label: 'Connect WhatsApp', desc: 'Customers send documents here', action: () => navigate('/app/whatsapp') },
    { done: driveOk === true, label: 'Connect Google Drive', desc: 'Keeps the files safe', action: () => navigate('/app/settings') },
  ];
  const allKnown = extOk !== null && waOk !== null && driveOk !== null;
  const allDone = steps.every((s) => s.done);
  const doneCount = steps.filter((s) => s.done).length;

  useEffect(() => {
    if (allDone) localStorage.setItem('cc-setup-complete', '1');
    else if (allKnown) localStorage.removeItem('cc-setup-complete');
  }, [allDone, allKnown]);

  if (dismissed || !allKnown || allDone) return null;

  return (
    <section className="hub-card p-4" aria-labelledby="td-setup-title">
      <div className="flex items-start justify-between gap-3 mb-3">
        <div>
          <h2 id="td-setup-title" className="text-[15px] font-semibold hub-ink">Finish setting up</h2>
          <p className="text-[13px] hub-muted">{doneCount} of {steps.length} done</p>
        </div>
        <button
          type="button"
          onClick={() => { localStorage.setItem('cc-setup-dismissed', '1'); setDismissed(true); }}
          className="w-9 h-9 -mr-1 -mt-1 grid place-items-center rounded-lg hub-muted hover:bg-[hsl(var(--pt-secondary))]"
          aria-label="Hide setup steps"
        >
          <X size={16} aria-hidden />
        </button>
      </div>
      <div className="td-steps">
        {steps.map((s) => (
          <button key={s.label} type="button" onClick={s.action} disabled={s.done} className="td-step">
            {s.done
              ? <CheckCircle size={22} weight="fill" className="shrink-0" style={{ color: 'hsl(var(--confidence))' }} aria-hidden />
              : <Circle size={22} className="shrink-0 hub-muted" aria-hidden />}
            <span className="flex-1 min-w-0">
              <span className={`block text-[14px] font-medium ${s.done ? 'hub-muted line-through' : 'hub-ink'}`}>{s.label}</span>
              <span className="block text-[12px] hub-muted">{s.done ? 'Done' : s.desc}</span>
            </span>
            {!s.done && <ArrowRight size={16} className="hub-muted shrink-0" aria-hidden />}
          </button>
        ))}
      </div>
    </section>
  );
}
