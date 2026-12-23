/** The form page in the active tab: which tab, whether it can be filled, and what we do to it. */
import type { PageInfo } from './state';

const isPageUrl = (u?: string) =>
  !!u && !/^(chrome-extension|chrome|edge|about|devtools):/i.test(u);

/**
 * The active page tab. The side panel stays open across tab switches and often makes
 * currentWindow the wrong context, so prefer lastFocusedWindow and skip non-page tabs.
 */
export async function activeTab(): Promise<any> {
  let tabs = await chrome.tabs.query({ active: true, lastFocusedWindow: true });
  let tab = tabs.find((t) => isPageUrl(t.url)) || tabs[0];
  if (!isPageUrl(tab?.url)) {
    tabs = await chrome.tabs.query({ active: true, currentWindow: true });
    tab = tabs.find((t) => isPageUrl(t.url)) || tabs[0];
  }
  if (!isPageUrl(tab?.url)) {
    const all = await chrome.tabs.query({ lastFocusedWindow: true });
    tab = all.find((t) => t.active && isPageUrl(t.url)) || all.find((t) => isPageUrl(t.url)) || tab;
  }
  if (!isPageUrl(tab?.url)) {
    const any = await chrome.tabs.query({});
    tab = any.find((t) => t.active && isPageUrl(t.url)) || any.find((t) => isPageUrl(t.url)) || tab;
  }
  return tab || null;
}

export function hostOf(url: string): string {
  try { return new URL(url).hostname.replace(/^www\./, ''); } catch { return ''; }
}

/** A page CyberControl may fill: http(s), not the Hub, not localhost. */
export function isFillable(url: string): boolean {
  if (!url || /^(chrome|edge|about|chrome-extension|devtools|file):/i.test(url)) return false;
  let u: URL;
  try { u = new URL(url); } catch { return false; }
  if (u.protocol !== 'http:' && u.protocol !== 'https:') return false;
  const host = u.hostname.replace(/^www\./, '');
  return !['app.cybercontrol.fun', 'cybercontrol.fun', 'localhost', '127.0.0.1'].includes(host);
}

export async function readPage(): Promise<PageInfo> {
  const tab = await activeTab();
  const url = tab?.url || '';
  return { tabId: tab?.id ?? null, url, host: hostOf(url), fillable: isFillable(url) };
}

/** Stamp the document and keep every box's value so Undo can put them back. */
export async function snapshotForUndo(tabId: number, docToken: string) {
  await chrome.scripting.executeScript({
    target: { tabId },
    args: [docToken],
    func: (token) => {
      (window as any).__ccFillDocToken = token;
      const snap = {};
      document.querySelectorAll('input, select, textarea').forEach((el: any, idx) => {
        const key = el.id || el.name || el.getAttribute('formcontrolname') || `anon_${idx}`;
        let selector = '';
        if (el.id) selector = `#${CSS.escape(el.id)}`;
        else if (el.name) selector = `[name="${CSS.escape(el.name)}"]`;
        else if (el.getAttribute('formcontrolname')) selector = `[formcontrolname="${CSS.escape(el.getAttribute('formcontrolname'))}"]`;
        snap[key] = { value: el.value, type: el.type, selector };
      });
      (window as any).__ccUndoSnapshot = snap;
    },
  });
}

export async function undoFill(tabId: number) {
  await clearMarks(tabId);
  await chrome.scripting.executeScript({
    target: { tabId },
    func: () => {
      const snap = (window as any).__ccUndoSnapshot || {};
      for (const info of Object.values(snap) as any[]) {
        const el: any = info.selector ? document.querySelector(info.selector) : null;
        if (!el) continue;
        el.value = info.value;
        el.dispatchEvent(new Event('input', { bubbles: true }));
        el.dispatchEvent(new Event('change', { bubbles: true }));
      }
    },
  });
}

/**
 * Outline boxes to check. An outline goes when the operator edits that box, on Undo, or on the
 * next fill. Only on the document that was filled (docToken).
 */
export async function markBoxes(tabId: number, selectors: string[], docToken: string) {
  if (!tabId || !selectors.length || !docToken) return;
  try {
    await chrome.scripting.executeScript({
      target: { tabId },
      args: [selectors, docToken],
      func: (sels, token) => {
        const w: any = window;
        if (w.__ccFillDocToken !== token) return;
        if (typeof w.__ccClearReviewMarks === 'function') w.__ccClearReviewMarks();
        const resolve = (s) => {
          try {
            const r = (globalThis as any).CcResolveCcSelector;
            return (r && typeof r.resolveCcSelector === 'function' ? r.resolveCcSelector(s) : null) || document.querySelector(s);
          } catch { return null; }
        };
        const marked: any[] = [];
        const unmark = (el) => {
          if (!el.hasAttribute('data-cc-review')) return;
          el.style.outline = el.getAttribute('data-cc-review-prev') || '';
          el.style.outlineOffset = el.getAttribute('data-cc-review-prev-offset') || '';
          el.removeAttribute('data-cc-review');
          el.removeAttribute('data-cc-review-prev');
          el.removeAttribute('data-cc-review-prev-offset');
          el.removeEventListener('input', el.__ccReviewOff);
          el.removeEventListener('change', el.__ccReviewOff);
        };
        for (const s of sels) {
          const el: any = resolve(s);
          if (!el || el.hasAttribute('data-cc-review')) continue;
          el.setAttribute('data-cc-review-prev', el.style.outline || '');
          el.setAttribute('data-cc-review-prev-offset', el.style.outlineOffset || '');
          el.setAttribute('data-cc-review', '1');
          el.style.outline = '2px solid #d97706';
          el.style.outlineOffset = '1px';
          el.__ccReviewOff = () => unmark(el);
          el.addEventListener('input', el.__ccReviewOff);
          el.addEventListener('change', el.__ccReviewOff);
          marked.push(el);
        }
        w.__ccClearReviewMarks = () => { marked.forEach(unmark); w.__ccClearReviewMarks = null; };
      },
    });
  } catch (e) { console.warn('[CC] review marks failed:', (e as Error).message); }
}

export async function clearMarks(tabId: number | null) {
  if (!tabId) return;
  try {
    await chrome.scripting.executeScript({
      target: { tabId },
      func: () => { const w: any = window; if (typeof w.__ccClearReviewMarks === 'function') w.__ccClearReviewMarks(); },
    });
  } catch { /* tab gone or not scriptable */ }
}

/** Scroll the page to one box and flash it. Reads nothing and changes no value. */
export async function showBox(tabId: number | null, selector: string | null): Promise<boolean> {
  if (!tabId || !selector) return false;
  try {
    const [res] = await chrome.scripting.executeScript({
      target: { tabId },
      args: [selector],
      func: (s) => {
        let el: any = null;
        try {
          const r = (globalThis as any).CcResolveCcSelector;
          el = (r && typeof r.resolveCcSelector === 'function' ? r.resolveCcSelector(s) : null) || document.querySelector(s);
        } catch { el = null; }
        if (!el) return false;
        el.scrollIntoView({ block: 'center', behavior: 'smooth' });
        const prev = el.style.boxShadow;
        el.style.boxShadow = '0 0 0 3px #f5821f';
        setTimeout(() => { el.style.boxShadow = prev; }, 1600);
        return true;
      },
    });
    return !!res?.result;
  } catch { return false; }
}
