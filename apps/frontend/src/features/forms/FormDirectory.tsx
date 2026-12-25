/**
 * Find Form page (/app/forms, `?q=` prefills the search). A search, portal chips, then the forms.
 * From 1024 px the list and the open form's details sit side by side (the first result opens);
 * below that the details open under the tapped row.
 */
import { useEffect, useMemo, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { CaretDown, CheckCircle, FileText, MagnifyingGlass, X } from '@phosphor-icons/react';
import api from '../../shared/api';
import { useIsNarrow } from '../../shared/useIsNarrow';
import { FormDetails } from './FormDetails';
import { feeRange, portalInitials, type Form } from './model';
import './forms.css';

export default function FormDirectory() {
  const [params, setParams] = useSearchParams();
  const [search, setSearch] = useState(() => params.get('q') || '');
  const [forms, setForms] = useState<Form[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(false);
  const [portal, setPortal] = useState<string | null>(null);
  const [openId, setOpenId] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);
  const wide = !useIsNarrow('(max-width: 1023px)');

  const q = search.trim();
  useEffect(() => {
    let alive = true;
    setLoading(true);
    const t = setTimeout(async () => {
      try {
        const r = await api.get(`/forms/search?q=${encodeURIComponent(q)}`);
        if (alive) { setForms(Array.isArray(r.data) ? r.data : []); setError(false); }
      } catch {
        if (alive) setError(true);
      }
      if (alive) setLoading(false);
    }, q ? 250 : 0);
    return () => { alive = false; clearTimeout(t); };
  }, [q, attempt]);

  // Keep ?q= in the URL so Back and a shared link return to the same search.
  useEffect(() => {
    const next = new URLSearchParams(params);
    if (q) next.set('q', q); else next.delete('q');
    if (next.toString() !== params.toString()) setParams(next, { replace: true });
  }, [q]); // eslint-disable-line react-hooks/exhaustive-deps

  const portals = useMemo(() => [...new Set(forms.map((f) => f.portal).filter(Boolean))].sort(), [forms]);
  const shown = useMemo(() => (portal && portals.includes(portal) ? forms.filter((f) => f.portal === portal) : forms), [forms, portal, portals]);

  // Desktop never shows an empty right side: the first result opens.
  const open = shown.find((f) => f.id === openId) || (wide ? shown[0] : undefined);

  return (
    <div className="fd-page mx-auto w-full max-w-6xl">
      <header className="mb-1 lg:mb-4">
        <h1 className="pt-display text-[1.5rem] sm:text-[1.65rem] font-bold tracking-tight leading-tight hub-ink">Find a form</h1>
        <p className="text-[13px] hub-muted mt-0.5">Link, documents to bring, photo size and fees.</p>
      </header>

      <div className="fd-searchbar lg:mb-4">
        <div className="relative">
          <MagnifyingGlass size={20} className="absolute left-3.5 top-1/2 -translate-y-1/2 hub-muted pointer-events-none" aria-hidden />
          <input
            type="search" value={search} onChange={(e) => setSearch(e.target.value)}
            onKeyDown={(e) => { if (e.key === 'Escape') setSearch(''); }}
            placeholder="SSC, Railway, Passport, NEET…" aria-label="Search forms" className="fd-search" enterKeyHint="search"
            autoFocus={typeof window !== 'undefined' && window.matchMedia('(pointer: fine)').matches}
          />
          {search && (
            <button type="button" onClick={() => setSearch('')} aria-label="Clear search"
              className="absolute right-2 top-1/2 -translate-y-1/2 w-9 h-9 grid place-items-center rounded-lg hub-muted hover:bg-[hsl(var(--pt-secondary))]">
              <X size={16} aria-hidden />
            </button>
          )}
        </div>
        {portals.length > 1 && (
          <div className="fd-chips" role="group" aria-label="Filter by portal">
            <button type="button" className="hub-chip" aria-pressed={!portal} onClick={() => setPortal(null)}>All</button>
            {portals.map((p) => (
              <button key={p} type="button" className="hub-chip" aria-pressed={portal === p} onClick={() => setPortal(portal === p ? null : p)}>{p}</button>
            ))}
          </div>
        )}
      </div>

      {loading && forms.length === 0 ? (
        <div className="fd-split" aria-busy="true" aria-label="Loading forms">
          <div className="space-y-2"><div className="hub-skel h-16" /><div className="hub-skel h-16" /><div className="hub-skel h-16" /></div>
          <div className="hub-skel h-80 hidden lg:block" />
        </div>
      ) : error && forms.length === 0 ? (
        <div role="alert" className="hub-card p-6 text-center">
          <p className="text-[15px] font-semibold hub-ink">Could not load forms</p>
          <p className="text-[13px] hub-muted mt-1">Check the internet and try again.</p>
          <button type="button" className="btn-primary mt-4" onClick={() => setAttempt((n) => n + 1)}>Try again</button>
        </div>
      ) : shown.length === 0 ? (
        <div className="hub-card p-8 text-center">
          <FileText size={36} className="mx-auto hub-muted" aria-hidden />
          <p className="text-[15px] font-semibold hub-ink mt-3">No form found for "{q}"</p>
          <p className="text-[13px] hub-muted mt-1">Try the portal name, like SSC or Railway.</p>
        </div>
      ) : (
        <div className="fd-split" aria-busy={loading || undefined}>
          <ul className="hub-card overflow-hidden" aria-label="Forms">
            {shown.map((f) => {
              const isOpen = open?.id === f.id;
              return (
                <li key={f.id} className="fd-item">
                  <button
                    type="button" className="fd-row"
                    {...(wide ? { 'aria-current': isOpen ? 'true' : undefined } : { 'aria-expanded': isOpen, 'aria-controls': `fd-d-${f.id}` })}
                    onClick={() => setOpenId(wide ? f.id : isOpen ? null : f.id)}
                  >
                    <span className="fd-badge" aria-hidden>{portalInitials(f.portal)}</span>
                    <span className="flex-1 min-w-0">
                      <span className="block text-[14px] font-semibold hub-ink truncate">{f.short_name}</span>
                      <span className="block text-[12px] hub-muted truncate">{rowMeta(f)}</span>
                    </span>
                    {f.fill_count > 0 && <CheckCircle size={16} weight="fill" className="shrink-0" style={{ color: 'hsl(var(--confidence))' }} aria-label={`Filled ${f.fill_count} times`} />}
                    {!wide && <CaretDown size={16} className={`hub-muted shrink-0 transition-transform ${isOpen ? 'rotate-180' : ''}`} aria-hidden />}
                  </button>
                  {!wide && isOpen && <div id={`fd-d-${f.id}`}><FormDetails f={f} compact /></div>}
                </li>
              );
            })}
          </ul>
          {wide && open && (
            <div className="fd-detail-col">
              <div className="hub-card" aria-live="polite"><FormDetails key={open.id} f={open} /></div>
            </div>
          )}
        </div>
      )}
    </div>
  );
}

function rowMeta(f: Form): string {
  const parts = [f.name !== f.short_name ? f.name : f.portal];
  const fee = feeRange(f.fee);
  if (fee) parts.push(fee);
  return parts.filter(Boolean).join(' · ');
}
