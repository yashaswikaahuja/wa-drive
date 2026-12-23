import { useCallback, useEffect, useRef, useState } from 'react';
import { phonesMatch } from '../../../shared/phone';
import { customersApi } from './customersApi';
import { errorText, type DriveFile, type FormReadiness, type PersonDetail } from './types';

/**
 * One person's profile. A new id clears the old profile so a stale one is never shown, and only
 * the latest request may write (switching people fast must not show the previous person).
 */
export function usePerson(personId: string | null) {
  const [person, setPerson] = useState<PersonDetail | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const latest = useRef(0);

  const load = useCallback(async (id: string, keep: boolean) => {
    const req = ++latest.current;
    if (!keep) { setPerson(null); setLoading(true); setError(''); }
    try {
      const p = await customersApi.person(id);
      if (req !== latest.current) return;
      setPerson(p);
      setError('');
    } catch (e) {
      if (req === latest.current) setError(errorText(e, 'Could not load this profile.'));
    } finally {
      if (req === latest.current) setLoading(false);
    }
  }, []);

  useEffect(() => { if (personId) void load(personId, false); }, [personId, load]);

  const reload = useCallback(() => (personId ? load(personId, true) : Promise.resolve()), [personId, load]);
  return { person, loading, error, reload };
}

/** Files of one phone (all of its people), newest first. */
export function usePhoneFiles(phone: string) {
  const [files, setFiles] = useState<DriveFile[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const load = useCallback(async (force: boolean) => {
    try {
      const all = await customersApi.files(force);
      setFiles(all.filter((f) => phonesMatch(f.customerId, phone)));
      setError('');
    } catch (e) {
      setError(errorText(e, 'Could not load documents.'));
    } finally {
      setLoading(false);
    }
  }, [phone]);

  useEffect(() => { setLoading(true); void load(false); }, [load]);
  return { files, loading, error, reload: () => load(true), setFiles };
}

/** Which listed forms this phone's profile can already fill. Per phone, as the server keys it. */
export function useReadiness(phone: string) {
  const [items, setItems] = useState<FormReadiness[]>([]);
  const [failed, setFailed] = useState(false);
  const load = useCallback(async () => {
    try { setItems(await customersApi.readiness(phone)); setFailed(false); } catch { setFailed(true); }
  }, [phone]);
  useEffect(() => { void load(); }, [load]);
  return { items, failed, reload: load };
}
