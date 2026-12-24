/**
 * Small signals from pages to the shell (Layout), without a store:
 * - WhatsApp unread total for the menu badge.
 * - "Deep" screens on phones (an open chat) hide the bottom menu so the page owns the bottom edge.
 */
const UNREAD_KEY = 'cc-wa-unread';
export const WA_UNREAD_EVENT = 'cc-wa-unread';

export function readWaUnread(): number {
  try { return parseInt(localStorage.getItem(UNREAD_KEY) || '0', 10) || 0; } catch { return 0; }
}

export function setWaUnread(total: number) {
  try { localStorage.setItem(UNREAD_KEY, String(total)); } catch { /* private mode */ }
  window.dispatchEvent(new Event(WA_UNREAD_EVENT));
}

/** Pages set this while a full-screen phone view (e.g. an open chat) is showing. */
export function setHubDeep(deep: boolean) {
  const el = document.documentElement;
  if (deep) el.dataset.hubDeep = '1';
  else delete el.dataset.hubDeep;
}
