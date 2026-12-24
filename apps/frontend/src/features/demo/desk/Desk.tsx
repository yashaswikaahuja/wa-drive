/**
 * Desk: who is waiting (left) and everything about one customer (right). From 768 px both are on
 * screen and the first customer opens; on phones the list and the customer are separate screens.
 */
import { useEffect } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { useIsNarrow } from '../../../shared/useIsNarrow';
import { useDemo } from '../store';
import { WaitingList, useSortedCustomers } from './WaitingList';
import { CustomerView } from './CustomerView';

export default function Desk() {
  const { id } = useParams<{ id?: string }>();
  const navigate = useNavigate();
  const phone = useIsNarrow('(max-width: 767px)');
  const sorted = useSortedCustomers();
  const customer = useDemo((s) => s.customers.find((c) => c.id === id));

  useEffect(() => {
    if (!phone && !id && sorted[0]) navigate(`/demo/c/${sorted[0].id}`, { replace: true });
  }, [phone, id, sorted, navigate]);

  useEffect(() => { document.getElementById('demo-main')?.scrollTo(0, 0); }, [id]);

  if (phone) return id && customer ? <CustomerView key={customer.id} customer={customer} /> : <WaitingList selected={null} />;

  return (
    <div className="desk">
      <div className="desk-list"><WaitingList selected={id ?? null} /></div>
      <div className="min-w-0">
        {customer ? <CustomerView key={customer.id} customer={customer} /> : (
          <div className="h-full grid place-items-center p-8 text-center">
            <p className="text-[15px] ui-muted">{id ? 'This customer is not on the desk any more.' : 'No customers yet.'}</p>
          </div>
        )}
      </div>
    </div>
  );
}
