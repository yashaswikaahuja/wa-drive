/** Customer list, full profiles, recents and completeness. */
import { apiBase, creds } from './hub';
import { getPhone } from './dom';

const cache = new Map<string, any>();
const inflight = new Map<string, Promise<any>>();

/** Fields most government forms ask for. Used for the "missing in profile" hint only. */
const REQUIRED_FIELDS = ['name', 'father_name', 'dob', 'gender', 'aadhaar_number', 'address', 'state', 'pincode'];
const FIELD_LABEL: Record<string, string> = {
  name: 'Full name', father_name: "Father's name", dob: 'Date of birth', gender: 'Gender',
  aadhaar_number: 'Aadhaar', address: 'Address', state: 'State', pincode: 'PIN code',
};

export function hasDetail(p: any): boolean {
  return !!(p?.data && typeof p.data === 'object' && Object.keys(p.data).length > 0);
}

export function completeness(profile: any): { percent: number; missing: string[]; known: boolean } {
  const data = profile?.data || profile || {};
  const missing: string[] = [];
  let have = 0;
  for (const key of REQUIRED_FIELDS) {
    const val = data[key];
    const v = val && typeof val === 'object' ? val.value : val;
    if (v) have++; else missing.push(FIELD_LABEL[key] || key);
  }
  // List rows are often thin: only claim a percentage when the row carries profile fields.
  const known = hasDetail(profile) || have > 1;
  return { percent: Math.round((have / REQUIRED_FIELDS.length) * 100), missing, known };
}

/** Live socket first (WSS_PROFILES_LIST), HTTPS /profiles as fallback. */
export async function loadProfiles(): Promise<any[]> {
  const viaWss: any = await new Promise((resolve) => {
    const timer = setTimeout(() => resolve({ ok: false, error: 'wss_profiles_timeout' }), 12000);
    chrome.runtime.sendMessage({ type: 'WSS_PROFILES_LIST' }, (resp) => {
      clearTimeout(timer);
      if (chrome.runtime.lastError) resolve({ ok: false, error: chrome.runtime.lastError.message });
      else resolve(resp || { ok: false, error: 'no_response' });
    });
  });
  let list: any[];
  if (viaWss?.ok && Array.isArray(viaWss.profiles)) {
    list = viaWss.profiles;
  } else {
    console.warn('[CC] WSS profiles failed, HTTPS fallback:', viaWss?.error);
    const c = await creds();
    const r = await fetch(apiBase(c.backendUrl) + '/profiles', { headers: { Authorization: 'Bearer ' + c.accessToken } });
    const text = await r.text();
    let body: any;
    try { body = text ? JSON.parse(text) : []; } catch { throw new Error('Bad answer from the server (HTTP ' + r.status + ')'); }
    if (!r.ok) throw new Error((body && body.error) || 'HTTP ' + r.status);
    list = Array.isArray(body) ? body : (body && body.profiles) || [];
  }
  for (const p of list) if (hasDetail(p)) cache.set(p.id, p);
  return list;
}

/** Full profile (with data). Cached; one request per id at a time. */
export async function fullProfile(p: any): Promise<any> {
  if (!p?.id) return p;
  const hit = cache.get(p.id);
  if (hasDetail(hit)) return hit;
  if (hasDetail(p)) { cache.set(p.id, p); return p; }
  if (inflight.has(p.id)) return inflight.get(p.id);
  const job = (async () => {
    try {
      const c = await creds();
      const r = await fetch(c.backendUrl + '/profiles/' + p.id, { headers: { Authorization: 'Bearer ' + c.accessToken } });
      if (r.ok) {
        const full = await r.json();
        cache.set(p.id, full);
        return full;
      }
    } catch (e) { console.warn('[CC] full profile fetch failed:', (e as Error).message); }
    return p;
  })();
  inflight.set(p.id, job);
  try { return await job; } finally { inflight.delete(p.id); }
}

export function cachedProfile(id: string): any { return cache.get(id) || null; }

export async function loadRecents(): Promise<string[]> {
  return (await chrome.storage.local.get('_cc_recents'))._cc_recents || [];
}

export async function saveRecent(recents: string[], id: string): Promise<string[]> {
  const next = [id, ...recents.filter((x) => x !== id)].slice(0, 5);
  await chrome.storage.local.set({ _cc_recents: next });
  return next;
}

export async function rememberSelected(id: string | null) {
  try {
    if (id) await chrome.storage.session.set({ _cc_selected: id });
    else await chrome.storage.session.remove('_cc_selected');
  } catch { /* session storage unavailable */ }
}

export async function readSelected(): Promise<string | null> {
  try { return (await chrome.storage.session.get('_cc_selected'))._cc_selected || null; } catch { return null; }
}

export function matches(p: any, q: string): boolean {
  if (!q) return true;
  return String(p.name || '').toLowerCase().includes(q) || getPhone(p).includes(q);
}
