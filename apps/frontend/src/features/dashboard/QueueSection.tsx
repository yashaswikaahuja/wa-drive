/**
 * One list on the Today page ("Needs action" or "Ready to fill"). Rows are whole-row buttons;
 * long lists show the first few and a "Show N more" button.
 */
import { useState, type ReactNode } from 'react';
import { ArrowRight } from '@phosphor-icons/react';
import { queueName, timeAgo, type QueueItem } from './model';

interface Props {
  id: string;
  title: string;
  tone: 'action' | 'ready';
  items: QueueItem[];
  /** Rows shown before "Show N more". */
  limit: number;
  goLabel: string;
  onOpen: (c: QueueItem) => void;
  empty: ReactNode;
  footer?: ReactNode;
}

export function QueueSection({ id, title, tone, items, limit, goLabel, onOpen, empty, footer }: Props) {
  const [all, setAll] = useState(false);
  const shown = all ? items : items.slice(0, limit);
  const hidden = items.length - shown.length;

  return (
    <section className="hub-card overflow-hidden" aria-labelledby={id}>
      <div className="td-section-head">
        <h2 id={id} className="flex items-center gap-2 text-[15px] font-semibold hub-ink">
          <span className={`td-dot ${tone}`} aria-hidden />
          {title}
        </h2>
        <span className="td-count" aria-label={`${items.length} customers`}>{items.length}</span>
      </div>
      {items.length === 0 ? (
        <div className="px-4 pb-5 pt-1 text-[13px] hub-muted">{empty}</div>
      ) : (
        <ul>
          {shown.map((c) => {
            const name = queueName(c);
            return (
              <li key={c.phone}>
                <button type="button" className="td-row" onClick={() => onOpen(c)}>
                  <span className={`td-avatar ${tone === 'ready' ? 'ready' : ''}`} aria-hidden>{name.replace(/^\+\d*\s*/, '')[0]?.toUpperCase() || '?'}</span>
                  <span className="flex-1 min-w-0">
                    <span className="block text-[14px] font-semibold hub-ink truncate">{name}</span>
                    <span className="block text-[12px] hub-muted truncate">{rowMeta(c)}</span>
                  </span>
                  <span className="td-go"><span className="td-go-label">{goLabel}</span><ArrowRight size={13} weight="bold" aria-hidden /></span>
                </button>
              </li>
            );
          })}
        </ul>
      )}
      {hidden > 0 && (
        <button type="button" className="td-more hub-link" onClick={() => setAll(true)}>Show {hidden} more</button>
      )}
      {footer}
    </section>
  );
}

function rowMeta(c: QueueItem): string {
  const parts: string[] = [];
  if (c.status === 'ready') parts.push(`${c.fieldCount} details saved`);
  else if (c.docCount > 0) parts.push(`${c.docCount} ${c.docCount === 1 ? 'document' : 'documents'}${c.status === 'new' ? ', new customer' : ''}`);
  else parts.push('Details not read yet');
  const when = timeAgo(c.lastActivity);
  if (when) parts.push(when);
  return parts.join(' · ');
}
