/** Credentials, Hub links and theme. */

const HUB_FALLBACK = 'https://app.cybercontrol.fun';
export const HUB_APP_PATH = '/app';
const THEME_KEY = 'cc-theme';

export async function creds(): Promise<{ accessToken?: string; backendUrl?: string }> {
  return chrome.storage.local.get(['accessToken', 'backendUrl']);
}

export function apiBase(backendUrl: string): string {
  return String(backendUrl || '').replace(/\/$/, '');
}

/** Hub origin. API host `api.cybercontrol.fun` maps to `app.cybercontrol.fun`. */
export function hubOrigin(backendUrl?: string): string {
  if (!backendUrl) return HUB_FALLBACK;
  const raw = String(backendUrl);
  if (/localhost:3000|127\.0\.0\.1:3000/.test(raw)) return 'http://localhost:5173';
  try {
    const u = new URL(raw);
    if (u.hostname.startsWith('api.')) u.hostname = 'app.' + u.hostname.slice(4);
    return u.origin;
  } catch {
    return HUB_FALLBACK;
  }
}

/** Focus an open Hub tab (or open one) at `path`. */
export async function openHub(path?: string) {
  const data = await chrome.storage.local.get('backendUrl');
  const origin = hubOrigin(data.backendUrl);
  const suffix = !path || path === '/' ? HUB_APP_PATH : (path.startsWith('/') ? path : '/' + path);
  const url = origin + suffix;
  const tabs = await chrome.tabs.query({});
  const existing = tabs.find((t) => t.url?.startsWith(origin));
  if (existing) {
    chrome.tabs.update(existing.id, { active: true, url });
    chrome.windows.update(existing.windowId, { focused: true });
  } else {
    chrome.tabs.create({ url });
  }
}

export function openCustomerInHub(phone: string) {
  return openHub(phone ? '/app/customers/' + encodeURIComponent(phone) : '/app/customers');
}

export function openFilesInHub(phone: string) {
  return openHub(phone ? '/app/files?phone=' + encodeURIComponent(phone) : '/app/files');
}

// ── Theme: follows the Hub setting (chrome.storage.local cc-theme), else the system ──

function resolveTheme(pref: string): string {
  if (pref === 'light' || pref === 'dark') return pref;
  try { return window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light'; } catch { return 'light'; }
}

function applyTheme(pref?: string) {
  const resolved = resolveTheme(pref || 'system');
  document.documentElement.dataset.theme = resolved;
  document.documentElement.style.colorScheme = resolved;
}

async function readTheme() {
  try { applyTheme((await chrome.storage.local.get(THEME_KEY))[THEME_KEY]); } catch { applyTheme('system'); }
}

export async function initTheme() {
  await readTheme();
  try {
    const mq = window.matchMedia('(prefers-color-scheme: dark)');
    mq.addEventListener('change', async () => {
      const data = await chrome.storage.local.get(THEME_KEY);
      if ((data[THEME_KEY] || 'system') === 'system') applyTheme('system');
    });
  } catch { /* old browser */ }
  // The side panel can miss storage events while in the background: read again when shown.
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') void readTheme(); });
  window.addEventListener('focus', () => { void readTheme(); });
  chrome.storage.onChanged.addListener((changes, area) => {
    if (area === 'local' && changes[THEME_KEY]) applyTheme(changes[THEME_KEY].newValue);
  });
}
