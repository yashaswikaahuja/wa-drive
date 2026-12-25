/**
 * Dialogs for the Customers page on Radix Dialog: focus is trapped inside, Esc and the overlay
 * close it, focus returns to the button that opened it, and the title names it for screen readers.
 */
import { useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import * as D from '@radix-ui/react-dialog';
import { X } from '@phosphor-icons/react';

export function Dialog({ open, onClose, title, description, children, footer, size = 'sm' }: {
  open: boolean;
  onClose: () => void;
  title: string;
  description?: string;
  children?: ReactNode;
  footer?: ReactNode;
  size?: 'sm' | 'lg';
}) {
  // Record what had focus when the dialog opened (before Radix moves it) and give it back on close.
  const opener = useRef<HTMLElement | null>(null);
  useLayoutEffect(() => { if (open) opener.current = document.activeElement as HTMLElement | null; }, [open]);
  return (
    <D.Root open={open} onOpenChange={(o) => { if (!o) onClose(); }}>
      <D.Portal>
        <D.Overlay className="cx-overlay" />
        <D.Content
          className={`cx-dialog cx-page ${size === 'lg' ? 'lg' : ''}`}
          {...(description ? {} : { 'aria-describedby': undefined })}
          onCloseAutoFocus={(e) => {
            const el = opener.current;
            if (el && el !== document.body && el.isConnected) { e.preventDefault(); el.focus(); }
          }}
          // Start where the operator acts: the first text box, else the first footer button
          // (Cancel on confirm dialogs), not the close icon.
          onOpenAutoFocus={(e) => {
            const root = e.currentTarget as HTMLElement;
            const target = root.querySelector<HTMLElement>('input:not([type="checkbox"]):not([readonly]):not([disabled]), select, textarea')
              || root.querySelector<HTMLElement>('[data-dialog-footer] button:not([disabled])');
            if (target) { e.preventDefault(); target.focus(); }
          }}
        >
          <div className="flex items-start gap-3 px-5 pt-5 pb-3">
            <div className="flex-1 min-w-0">
              <D.Title className="pt-display text-[17px] font-bold hub-ink">{title}</D.Title>
              {description && <D.Description className="text-[13px] hub-muted mt-1">{description}</D.Description>}
            </div>
            <D.Close asChild>
              <button type="button" className="cx-iconbtn sm -mr-1" aria-label="Close"><X size={16} /></button>
            </D.Close>
          </div>
          <div className="px-5 pb-4 overflow-y-auto min-h-0">{children}</div>
          {footer && <div data-dialog-footer className="flex flex-wrap justify-end gap-2 px-5 py-3 border-t" style={{ borderColor: 'hsl(var(--pt-border-soft))' }}>{footer}</div>}
        </D.Content>
      </D.Portal>
    </D.Root>
  );
}

/** Replaces window.confirm: says what will happen, keeps the dialog open while it runs, shows a failure. */
export function ConfirmDialog({ open, onClose, title, body, confirmLabel, danger, onConfirm }: {
  open: boolean;
  onClose: () => void;
  title: string;
  body: string;
  confirmLabel: string;
  danger?: boolean;
  /** Throw to keep the dialog open with the message. */
  onConfirm: () => Promise<void>;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const close = () => { if (!busy) { setError(''); onClose(); } };
  const run = async () => {
    setBusy(true); setError('');
    try { await onConfirm(); setBusy(false); onClose(); } catch (e: any) { setBusy(false); setError(e?.message || 'That did not work. Try again.'); }
  };
  return (
    <Dialog
      open={open}
      onClose={close}
      title={title}
      description={body}
      footer={<>
        <button type="button" className="hub-btn ghost" onClick={close} disabled={busy}>Cancel</button>
        <button type="button" className={`hub-btn ${danger ? 'destructive' : 'primary'}`} onClick={run} disabled={busy}>{busy ? 'Working…' : confirmLabel}</button>
      </>}
    >
      {error && <p role="alert" className="text-[13px]" style={{ color: 'hsl(var(--chaos))' }}>{error}</p>}
    </Dialog>
  );
}
