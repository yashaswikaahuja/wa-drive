/** Customer list: one row per person, search by name or phone digits, sort by recent or name. */
import { useMemo, useRef, useState, type KeyboardEvent } from 'react';
import { MagnifyingGlass, Users } from '@phosphor-icons/react';
import { formatPhoneDisplay, phoneDigits } from '../../../shared/phone';
import { ago, initialOf, nameText, personLabel, relationshipLabel, type Household, type Person } from '../model/types';

export interface Row { person: Person; household: Household }
type Sort = 'recent' | 'name';

const MAX_ROWS = 200;

function rowsOf(households: Household[], query: string, sort: Sort): Row[] {
  const q = query.trim().toLowerCase();
  const qDigits = phoneDigits(q);
  const out: Row[] = [];
  for (const household of households) {
    const phoneHit = qDigits.length >= 3 && phoneDigits(household.phone).includes(qDigits);
    for (const person of household.persons || []) {
      if (q && !phoneHit && !personLabel(person).toLowerCase().includes(q) && !nameText(person.name).toLowerCase().includes(q)) continue;
      out.push({ person, household });
    }
  }
  // The server already orders households by their latest change.
  if (sort === 'name') out.sort((a, b) => personLabel(a.person).localeCompare(personLabel(b.person), 'en-IN', { sensitivity: 'base' }));
  return out;
}

