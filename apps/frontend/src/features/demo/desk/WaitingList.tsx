/**
 * The waiting list: WhatsApp senders and saved customers in one list, newest work first.
 * Filters: New documents, Needs details, Ready to fill, All.
 */
import { useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { CheckCircle } from '@phosphor-icons/react';
import { STATUS_LABEL, ago, initials, lastActivity, statusOf, useDemo, type Status } from '../store';
import { StatusBadge } from '../ui';

const ORDER: Record<Status, number> = { new: 0, details: 1, ready: 2 };

export function useSortedCustomers() {
  const customers = useDemo((s) => s.customers);
  return useMemo(() => [...customers].sort((a, b) => ORDER[statusOf(a)] - ORDER[statusOf(b)] || lastActivity(b) - lastActivity(a)), [customers]);
}

export function WaitingList({ selected }: { selected: string | null }) {
  const sorted = useSortedCustomers();
  const navigate = useNavigate();
  const [filter, setFilter] = useState<Status | 'all'>('all');
  const counts = useMemo(() => {
    const n: Record<Status, number> = { new: 0, details: 0, ready: 0 };
    sorted.forEach((c) => { n[statusOf(c)] += 1; });
    return n;
  }, [sorted]);
  const shown = filter === 'all' ? sorted : sorted.filter((c) => statusOf(c) === filter);
  const today = new Date().toLocaleDateString('en-IN', { weekday: 'long', day: 'numeric', month: 'long' });

  return (
    <section aria-labelledby="desk-title">
      <div className="desk-listhead">
        <div className="flex items-baseline justify-between gap-2">
          <h1 id="desk-title" className="ui-title text-[22px]">Desk</h1>
          <span className="text-[12px] ui-muted">{today}</span>
        </div>
        <p className="text-[13px] ui-muted mt-0.5">
          {counts.new + counts.details > 0
            ? <><span className="font-semibold ui-ink">{counts.new + counts.details} waiting</span> · {counts.ready} ready to fill</>
            : 'Nothing waiting. New WhatsApp documents show up here.'}
        </p>
        <div className="ui-chips mt-3 -mx-1 px-1" role="group" aria-label="Show">
          <button type="button" className="ui-chip" aria-pressed={filter === 'all'} onClick={() => setFilter('all')}>All <span className="n">{sorted.length}</span></button>
          {(['new', 'details', 'ready'] as Status[]).map((s) => (
            <button key={s} type="button" className="ui-chip" aria-pressed={filter === s} onClick={() => setFilter(filter === s ? 'all' : s)}>
              {STATUS_LABEL[s]} <span className="n">{counts[s]}</span>
            </button>
          ))}
        </div>
      </div>

      {shown.length === 0 ? (
        <div className="p-8 text-center">
          <CheckCircle size={32} weight="fill" className="mx-auto ui-ok" aria-hidden />
          <p className="text-[14px] font-semibold mt-2">Nobody here</p>
          <p className="text-[13px] ui-muted">No customer is "{filter === 'all' ? 'waiting' : STATUS_LABEL[filter]}" right now.</p>
        </div>
      ) : (
        <ul className="ui-list desk-rows">
          {shown.map((c) => {
            const st = statusOf(c);
            const unseen = c.docs.filter((d) => d.unseen).length;
            return (
              <li key={c.id}>
                <button type="button" className="ui-row" aria-current={selected === c.id ? 'true' : undefined} onClick={() => navigate(`/demo/c/${c.id}`)}>
                  <span className="ui-avatar" aria-hidden>{initials(c.name)}</span>
                  <span className="flex-1 min-w-0">
                    <span className="flex items-center gap-2">
                      <span className="text-[15px] font-semibold truncate">{c.name}</span>
                      {unseen > 0 && <span className="ui-dot new" aria-hidden />}
                    </span>
                    <span className="block text-[12.5px] ui-muted truncate">
                      {unseen > 0 ? `${unseen} new ${unseen === 1 ? 'document' : 'documents'}` : `${c.docs.length} ${c.docs.length === 1 ? 'document' : 'documents'}`} · {ago(lastActivity(c))}
                    </span>
                  </span>
                  <StatusBadge status={st} />
                </button>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}
