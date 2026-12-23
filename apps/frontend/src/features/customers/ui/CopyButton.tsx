import { useEffect, useRef, useState } from 'react';
import { Check, CopySimple } from '@phosphor-icons/react';
import { toast } from '../../../shared/toast';

async function writeClipboard(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.setAttribute('readonly', '');
    ta.style.cssText = 'position:fixed;opacity:0';
    document.body.appendChild(ta);
    ta.select();
    let ok = false;
    try { ok = document.execCommand('copy'); } catch { ok = false; }
    ta.remove();
    return ok;
  }
}

/**
 * Small copy icon. The confirmation names the field, never the value: it may be an Aadhaar or
 * account number, and toasts stay on screen for anyone at the counter to read.
 */
export function CopyButton({ value, label }: { value: string; label: string }) {
  const [done, setDone] = useState(false);
  const timer = useRef<number>();
  useEffect(() => () => window.clearTimeout(timer.current), []);
  const copy = async () => {
    const ok = await writeClipboard(value);
    if (!ok) { toast.error(`Could not copy ${label}`); return; }
    toast.success(`${label} copied`);
    setDone(true);
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => setDone(false), 1500);
  };
  return (
    <button type="button" className={`cx-iconbtn sm ${done ? 'done' : ''}`} onClick={copy} aria-label={`Copy ${label}`} title="Copy">
      {done ? <Check size={14} weight="bold" /> : <CopySimple size={14} />}
    </button>
  );
}
