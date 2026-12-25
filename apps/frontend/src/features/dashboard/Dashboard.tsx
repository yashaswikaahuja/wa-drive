/**
 * Today page (/app). A search for a form or a customer, the setup steps while they are not done,
 * then two lists from `/dashboard/queue`: customers who need action (documents arrived, details
 * not read) and customers ready to fill. Side by side from 1024 px, one under the other below.
 */
import { useCallback, useEffect, useMemo, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { CheckCircle, MagnifyingGlass, X } from '@phosphor-icons/react';
import api from '../../shared/api';
import { phoneDigits } from '../../shared/phone';
import { chatUrl, customerUrl, queueName, type FormResult, type QueueItem } from './model';
import { QueueSection } from './QueueSection';
import { SearchResults } from './SearchResults';
import { SetupChecklist } from './SetupChecklist';
import './today.css';

export default function Dashboard() {
  const navigate = useNavigate();
  const [queue, setQueue] = useState<QueueItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(false);
  const [search, setSearch] = useState('');
  const [forms, setForms] = useState<FormResult[]>([]);
  const [searching, setSearching] = useState(false);
  const [searchFailed, setSearchFailed] = useState(false);

  const load = useCallback(() => {
    setLoading(true);
    setError(false);
    api.get('/dashboard/queue')
      .then((r) => setQueue(Array.isArray(r.data) ? r.data : []))
      .catch(() => setError(true))
      .finally(() => setLoading(false));
  }, []);
  useEffect(load, [load]);

  const q = search.trim();
  useEffect(() => {
    if (!q) { setForms([]); setSearchFailed(false); return; }
    let alive = true;
    setSearching(true);
    const t = setTimeout(async () => {
      try {
        const r = await api.get(`/forms/search?q=${encodeURIComponent(q)}`);
        if (alive) { setForms(Array.isArray(r.data) ? r.data : []); setSearchFailed(false); }
      } catch {
        if (alive) setSearchFailed(true);
      }
      if (alive) setSearching(false);
    }, 250);
    return () => { alive = false; clearTimeout(t); };
  }, [q]);

  const customerMatches = useMemo(() => {
    if (!q) return [];
    const text = q.toLowerCase();
    const digits = phoneDigits(q);
    return queue.filter((c) => queueName(c).toLowerCase().includes(text) || (digits.length >= 3 && phoneDigits(c.phone).includes(digits))).slice(0, 6);
  }, [q, queue]);

  const needsAction = useMemo(() => queue.filter((c) => c.status !== 'ready'), [queue]);
  const ready = useMemo(() => queue.filter((c) => c.status === 'ready'), [queue]);

  // A customer with documents opens in their WhatsApp chat (to read the documents); one without
  // documents opens on their profile.
  const openAction = (c: QueueItem) => navigate(c.docCount > 0 ? chatUrl(c.phone) : customerUrl(c.phone));
  const openCustomer = (c: QueueItem) => navigate(customerUrl(c.phone));

  const today = new Date().toLocaleDateString('en-IN', { weekday: 'long', day: 'numeric', month: 'long' });

  return (
    <div className="td-page mx-auto w-full max-w-6xl space-y-4 lg:space-y-6">
      <header>
        <h1 className="pt-display text-[1.5rem] sm:text-[1.65rem] font-bold tracking-tight leading-tight hub-ink">Today</h1>
        <p className="text-[13px] hub-muted mt-0.5">
          {today}
          {!loading && !error && needsAction.length > 0 && <> · <span className="font-semibold hub-ink">{needsAction.length} need action</span></>}
        </p>
      </header>

      <div className="relative">
        <MagnifyingGlass size={20} className="absolute left-3.5 top-1/2 -translate-y-1/2 hub-muted pointer-events-none" aria-hidden />
        <input
          type="search"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          onKeyDown={(e) => { if (e.key === 'Escape') setSearch(''); }}
          placeholder="Search a form or a customer"
          aria-label="Search a form (SSC, Railway…) or a customer name or phone"
          className="td-search"
          enterKeyHint="search"
          // Desktop starts typing straight away; on phones the keyboard would cover the lists.
          autoFocus={typeof window !== 'undefined' && window.matchMedia('(pointer: fine)').matches}
        />
        {search && (
          <button type="button" onClick={() => setSearch('')} aria-label="Clear search"
            className="absolute right-2 top-1/2 -translate-y-1/2 w-9 h-9 grid place-items-center rounded-lg hub-muted hover:bg-[hsl(var(--pt-secondary))]">
            <X size={16} aria-hidden />
          </button>
        )}
      </div>

      {q ? (
        <SearchResults
          search={q} searching={searching} failed={searchFailed} forms={forms} customers={customerMatches}
          onCustomer={openCustomer} onForm={() => navigate(`/app/forms?q=${encodeURIComponent(q)}`)}
        />
      ) : (
        <>
          <SetupChecklist />
          {loading && queue.length === 0 ? (
            <div className="td-grid" aria-busy="true" aria-label="Loading today's customers">
              <div className="hub-skel h-64" /><div className="hub-skel h-64 hidden lg:block" />
            </div>
          ) : error ? (
            <div role="alert" className="hub-card p-6 text-center">
              <p className="text-[15px] font-semibold hub-ink">Could not load today's customers</p>
              <p className="text-[13px] hub-muted mt-1">Check the internet and try again.</p>
              <button type="button" className="btn-primary mt-4" onClick={load}>Try again</button>
            </div>
          ) : queue.length === 0 ? (
            <div className="hub-card p-8 text-center">
              <CheckCircle size={36} weight="fill" className="mx-auto" style={{ color: 'hsl(var(--confidence))' }} aria-hidden />
              <p className="text-[15px] font-semibold hub-ink mt-3">Nothing waiting</p>
              <p className="text-[13px] hub-muted mt-1 max-w-xs mx-auto">When a customer sends documents on WhatsApp, they show up here.</p>
            </div>
          ) : (
            <div className="td-grid">
              <QueueSection
                id="td-action" title="Needs action" tone="action" items={needsAction} limit={8}
                goLabel="Open" onOpen={openAction}
                empty="Nothing waiting. New documents from WhatsApp show up here."
              />
              <QueueSection
                id="td-ready" title="Ready to fill" tone="ready" items={ready} limit={6}
                goLabel="Fill form" onOpen={openCustomer}
                empty="Customers with saved details show up here."
                footer={<Link to="/app/customers" className="td-more hub-link block">All customers</Link>}
              />
            </div>
          )}
        </>
      )}
    </div>
  );
}
