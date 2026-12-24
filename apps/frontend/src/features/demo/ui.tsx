/** Small shared pieces of the /demo prototype: dialog, toasts, document thumbnail, status badge. */
import { useLayoutEffect, useRef, type ReactNode } from 'react';
import { useNavigate } from 'react-router-dom';
import * as D from '@radix-ui/react-dialog';
import { Certificate, IdentificationCard, Image, Question, Signature, X, CreditCard, Student, Money } from '@phosphor-icons/react';
import { DOC_LABEL, type DocKind } from './data';
import { STATUS_LABEL, useDemo, type Status } from './store';

export function Dialog({ open, onClose, title, description, children, footer, wide }: {
  open: boolean; onClose: () => void; title: string; description?: string; children?: ReactNode; footer?: ReactNode; wide?: boolean;
}) {
  const opener = useRef<HTMLElement | null>(null);
  useLayoutEffect(() => { if (open) opener.current = document.activeElement as HTMLElement | null; }, [open]);
  return (
    <D.Root open={open} onOpenChange={(o) => { if (!o) onClose(); }}>
      <D.Portal>
        <D.Overlay className="ui-overlay" />
        <D.Content
          className={`ui-dialog ${wide ? 'wide' : ''}`}
          {...(description ? {} : { 'aria-describedby': undefined })}
          onCloseAutoFocus={(e) => { const el = opener.current; if (el?.isConnected) { e.preventDefault(); el.focus(); } }}
        >
          <div className="flex items-start gap-3 px-5 pt-5 pb-3">
            <div className="flex-1 min-w-0">
              <D.Title className="ui-title text-[18px]">{title}</D.Title>
              {description && <D.Description className="text-[13px] ui-muted mt-1">{description}</D.Description>}
            </div>
            <D.Close asChild><button type="button" className="ui-icon -mr-2 -mt-1" aria-label="Close"><X size={18} /></button></D.Close>
          </div>
          <div className="px-5 pb-4 overflow-y-auto min-h-0">{children}</div>
          {footer && <div className="flex flex-wrap justify-end gap-2 px-5 py-3 border-t" style={{ borderColor: 'hsl(var(--pt-border))' }}>{footer}</div>}
        </D.Content>
      </D.Portal>
    </D.Root>
  );
}

export function Toasts() {
  const toasts = useDemo((s) => s.toasts);
  const drop = useDemo((s) => s.dropToast);
  const navigate = useNavigate();
  return (
    <div className="ui-toasts" role="status" aria-live="polite">
      {toasts.map((t) => (
        <div key={t.id} className="ui-toast">
          <span className="flex-1">{t.text}</span>
          {t.action && <button type="button" className="ui-btn sm" onClick={() => { drop(t.id); navigate(t.action!.to); }}>{t.action.label}</button>}
          <button type="button" className="w-8 h-8 grid place-items-center rounded-lg text-white/70 hover:text-white" onClick={() => drop(t.id)} aria-label="Dismiss"><X size={14} /></button>
        </div>
      ))}
    </div>
  );
}

export function StatusBadge({ status }: { status: Status }) {
  return <span className={`ui-badge ${status}`}>{STATUS_LABEL[status]}</span>;
}

const KIND_STYLE: Record<DocKind, { icon: typeof Image; hue: string }> = {
  aadhaar: { icon: IdentificationCard, hue: '28 80% 52%' },
  pan: { icon: CreditCard, hue: '210 60% 45%' },
  marksheet_10: { icon: Student, hue: '158 45% 38%' },
  marksheet_12: { icon: Student, hue: '170 45% 34%' },
  caste: { icon: Certificate, hue: '280 35% 48%' },
  income: { icon: Money, hue: '45 75% 40%' },
  photo: { icon: Image, hue: '200 25% 45%' },
  signature: { icon: Signature, hue: '220 20% 40%' },
  unknown: { icon: Question, hue: '30 10% 50%' },
};

/** A drawn stand-in for a document photo: coloured card with the type's icon and a few text lines. */
export function DocArt({ kind, small }: { kind: DocKind; small?: boolean }) {
  const { icon: Icon, hue } = KIND_STYLE[kind];
  return (
    <span className="doc-thumb" style={{ background: `hsl(${hue} / 0.1)` }} aria-hidden>
      <span className="flex flex-col items-center gap-2" style={{ color: `hsl(${hue})` }}>
        <Icon size={small ? 22 : 34} weight="duotone" />
        {!small && (
          <span className="flex flex-col items-center gap-1">
            <span className="block h-1.5 w-16 rounded-full" style={{ background: `hsl(${hue} / 0.35)` }} />
            <span className="block h-1.5 w-10 rounded-full" style={{ background: `hsl(${hue} / 0.25)` }} />
          </span>
        )}
      </span>
    </span>
  );
}

export const docLabel = (k: DocKind) => DOC_LABEL[k];
