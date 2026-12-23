/** Sign-in check, live connection state and build provenance. */
import { apiBase, creds } from './hub';

export type AuthResult =
  | { kind: 'ok'; operator: string; backendUrl: string; accessToken: string }
  | { kind: 'signed_out' }
  | { kind: 'expired' }
  | { kind: 'offline'; backendUrl: string; accessToken: string };

export async function checkAuth(): Promise<AuthResult> {
  const data = await creds();
  if (!data.accessToken || !data.backendUrl) return { kind: 'signed_out' };
  try {
    const r = await fetch(data.backendUrl + '/auth/me', { headers: { Authorization: 'Bearer ' + data.accessToken } });
    if (!r.ok) return { kind: 'expired' };
    const user = await r.json();
    const operator = String(user.name || user.email || 'Operator').split(' ')[0];
    return { kind: 'ok', operator, backendUrl: data.backendUrl, accessToken: data.accessToken };
  } catch {
    return { kind: 'offline', backendUrl: data.backendUrl, accessToken: data.accessToken };
  }
}

export interface ConnView { tone: 'ok' | 'wait' | 'off'; text: string; title: string }

/** Header pill from the service worker's socket state (chrome.storage.local ccWssState). */
export function connView(wss: any, operator: string): ConnView {
  const st = (wss && wss.state) || 'disconnected';
  if (st === 'connected') return { tone: 'ok', text: operator || 'Connected', title: 'Live connection' };
  if (st === 'connecting' || st === 'reconnecting') {
    return { tone: 'wait', text: st === 'connecting' ? 'Connecting…' : 'Reconnecting…', title: (wss && wss.lastError) || st };
  }
  if (st === 'suspended') return { tone: 'wait', text: 'Server busy', title: (wss && wss.lastError) || 'server unavailable' };
  if (operator) return { tone: 'wait', text: operator, title: 'Signed in, live link reconnecting' };
  return { tone: 'off', text: 'Not connected', title: 'Not connected to CyberControl' };
}

export async function readWss(): Promise<any> {
  try { return (await chrome.storage.local.get('ccWssState')).ccWssState; } catch { return null; }
}

/** Ask the service worker to open its socket (wakes it). */
export function ensureWss() {
  try { chrome.runtime.sendMessage({ type: 'ENSURE_WSS' }, () => void chrome.runtime.lastError); } catch { /* sw gone */ }
}

export interface Provenance { version: string; extCommit: string; svcCommit: string | null; builtAt: string | null; mismatch: boolean }

const short = (s: string | null) => (!s || s === 'development' ? s || 'dev' : String(s).slice(0, 7));

export function provenanceLine(p: Provenance): string {
  let text = `v${p.version} @ ${short(p.extCommit)}`;
  if (p.svcCommit) text += ` · svc ${short(p.svcCommit)}`;
  return text;
}

/** Extension build (build-info.json) and extension-service commit (/extension/health). */
export async function loadProvenance(version: string): Promise<Provenance> {
  let info: any = null;
  try {
    const res = await fetch(chrome.runtime.getURL('build-info.json'));
    info = res.ok ? await res.json() : null;
  } catch { info = null; }
  const extCommit = info?.commit || 'development';
  let svcCommit: string | null = null;
  try {
    const { backendUrl } = await creds();
    if (backendUrl) {
      const hr = await fetch(apiBase(backendUrl) + '/extension/health');
      if (hr.ok) svcCommit = (await hr.json())?.commit || null;
    }
  } catch { /* offline or older service */ }
  const real = (c: string | null) => !!c && c !== 'development';
  const mismatch = real(extCommit) && real(svcCommit) && String(extCommit).slice(0, 7) !== String(svcCommit).slice(0, 7);
  return { version, extCommit, svcCommit, builtAt: info?.built_at || null, mismatch };
}
