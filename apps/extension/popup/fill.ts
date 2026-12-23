/** One fill run: Running, then Result or Error. The fill itself is CcFillOrchestrator.runProductFill. */
import { setState, state } from './state';
import { creds } from './hub';
import { clearMarks, hostOf, isFillable, markBoxes, readPage, snapshotForUndo, undoFill } from './page';
import { fullProfile, saveRecent } from './profiles';
import { buildResult, errorFor } from './result-model';

const VERSION = chrome.runtime.getManifest().version;

/** Progress texts from the orchestrator, in operator words. */
function stepText(raw: string): string {
  const t = String(raw || '').toLowerCase();
  if (t.includes('reading the whole form')) return 'Reading the form and filling it';
  if (t.includes('pipeline unavailable')) return 'Filling in this tab';
  if (t.includes('loading') || t.includes('extracting')) return 'Reading the form';
  if (t.includes('planning') || t.includes('mapping') || t.includes('taught')) return 'Planning the boxes';
  if (t.includes('re-planning')) return 'Checking new boxes';
  if (t.includes('filling')) return 'Filling the boxes';
  if (t.includes('saving')) return 'Saving the result';
  if (t.includes('done')) return 'Done';
  return 'Working';
}

let running = false;

export async function startFill() {
  if (running || !state.selected) return;
  running = true;
  setState({ view: 'running', run: { startedAt: Date.now(), text: 'Getting ready', pct: 10 }, result: null, error: null });
  try {
    const page = await readPage();
    setState({ page });
    if (!page.tabId || !isFillable(page.url)) {
      fail({ code: 'no_tab', title: 'No form page open', body: 'Open the government form page in this window, then fill again.' });
      return;
    }
    state.recents = await saveRecent(state.recents, state.selected.id);
    if (state.lastFill.tabId && state.lastFill.tabId !== page.tabId) await clearMarks(state.lastFill.tabId);
    state.lastFill = { tabId: page.tabId, host: hostOf(page.url) };
    await clearMarks(page.tabId);

    // Stamps this document: page marks later go only to it, not to a page the tab moved to meanwhile.
    const docToken = Date.now().toString(36) + Math.random().toString(36).slice(2);
    await snapshotForUndo(page.tabId, docToken);

    const c = await creds();
    const profile = await fullProfile(state.selected);
    setState({ selected: profile });

    const api = (globalThis as any).CcFillOrchestrator;
    if (!api?.runProductFill) {
      fail({ code: 'orchestrator_missing', title: 'The extension did not load fully', body: 'Reload the extension, then fill again.' });
      return;
    }
    const out = await api.runProductFill({
      tabId: page.tabId,
      profile,
      backendUrl: c.backendUrl,
      accessToken: c.accessToken,
      runtimeVersion: VERSION,
      executionPreference: 'AUTO',
      onProgress: (text: string, pct: number) => {
        if (state.view === 'running') setState({ run: { ...state.run!, text: stepText(text), pct: Number(pct) || state.run!.pct } });
      },
    });

    const records = Array.isArray(out?.records) ? out.records : [];
    if (!out?.ok && !records.length && !(out?.filled > 0)) {
      const e = errorFor(out);
      fail({ ...e, detail: out?.operatorMessage || '' });
      return;
    }
    const model = buildResult(out);
    if (state.lastFill.tabId === page.tabId) await markBoxes(page.tabId, model.checkSelectors, docToken);
    setState({ view: 'result', result: model, run: null });
  } catch (e) {
    console.warn('[CC] fill failed:', e);
    fail({ code: 'fill_exception', title: 'Something went wrong while filling', body: 'Check the page, then fill again.', detail: String((e as Error)?.message || '') });
  } finally {
    running = false;
  }
}

function fail(error: { code: string; title: string; body: string; detail?: string }) {
  setState({ view: 'error', error, run: null });
}

export async function undoLast(): Promise<boolean> {
  if (!state.lastFill.tabId) return false;
  try {
    await undoFill(state.lastFill.tabId);
    if (state.result) setState({ result: { ...state.result, undoable: false } });
    return true;
  } catch (e) {
    console.warn('[CC] undo failed:', e);
    return false;
  }
}

/** Forget the last fill (another customer, or the operator left that tab or site). */
export async function forgetFill() {
  if (state.lastFill.tabId) await clearMarks(state.lastFill.tabId);
  state.lastFill = { tabId: null, host: '' };
  setState({ result: null, error: null });
}

/**
 * The service worker filled more boxes after an OTP/CAPTCHA while the panel was closed
 * (chrome.storage.session ccHumanPauseResult:<tabId>). Returns a line for the operator, or ''.
 */
export async function continueResult(tabId: number, host: string): Promise<{ text: string; tone: 'success' | 'danger' } | null> {
  try {
    if (!chrome.storage?.session) return null;
    const key = 'ccHumanPauseResult:' + tabId;
    const res = (await chrome.storage.session.get(key))[key];
    if (!res) return null;
    await chrome.storage.session.remove(key);
    try { await chrome.action.setBadgeText({ tabId, text: '' }); } catch { /* none */ }
    if (Date.now() - (res.at || 0) > 60 * 60 * 1000 || (res.host && host && res.host !== host)) return null;
    if (res.ok === false && !res.filled) return { text: 'Could not fill the boxes after the code. Press Fill again.', tone: 'danger' };
    let text = `After the code: ${res.filled || 0} more filled`;
    if (res.failed) text += `, ${res.failed} did not take`;
    if (Array.isArray(res.toCheck) && res.toCheck.length) text += `. Check: ${res.toCheck.join(', ')}`;
    if (res.waiting) text += '. Another code is waiting on the page.';
    return { text, tone: res.failed ? 'danger' : 'success' };
  } catch { return null; }
}