export function CustomerList({ households, loading, error, onRetry, selected, onOpen, onNew }: {
  households: Household[];
  loading: boolean;
  error: string;
  onRetry: () => void;
  selected: { phone: string; personId: string } | null;
  onOpen: (row: Row) => void;
  onNew: () => void;
}) {
  const [query, setQuery] = useState('');
  const [sort, setSort] = useState<Sort>('recent');
  const listRef = useRef<HTMLUListElement>(null);
  const rows = useMemo(() => rowsOf(households, query, sort), [households, query, sort]);
  const people = useMemo(() => households.reduce((n, h) => n + (h.persons?.length || 0), 0), [households]);
  const shown = rows.slice(0, MAX_ROWS);

  const rowButtons = () => Array.from(listRef.current?.querySelectorAll<HTMLButtonElement>('.cx-row') || []);
  const onSearchKey = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'ArrowDown') { e.preventDefault(); rowButtons()[0]?.focus(); }
    else if (e.key === 'Enter' && shown.length && query.trim()) { e.preventDefault(); onOpen(shown[0]); }
    else if (e.key === 'Escape' && query) { e.preventDefault(); setQuery(''); }
  };
  const onListKey = (e: KeyboardEvent<HTMLUListElement>) => {
    const items = rowButtons();
    const i = items.indexOf(document.activeElement as HTMLButtonElement);
    if (i < 0) return;
    if (e.key === 'ArrowDown') { e.preventDefault(); items[Math.min(i + 1, items.length - 1)].focus(); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); (i === 0 ? document.getElementById('cx-search') : items[i - 1])?.focus(); }
  };

  const meta = loading ? '' : query.trim()
    ? `${rows.length} match${rows.length === 1 ? '' : 'es'}`
    : `${people} ${people === 1 ? 'person' : 'people'} · ${households.length} ${households.length === 1 ? 'phone' : 'phones'}`;

  let body;
  if (loading) {
    body = (
      <div className="p-3 space-y-3" aria-busy="true" aria-label="Loading customers">
        {[0, 1, 2, 3].map((i) => (
          <div key={i} className="flex items-center gap-3"><div className="hub-skel w-9 h-9" /><div className="flex-1 space-y-1.5"><div className="hub-skel h-3 w-2/3" /><div className="hub-skel h-2.5 w-1/3" /></div></div>
        ))}
      </div>
    );
  } else if (error && !households.length) {
    body = (
      <div role="alert" className="p-6 text-center">
        <p className="text-[14px] font-semibold hub-ink">Could not load customers</p>
        <p className="text-[13px] hub-muted mt-1">{error}</p>
        <button type="button" className="hub-btn mt-3" onClick={onRetry}>Try again</button>
      </div>
    );
  } else if (!households.length) {
    body = (
      <div className="p-6 text-center">
        <Users size={32} className="mx-auto hub-muted" aria-hidden />
        <p className="text-[14px] font-semibold hub-ink mt-2">No customers yet</p>
        <p className="text-[13px] hub-muted mt-1">Add one here, or they appear when they send documents on WhatsApp.</p>
        <button type="button" className="hub-btn primary mt-3" onClick={onNew}>New customer</button>
      </div>
    );
  } else if (!rows.length) {
    body = (
      <div className="p-6 text-center">
        <p className="text-[14px] font-semibold hub-ink">No customer matches “{query.trim()}”</p>
        <p className="text-[13px] hub-muted mt-1">Try the phone digits or another spelling.</p>
        <button type="button" className="hub-btn mt-3" onClick={onNew}>Add as new customer</button>
      </div>
    );
  } else {
    body = (
      <ul ref={listRef} className="cx-list flex-1" aria-label="Customers" onKeyDown={onListKey}>
        {shown.map(({ person, household }) => {
          const name = personLabel(person);
          const family = (household.persons?.length || 1) - 1;
          const current = !!selected && selected.personId === person.id;
          // Only the first person on a phone carries the family count. Imported families often mark
          // everyone "self", so the others show their relationship only when it says something.
          const isOwner = household.persons?.[0]?.id === person.id;
          const rel = person.relationship && person.relationship !== 'self' ? relationshipLabel(person.relationship) : '';
          const chip = isOwner ? (family > 0 ? `+${family} family` : '') : rel;
          return (
            <li key={person.id}>
              <button type="button" className="cx-row" aria-current={current ? 'true' : undefined} onClick={() => onOpen({ person, household })}>
                <span className="cx-avatar" aria-hidden>{initialOf(name)}</span>
                <span className="flex-1 min-w-0">
                  <span className="cx-row-name block">{name}</span>
                  <span className="cx-row-sub block">
                    {formatPhoneDisplay(household.phone)}{person.updatedAt ? ` · ${ago(person.updatedAt)}` : ''}
                  </span>
                </span>
                {chip && <span className="cx-chip" title={`${family + 1} ${family ? 'people' : 'person'} on this phone`}>{chip}</span>}
              </button>
            </li>
          );
        })}
        {rows.length > MAX_ROWS && <li className="px-4 py-3 text-[12px] hub-muted">Showing {MAX_ROWS} of {rows.length}. Type to narrow the list.</li>}
      </ul>
    );
  }

  return (
    <div className="hub-card cx-list-card flex flex-col min-h-0 lg:h-full">
      <div className="cx-list-head p-3 space-y-2.5 border-b" style={{ borderColor: 'hsl(var(--pt-border-soft))' }}>
        <div className="relative">
          <MagnifyingGlass size={16} className="absolute left-3 top-1/2 -translate-y-1/2 hub-muted" aria-hidden />
          <input
            id="cx-search" type="search" className="hub-input cx-search" value={query} onChange={(e) => setQuery(e.target.value)}
            onKeyDown={onSearchKey} placeholder="Name or phone" aria-label="Search customers by name or phone" autoComplete="off" enterKeyHint="search"
          />
        </div>
        <div className="flex items-center justify-between gap-2">
          <span className="text-[12px] hub-muted" aria-live="polite">{meta}</span>
          <div className="hub-seg" role="group" aria-label="Sort customers">
            <button type="button" aria-pressed={sort === 'recent'} onClick={() => setSort('recent')}>Recent</button>
            <button type="button" aria-pressed={sort === 'name'} onClick={() => setSort('name')}>A–Z</button>
          </div>
        </div>
      </div>
      {body}
    </div>
  );
}
