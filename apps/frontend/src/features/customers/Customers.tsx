/**
 * Customers page, /app/customers and /app/customers/:phone?person=<id>.
 * From 1024 px the list and the open profile sit side by side, so switching customers keeps the
 * list and its search. Below that the list and the profile are separate screens. The URL is the
 * state: Dashboard and WhatsApp links open a customer directly.
 */
import { useEffect, useRef, useState } from 'react';
import { useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { Plus, Users } from '@phosphor-icons/react';
import PageHeader from '../../shared/PageHeader';
import { phoneDigits, phonesMatch } from '../../shared/phone';
import { useIsNarrow } from '../../shared/useIsNarrow';
import { CustomerDetailPane } from './detail/CustomerDetailPane';
import { useHouseholds } from './model/useHouseholds';
import { CustomerList } from './list/CustomerList';
import { NewCustomerDialog } from './list/NewCustomerDialog';
import './customers.css';

export default function Customers() {
  const { id } = useParams<{ id?: string }>();
  const [params] = useSearchParams();
  const navigate = useNavigate();
  const households = useHouseholds();
  const wide = !useIsNarrow('(max-width: 1023px)');
  const [creating, setCreating] = useState(false);

  const phone = id ? decodeURIComponent(id) : null;
  const personParam = params.get('person');
  // The server keeps "9876543210" and "919876543210" as separate phones. Resolve the household that
  // holds the requested person first, then the exact number, then the loose match.
  const household = phone ? (
    households.data.find((h) => !!personParam && h.persons.some((p) => p.id === personParam))
    || households.data.find((h) => phoneDigits(h.phone) === phoneDigits(phone))
    || households.data.find((h) => phonesMatch(h.phone, phone))
    || null
  ) : null;
  const selectedPersonId = household ? (personParam && household.persons.some((p) => p.id === personParam) ? personParam : household.persons[0]?.id) : null;

  const open = (p: string, personId: string, replace = false) =>
    navigate(`/app/customers/${encodeURIComponent(p)}?person=${encodeURIComponent(personId)}`, { replace });

  const showList = wide || !phone;
  const showDetail = wide || !!phone;

  // Desktop: never leave the right side empty. With no customer in the URL, open the most recent
  // one (the server lists households newest first). Phones keep the list as its own screen.
  const first = households.data[0];
  useEffect(() => {
    if (wide && !phone && !households.loading && first?.persons?.[0]) open(first.phone, first.persons[0].id, true);
  }, [wide, phone, households.loading, first]); // eslint-disable-line react-hooks/exhaustive-deps

  // Phone: going back to the list returns to the row the operator came from.
  // Desktop: a newly opened customer starts at their name, not halfway down the last profile.
  const listScroll = useRef(0);
  const mainEl = () => document.querySelector('main');
  const wasPhone = useRef<string | null>(null);
  useEffect(() => {
    const main = mainEl();
    if (!main) return;
    if (!wide) {
      if (!phone && wasPhone.current) requestAnimationFrame(() => main.scrollTo(0, listScroll.current));
      // A customer opened from halfway down the list starts at their name.
      else if (phone && phone !== wasPhone.current) main.scrollTo(0, 0);
    } else if (phone && phone !== wasPhone.current) {
      const header = document.getElementById('cx-customer-title');
      if (!header || header.getBoundingClientRect().top < 0) main.scrollTo(0, 0);
    }
    wasPhone.current = phone;
  }, [phone, wide]);
  const rememberListScroll = () => { if (!wide) listScroll.current = mainEl()?.scrollTop || 0; };

  let detail = null;
  if (showDetail) {
    if (!phone) {
      detail = (
        <div className="hub-card p-10 text-center">
          <Users size={36} className="mx-auto hub-muted" aria-hidden />
          <p className="text-[15px] font-semibold hub-ink mt-3">Pick a customer</p>
          <p className="text-[13px] hub-muted mt-1">Their details and documents open here.</p>
        </div>
      );
    } else if (households.loading) {
      detail = <div className="space-y-3" aria-busy="true" aria-label="Loading customer"><div className="hub-skel h-36" /><div className="hub-skel h-64" /></div>;
    } else if (!household) {
      detail = (
        <div role={households.error ? 'alert' : undefined} className="hub-card p-6 text-center">
          <p className="text-[15px] font-semibold hub-ink">{households.error ? 'Could not load this customer' : 'Customer not found'}</p>
          <p className="text-[13px] hub-muted mt-1">
            {households.error || <>No one is saved on <span className="font-mono">{phone}</span>. The profile may have been deleted, or it uses another number.</>}
          </p>
          <div className="mt-4 flex justify-center gap-2">
            {households.error && <button type="button" className="hub-btn" onClick={() => void households.reload()}>Try again</button>}
            <button type="button" className="hub-btn primary" onClick={() => navigate('/app/customers')}>All customers</button>
          </div>
        </div>
      );
    } else {
      detail = (
        <CustomerDetailPane
          key={household.phone}
          household={household}
          personParam={personParam}
          showBack={!wide}
          onBack={() => navigate('/app/customers')}
          onSelectPerson={(pid) => open(household.phone, pid, true)}
          reloadHouseholds={households.reload}
          onGone={() => navigate('/app/customers', { replace: true })}
        />
      );
    }
  }

  return (
    <div className="cx-page">
      {showList && (wide ? (
        <PageHeader
          title="Customers"
          subtitle="Find a customer by name or phone."
          actions={<button type="button" className="btn-primary flex items-center gap-2" onClick={() => setCreating(true)}><Plus size={16} aria-hidden /> New customer</button>}
        />
      ) : (
        // Phone: just the title, so the search and the list start on the first screen. New customer
        // is the round button at the bottom right, where the thumb is.
        <>
          <h1 className="pt-display text-[1.5rem] font-bold tracking-tight leading-tight hub-ink mb-3">Customers</h1>
          <button type="button" className="cx-fab" onClick={() => setCreating(true)} aria-label="New customer"><Plus size={20} weight="bold" aria-hidden /><span>New</span></button>
        </>
      ))}
      <div className="cx-split">
        {showList && (
          <div className="cx-list-col">
            <CustomerList
              households={households.data}
              loading={households.loading}
              error={households.error}
              onRetry={() => void households.reload()}
              selected={household && selectedPersonId ? { phone: household.phone, personId: selectedPersonId } : null}
              onOpen={(row) => { rememberListScroll(); open(row.household.phone, row.person.id); }}
              onNew={() => setCreating(true)}
            />
          </div>
        )}
        {detail && <div className="min-w-0">{detail}</div>}
      </div>
      <NewCustomerDialog
        open={creating}
        onClose={() => setCreating(false)}
        households={households.data}
        onCreated={async (p, personId) => { setCreating(false); await households.reload(); open(p, personId); }}
      />
    </div>
  );
}
