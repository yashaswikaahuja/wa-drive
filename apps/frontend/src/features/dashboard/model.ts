/** Data for the Today page. Every call is an existing route; no new server contract. */
import { formatPhoneDisplay } from '../../shared/phone';

export interface QueueItem {
  phone: string;
  name: unknown;
  docCount: number;
  lastActivity: string;
  status: 'ready' | 'pending' | 'new';
  fieldCount: number;
}

export interface FormResult { id: string; short_name: string; portal: string; url: string; fill_count: number }

/**
 * The queue's `name` is the profile label, which old imports stored as `{ value }` or as the text
 * "[object Object]". Fall back to the phone so a row is never blank.
 */
export function queueName(c: Pick<QueueItem, 'name' | 'phone'>): string {
  const v = c.name;
  const s = typeof v === 'string' ? v : v && typeof v === 'object' && typeof (v as { value?: unknown }).value === 'string' ? (v as { value: string }).value : '';
  const t = s.trim();
  return t && t !== '[object Object]' && t !== c.phone ? t : formatPhoneDisplay(c.phone);
}

export function timeAgo(ts: string): string {
  if (!ts) return '';
  const d = Date.now() - new Date(ts).getTime();
  if (Number.isNaN(d)) return '';
  if (d < 60_000) return 'just now';
  if (d < 3_600_000) return `${Math.floor(d / 60_000)} min ago`;
  if (d < 86_400_000) return `${Math.floor(d / 3_600_000)} h ago`;
  const days = Math.floor(d / 86_400_000);
  return days === 1 ? 'yesterday' : `${days} days ago`;
}

export const chatUrl = (phone: string) => `/app/whatsapp?phone=${encodeURIComponent(phone)}`;
export const customerUrl = (phone: string) => `/app/customers/${encodeURIComponent(phone)}`;
