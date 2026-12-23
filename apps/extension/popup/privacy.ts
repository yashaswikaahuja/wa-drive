/**
 * AI client (MCP) access to customer profiles: workspace policy, per-session switches and
 * pending read requests the operator approves or rejects.
 */
import { apiBase, creds } from './hub';

export interface PrivacyState {
  enabled: boolean;
  sessions: { sessionId: string; clientName: string; active: boolean }[];
  requests: { id: string; profileLabel: string; clientName: string; fields: string[]; categories: string[] }[];
}

async function call(path: string, init: RequestInit = {}): Promise<any> {
  const c = await creds();
  if (!c.accessToken || !c.backendUrl) throw new Error('Sign in required');
  const res = await fetch(apiBase(c.backendUrl) + path, {
    ...init,
    headers: { Authorization: 'Bearer ' + c.accessToken, ...(init.body ? { 'Content-Type': 'application/json' } : {}) },
  });
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(body.error || 'Request failed (' + res.status + ')');
  return body;
}

export async function loadPrivacy(): Promise<PrivacyState> {
  const [policy, sessions, requests] = await Promise.all([
    call('/privacy/profile-policy'),
    call('/privacy/mcp-sessions'),
    call('/privacy/profile-read-requests'),
  ]);
  return {
    enabled: policy.allowMcpProfileRead === true,
    sessions: (Array.isArray(sessions.sessions) ? sessions.sessions : []).map((s: any) => ({
      sessionId: String(s.sessionId), clientName: String(s.clientName || 'AI client'), active: s.profileAccessEnabled === true,
    })),
    requests: (Array.isArray(requests.requests) ? requests.requests : []).map((r: any) => ({
      id: String(r.id),
      profileLabel: String(r.profileLabel || 'Customer'),
      clientName: String(r.clientName || 'AI client'),
      fields: Array.isArray(r.fields) ? r.fields.map(String) : [],
      categories: Array.isArray(r.dataCategories) ? r.dataCategories.map(String) : [],
    })),
  };
}

export function setSessionAccess(sessionId: string, enabled: boolean) {
  return call('/privacy/mcp-sessions/' + encodeURIComponent(sessionId) + '/profile-access', {
    method: 'PATCH', body: JSON.stringify({ enabled }),
  });
}

export function decideRequest(id: string, approve: boolean, customerInformed: boolean) {
  return call('/privacy/profile-read-requests/' + encodeURIComponent(id) + '/decision', {
    method: 'POST', body: JSON.stringify({ approve, customerInformed: approve && customerInformed }),
  });
}
