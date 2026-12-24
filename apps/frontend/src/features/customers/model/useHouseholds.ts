import { useCallback, useEffect, useRef, useState } from 'react';
import { customersApi } from './customersApi';
import { errorText, type Household } from './types';

/**
 * Every household of the workspace. Loaded once for the page and kept across customer switches;
 * `reload` keeps the current list on screen while it refreshes.
 */
export function useHouseholds() {
  const [data, setData] = useState<Household[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const alive = useRef(true);

  const reload = useCallback(async () => {
    try {
      const rows = await customersApi.households();
      if (!alive.current) return;
      setData(rows);
      setError('');
    } catch (e) {
      if (alive.current) setError(errorText(e, 'Could not load customers. Check the connection and try again.'));
    } finally {
      if (alive.current) setLoading(false);
    }
  }, []);

  useEffect(() => {
    alive.current = true;
    void reload();
    return () => { alive.current = false; };
  }, [reload]);

  return { data, loading, error, reload };
}
