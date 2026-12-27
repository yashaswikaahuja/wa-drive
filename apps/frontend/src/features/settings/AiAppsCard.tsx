/**
 * Settings -> AI apps: the workspace switches for the Hub tools that AI apps use through the
 * CyberControl MCP server, review requests to approve, and what AI apps did (ADR-0015).
 * API: /api/ai-apps (docs/contracts/operator-mcp.md).
 */
import { useCallback, useEffect, useState } from 'react';
import { Robot } from '@phosphor-icons/react';
import api from '../../shared/api';
import { toast } from '../../shared/toast';

interface AiSettings { toolsEnabled: boolean; writesEnabled: boolean; reviewGrantsEnabled: boolean }
interface Review {
  id: string; clientName: string; categories: string[]; hours: number;
  status: 'pending' | 'approved' | 'denied' | 'revoked' | 'expired';
  requestedAt: string; expiresAt: string | null; requestedBy: string; requestedByName: string;
}
interface Activity { tool: string; outcome: string; targetId: string | null; at: string; userName: string }

const CATEGORY_LABELS: Record<string, string> = {
  customer_identity: 'names',
  government_id: 'ID numbers',
  date_of_birth: 'dates of birth',
  address: 'addresses',
  contact_details: 'phones and emails',
  education: 'education details',
  financial: 'bank and income details',
  document_images: 'document images',
};

/**
 * What a request lets the AI app do, in words: the data it may see, and/or (file_changes) changes,
 * and/or (customer_messages) WhatsApp messages to customers.
 * file_changes is not data: it lets that AI session move files between people and delete an
 * empty person (ADR-0015 item 10), so it is said plainly before anyone approves it.
 */
function requestText(categories: string[], pending: boolean): string {
  const see = categories.filter((c) => c !== 'file_changes' && c !== 'customer_messages');
  const parts: string[] = [];
  if (see.length) parts.push(`${pending ? 'asks to see' : 'can see'} ${see.map((c) => CATEGORY_LABELS[c] || c).join(', ')}`);
  if (categories.includes('file_changes')) {
    parts.push(`${pending ? 'asks to make changes' : 'can make changes'}: set document types and tags, read files again, move files, add, edit, rename and merge people, delete an empty person, add jobs and change their status, make Print Doc PDFs`);
  }
  // customer_messages: the AI app sends WhatsApp messages from the cafe's number, which customers
  // receive at once and cannot be taken back, so it is its own approval and said plainly.
  if (categories.includes('customer_messages')) {
    parts.push(`: send texts to the cafe's customers and send each customer their own files`);
  }
  return parts.join(', and ');
}

const SWITCHES: { key: keyof AiSettings; label: string; on: string; off: string }[] = [
  { key: 'toolsEnabled', label: 'Let AI apps use the Hub', on: 'AI apps can see files, types and status (masked)', off: 'Off: AI apps can only use the browser' },
  { key: 'writesEnabled', label: 'Let AI apps make changes', on: 'Allowed when a person approves each AI session: set document types and tags, read files again, move files, add, edit, rename and merge people, delete an empty person, add jobs and change their status, make Print Doc PDFs', off: 'Off: read only' },
  { key: 'reviewGrantsEnabled', label: 'Allow review requests', on: 'An AI app can ask to see real values and images; you approve each request', off: 'Off (default): everything stays masked' },
];

const time = (iso: string | null) => (iso ? new Date(iso).toLocaleString([], { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }) : '');
const toolLabel = (t: string) => t.replace(/^hub_/, '').replace(/_/g, ' ');

