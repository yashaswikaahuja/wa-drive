/**
 * The one thing to do next for this customer, as a single line with one button:
 * set a document type, read new documents, add missing details, or fill the closest form.
 */
import { useState } from 'react';
import { ArrowRight, Lightning, Tag, Warning } from '@phosphor-icons/react';
import type { Customer } from '../data';
import { bestForms, toRead } from '../store';
import type { Tab } from './CustomerView';
import { ReviewDialog } from './ReviewDialog';

export function NextStep({ customer: c, onGo }: { customer: Customer; onGo: (t: Tab, extra?: Record<string, string>) => void }) {
  const [reading, setReading] = useState<string[] | null>(null);
  const untyped = c.docs.filter((d) => d.kind === 'unknown');
  const unread = toRead(c).filter((d) => d.kind !== 'unknown');
  const best = bestForms(c, 1)[0];

  let icon = <Lightning size={18} weight="fill" aria-hidden />;
  let text: string;
  let action: { label: string; run: () => void } | null;
  let tone = 'hsl(var(--marigold) / 0.12)';

  if (unread.length > 0) {
    text = `${unread.length} ${unread.length === 1 ? 'document is' : 'documents are'} not read yet.`;
    action = { label: 'Read details', run: () => setReading(unread.map((d) => d.id)) };
  } else if (untyped.length > 0) {
    icon = <Tag size={18} weight="fill" aria-hidden />;
    text = `${untyped.length} ${untyped.length === 1 ? 'document needs' : 'documents need'} a type before it can be read.`;
    action = { label: 'Set type', run: () => onGo('docs') };
  } else if (best && best.missing.length === 0) {
    tone = 'hsl(var(--confidence) / 0.12)';
    text = `Ready for ${best.form.short}: all ${best.total} details are saved.`;
    action = { label: `Fill ${best.form.short}`, run: () => onGo('fill', { form: best.form.id }) };
  } else if (best) {
    icon = <Warning size={18} weight="fill" aria-hidden />;
    text = `${best.form.short} needs ${best.missing.length} more ${best.missing.length === 1 ? 'detail' : 'details'}.`;
    action = { label: 'See what is missing', run: () => onGo('fill', { form: best.form.id }) };
  } else {
    text = 'Ask the customer for documents on WhatsApp.';
    action = null;
  }

  return (
    <>
      <div className="mx-4 mb-3 flex items-center gap-3 rounded-xl px-3 py-2.5" style={{ background: tone }} data-next-step>
        <span className="ui-accent shrink-0">{icon}</span>
        <p className="flex-1 text-[14px] font-medium min-w-0">{text}</p>
        {action && (
          <button type="button" className="ui-btn sm primary shrink-0" onClick={action.run}>
            {action.label}<ArrowRight size={14} weight="bold" aria-hidden />
          </button>
        )}
      </div>
      <ReviewDialog customer={c} docIds={reading} onClose={() => setReading(null)} />
    </>
  );
}
