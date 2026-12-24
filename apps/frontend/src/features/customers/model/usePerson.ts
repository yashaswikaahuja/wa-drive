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
  // The person on screen now. A late answer for someone else (a reload after a save on the person
  // the operator just left) must never replace it.
  const want = useRef(personId);
  want.current = personId;

  const load = useCallback(async (id: string, keep: boolean) => {
    const req = ++latest.current;
    if (!keep) { setPerson(null); setLoading(true); setError(''); }
    try {
      const p = await customersApi.person(id);
      if (id !== want.current || (req !== latest.current && !keep)) return;
      setPerson(p);
      setError('');
    } catch (e) {
      if (id !== want.current) return;
      const msg = errorText(e, 'Could not load this profile.');
      setError(msg);
      // A refresh after a save: the save went through, so say the screen may be out of date.
      if (keep) throw new Error('Saved, but the profile did not refresh. Reload the page to see it.');
    } finally {
      if (id === want.current) setLoading(false);
    }
  }, []);

  useEffect(() => { if (personId) void load(personId, false).catch(() => {}); }, [personId, load]);

  const reload = useCallback(() => (personId ? load(personId, true) : Promise.resolve()), [personId, load]);
  return { person, loading, error, reload };
}

/** Files of one phone (all of its people), newest first. Shows the last list at once, then refreshes. */
export function usePhoneFiles(phone: string) {
  const [files, setFiles] = useState<DriveFile[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const load = useCallback(async () => {
    const mine = (all: DriveFile[]) => all.filter((f) => phonesMatch(f.customerId, phone));
    const cached = customersApi.cachedFiles();
    if (cached) { setFiles(mine(cached)); setLoading(false); }
    try {
      setFiles(mine(await customersApi.files()));
      setError('');
    } catch (e) {
      if (!cached) setError(errorText(e, 'Could not load documents.'));
    } finally {
      setLoading(false);
    }
  }, [phone]);

  useEffect(() => { setLoading(true); void load(); }, [load]);
  return { files, loading, error, reload: load, setFiles };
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
