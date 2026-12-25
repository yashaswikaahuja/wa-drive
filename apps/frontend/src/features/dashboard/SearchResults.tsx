/** Results under the Today search: matching customers (from the queue) and forms (`/forms/search`). */
import { ArrowRight, FileText } from '@phosphor-icons/react';
import { queueName, type FormResult, type QueueItem } from './model';

interface Props {
  search: string;
  searching: boolean;
  failed: boolean;
  forms: FormResult[];
  customers: QueueItem[];
  onCustomer: (c: QueueItem) => void;
  onForm: () => void;
}

export function SearchResults({ search, searching, failed, forms, customers, onCustomer, onForm }: Props) {
  return (
    <div className="td-grid" aria-live="polite">
      <section className="hub-card overflow-hidden" aria-labelledby="td-res-forms">
        <div className="td-section-head"><h2 id="td-res-forms" className="text-[15px] font-semibold hub-ink">Forms</h2></div>
        {searching && forms.length === 0 ? (
          <div className="px-4 pb-4 space-y-2" aria-busy="true" aria-label="Searching forms">
            <div className="hub-skel h-12" /><div className="hub-skel h-12" />
          </div>
        ) : failed ? (
          <p role="alert" className="px-4 pb-5 pt-1 text-[13px] hub-muted">Could not search forms. Check the internet and try again.</p>
        ) : forms.length === 0 ? (
          <p className="px-4 pb-5 pt-1 text-[13px] hub-muted">No form matches "{search}". Try SSC, Railway, NEET or Passport.</p>
        ) : (
          <ul>
            {forms.map((f) => (
              <li key={f.id}>
                <button type="button" className="td-row" onClick={onForm}>
                  <span className="td-avatar" aria-hidden><FileText size={18} /></span>
                  <span className="flex-1 min-w-0">
                    <span className="block text-[14px] font-semibold hub-ink truncate">{f.short_name}</span>
                    <span className="block text-[12px] hub-muted truncate">
                      {f.portal}{f.fill_count > 0 ? ` · filled ${f.fill_count} ${f.fill_count === 1 ? 'time' : 'times'}` : ''}
                    </span>
                  </span>
                  <ArrowRight size={16} className="hub-muted shrink-0" aria-hidden />
                </button>
              </li>
            ))}
          </ul>
        )}
      </section>

      <section className="hub-card overflow-hidden" aria-labelledby="td-res-people">
        <div className="td-section-head"><h2 id="td-res-people" className="text-[15px] font-semibold hub-ink">Customers</h2></div>
        {customers.length === 0 ? (
          <p className="px-4 pb-5 pt-1 text-[13px] hub-muted">No customer matches "{search}".</p>
        ) : (
          <ul>
            {customers.map((c) => {
              const name = queueName(c);
              return (
                <li key={c.phone}>
                  <button type="button" className="td-row" onClick={() => onCustomer(c)}>
                    <span className={`td-avatar ${c.status === 'ready' ? 'ready' : ''}`} aria-hidden>{name.replace(/^\+\d*\s*/, '')[0]?.toUpperCase() || '?'}</span>
                    <span className="flex-1 min-w-0">
                      <span className="block text-[14px] font-semibold hub-ink truncate">{name}</span>
                      <span className="block text-[12px] hub-muted">{c.status === 'ready' ? 'Ready to fill' : 'Needs action'}</span>
                    </span>
                    <ArrowRight size={16} className="hub-muted shrink-0" aria-hidden />
                  </button>
                </li>
              );
            })}
          </ul>
        )}
      </section>
    </div>
  );
}
