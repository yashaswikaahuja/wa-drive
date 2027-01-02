/**
 * Asked before a card's other side is added when it was matched by name only. Two people of one
 * household can share a phone and a name, so the operator looks at the photo and decides. Yes adds
 * it to the card's sheet; No prints the card on its own (and is not asked again for that photo).
 */
import { useEffect, useRef, useState } from 'react';
import { loadDriveBlob } from './printDocBuild';
import type { CardSide } from './cardSides';

const focusRing =
  'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[hsl(var(--marigold))] focus-visible:ring-offset-1 focus-visible:ring-offset-[hsl(var(--pt-card))]';

export default function PrintDocPairDialog({
  siblingId,
  side,
  onAnswer,
}: {
  /** The Drive file that might be the other side. */
  siblingId: string;
  /** The side it would be: 'back' when the card in the document is the front. */
  side: CardSide;
  onAnswer: (add: boolean) => void;
}) {
  const [url, setUrl] = useState('');
  const yesRef = useRef<HTMLButtonElement>(null);
  const dialogRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    let made = '';
    let gone = false;
    loadDriveBlob(siblingId)
      .then((blob) => {
        if (gone) return;
        made = URL.createObjectURL(blob);
        setUrl(made);
      })
      .catch(() => {});
    return () => {
      gone = true;
      if (made) URL.revokeObjectURL(made);
    };
  }, [siblingId]);

  useEffect(() => {
    yesRef.current?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        onAnswer(false);
        return;
      }
      if (e.key !== 'Tab') return;
      const items = Array.from(dialogRef.current?.querySelectorAll<HTMLElement>('button') || []);
      if (!items.length) return;
      const first = items[0]!;
      const last = items[items.length - 1]!;
      if (e.shiftKey && document.activeElement === first) {
        e.preventDefault();
        last.focus();
      } else if (!e.shiftKey && document.activeElement === last) {
        e.preventDefault();
        first.focus();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onAnswer]);

  return (
    <div className="fixed inset-0 z-50 grid place-items-center p-3" data-print-doc-pair="1">
      <div className="absolute inset-0" style={{ background: 'hsl(var(--ink) / 0.55)' }} aria-hidden="true" />
      <div
        ref={dialogRef}
        role="alertdialog"
        aria-modal="true"
        aria-labelledby="print-doc-pair-title"
        aria-describedby="print-doc-pair-text"
        className="relative w-[min(94vw,440px)] max-h-[94vh] overflow-y-auto rounded-xl p-4 shadow-xl flex flex-col gap-3"
        style={{ background: 'hsl(var(--pt-card))', border: '1px solid hsl(var(--pt-border))', color: 'hsl(var(--pt-ink))' }}
      >
        <h2 id="print-doc-pair-title" className="text-sm font-semibold">
          Is this the {side} of the same card?
        </h2>
        <p id="print-doc-pair-text" className="text-xs leading-snug" style={{ color: 'hsl(var(--pt-muted))' }}>
          The card number could not be read on one of them, so this was matched by name only. Two people
          on one phone can have the same name. Check the photo.
        </p>
        <div className="rounded-lg overflow-hidden bg-black/5 grid place-items-center min-h-[140px]" style={{ border: '1px solid hsl(var(--pt-border))' }}>
          {url ? (
            <img src={url} alt={`Possible ${side} of the card`} className="max-h-[40vh] w-auto object-contain" data-print-doc-pair-photo="1" />
          ) : (
            <span className="text-xs" style={{ color: 'hsl(var(--pt-muted))' }}>Opening the photo…</span>
          )}
        </div>
        <div className="flex items-center justify-end gap-2">
          <button
            type="button"
            onClick={() => onAnswer(false)}
            data-print-doc-pair-no="1"
            className={`min-h-[44px] px-4 rounded-md text-sm font-semibold ${focusRing}`}
            style={{ background: 'hsl(var(--pt-secondary))', border: '1px solid hsl(var(--pt-border))', color: 'hsl(var(--pt-ink))' }}
          >
            No, without it
          </button>
          <button
            ref={yesRef}
            type="button"
            onClick={() => onAnswer(true)}
            data-print-doc-pair-yes="1"
            className={`min-h-[44px] px-4 rounded-md text-sm font-semibold ${focusRing}`}
            style={{ background: 'hsl(var(--pt-marigold))', color: 'hsl(var(--pt-marigold-ink, 24 30% 16%))' }}
          >
            Yes, add the {side}
          </button>
        </div>
      </div>
    </div>
  );
}