export default function AiAppsCard({ isAdmin, userId, style }: { isAdmin: boolean; userId: string; style?: React.CSSProperties }) {
  const [settings, setSettings] = useState<AiSettings | null>(null);
  const [reviews, setReviews] = useState<Review[]>([]);
  const [activity, setActivity] = useState<Activity[]>([]);
  const [saving, setSaving] = useState<string | null>(null);
  const [unavailable, setUnavailable] = useState(false);

  const load = useCallback(() => {
    const opts = { skipErrorToast: true } as any;
    api.get('/ai-apps/settings', opts).then((r) => { setSettings(r.data); setUnavailable(false); }).catch(() => setUnavailable(true));
    api.get('/ai-apps/reviews', opts).then((r) => setReviews(r.data?.reviews || [])).catch(() => {});
    api.get('/ai-apps/activity?limit=15', opts).then((r) => setActivity(r.data?.activity || [])).catch(() => {});
  }, []);
  useEffect(() => {
    load();
    // Pending requests arrive while an AI app waits: refresh every 15 s.
    const t = setInterval(load, 15_000);
    return () => clearInterval(t);
  }, [load]);

  async function toggle(key: keyof AiSettings) {
    if (!settings) return;
    setSaving(key);
    try {
      const r = await api.put('/ai-apps/settings', { [key]: !settings[key] }, { skipErrorToast: true } as any);
      setSettings(r.data);
      if (key === 'reviewGrantsEnabled') load();
    } catch (e: any) {
      toast.error(e.response?.data?.error === 'admin_only' ? 'Only an admin can change this' : 'Could not save');
    } finally {
      setSaving(null);
    }
  }

  async function decide(id: string, action: 'approve' | 'deny' | 'revoke') {
    setSaving(id);
    try {
      await api.post(`/ai-apps/reviews/${encodeURIComponent(id)}/${action}`, {}, { skipErrorToast: true } as any);
      toast.success(action === 'approve' ? 'Approved' : action === 'deny' ? 'Request denied' : 'Access ended');
      load();
    } catch (e: any) {
      const code = e.response?.data?.error;
      toast.error(code === 'review_grants_disabled' ? 'Turn on review requests first' : code === 'requester_or_admin_only' ? 'Only the person who asked, or an admin, can decide' : code === 'admin_only_for_messages' ? 'Only an admin can allow messages to customers' : 'Could not update the request');
    } finally {
      setSaving(null);
    }
  }

  const open = reviews.filter((r) => r.status === 'pending' || (r.status === 'approved' && r.expiresAt && new Date(r.expiresAt) > new Date()));

  return (
    <section className="hub-card st-card st-wide" style={style} aria-labelledby="st-aiapps">
      <div className="st-cardhead">
        <Robot size={18} aria-hidden />
        <h2 id="st-aiapps">AI apps in the Hub</h2>
      </div>
      <p className="st-hint">
        AI apps connected to CyberControl (MCP) can check WhatsApp and Drive, list files and their document types, and help sort them.
        Customer values are masked unless you approve a review request below.
      </p>
      {unavailable ? (
        <p className="st-hint !pb-4">Not available yet on this server.</p>
      ) : (
        <div className="st-rows">
          {SWITCHES.map((s) => (
            <div className="st-row" key={s.key}>
              <div className="min-w-0 flex-1">
                <p className="st-label" id={`st-aiapps-${s.key}`}>{s.label}</p>
                <p className="st-sub">
                  {!settings ? 'Checking…' : settings[s.key] ? s.on : s.off}
                  {!isAdmin && ' · only an admin can change this'}
                </p>
              </div>
              {isAdmin ? (
                <button
                  type="button" role="switch" className="hub-switch"
                  aria-checked={!!settings?.[s.key]} aria-labelledby={`st-aiapps-${s.key}`}
                  disabled={!settings || saving !== null}
                  onClick={() => toggle(s.key)}
                />
              ) : (
                <span className={`hub-status dot ${settings?.[s.key] ? 'ok' : 'muted'}`}>{settings?.[s.key] ? 'On' : 'Off'}</span>
              )}
            </div>
          ))}

          <div className="st-row !items-start">
            <div className="min-w-0 flex-1">
              <p className="st-label">Review requests</p>
              {open.length === 0 ? (
                <p className="st-sub">No AI app is waiting or has access right now.</p>
              ) : (
                <ul className="mt-2 space-y-2">
                  {open.map((r) => {
                    const mine = r.requestedBy === userId;
                    const canDecide = mine || isAdmin;
                    return (
                      <li key={r.id} className="flex flex-wrap items-center gap-3 rounded-xl px-3 py-2" style={{ background: 'hsl(var(--pt-secondary) / 0.6)' }}>
                        <div className="min-w-0 flex-1">
                          <p className="text-[13px] font-semibold" style={{ color: 'hsl(var(--ink))' }}>
                            {r.clientName} {requestText(r.categories, r.status === 'pending')}
                          </p>
                          <p className="st-sub">
                            {r.status === 'pending'
                              ? `For ${r.hours} h · asked ${time(r.requestedAt)}${r.requestedByName ? ` by ${r.requestedByName}` : ''}`
                              : `Until ${time(r.expiresAt)}`}
                          </p>
                        </div>
                        {canDecide && r.status === 'pending' && (
                          <>
                            <button type="button" className="hub-btn sm primary" disabled={saving !== null || !settings?.reviewGrantsEnabled} onClick={() => decide(r.id, 'approve')}>Approve</button>
                            <button type="button" className="hub-btn sm" disabled={saving !== null} onClick={() => decide(r.id, 'deny')}>Deny</button>
                          </>
                        )}
                        {canDecide && r.status === 'approved' && (
                          <button type="button" className="hub-btn sm danger" disabled={saving !== null} onClick={() => decide(r.id, 'revoke')}>End access</button>
                        )}
                      </li>
                    );
                  })}
                </ul>
              )}
            </div>
          </div>

          <div className="st-row !items-start">
            <div className="min-w-0 flex-1">
              <p className="st-label">Recent AI activity</p>
              {activity.length === 0 ? (
                <p className="st-sub">Nothing yet.</p>
              ) : (
                <ul className="mt-2 space-y-1">
                  {activity.map((a, i) => (
                    <li key={i} className="st-sub flex gap-2">
                      <span className="font-mono text-[12px] shrink-0">{time(a.at)}</span>
                      <span className="truncate">
                        {toolLabel(a.tool)}{a.outcome !== 'ok' ? ` (${a.outcome.replace(/_/g, ' ')})` : ''}{a.userName ? ` · ${a.userName}` : ''}
                      </span>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          </div>
        </div>
      )}
      <p className="st-hint !pt-3 !pb-4">
        Approved access lasts at most 8 hours and only for that AI session. AI apps cannot delete files, send WhatsApp messages or change these settings.
      </p>
    </section>
  );
}
