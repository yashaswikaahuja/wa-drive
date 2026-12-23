/**
 * Side panel entry. One state (state.ts), one screen at a time (views/*), the frame in shell.ts.
 * Flow: Locked → Pick → Ready → Running → Result | Error, with Profile, Files and Settings as side
 * screens that go back to where they were opened.
 */
import { $, getPhone } from './dom';
import { goBack, onState, openSide, setState, state, type View } from './state';
import { HUB_APP_PATH, initTheme, openCustomerInHub, openFilesInHub, openHub } from './hub';
import { checkAuth, connView, ensureWss, loadProvenance, readWss, type Provenance } from './session';
import { hostOf, readPage, showBox } from './page';
import { cachedProfile, fullProfile, hasDetail, loadProfiles, loadRecents, readSelected, rememberSelected } from './profiles';
import { continueResult, forgetFill, startFill, undoLast } from './fill';
import { revokeThumbs } from './files-data';
import { mountView, paintConn, paintSettingsDot, status, type ViewParts } from './shell';
import { errorView, loadingView, lockedView } from './views/simple';
import { pickQuery, pickView } from './views/pick';
import { readyView } from './views/ready';
import { runningView } from './views/running';
import { resultView } from './views/result';
import { profileView } from './views/profile';
import { clearArmedTiles, filesView } from './views/files';
import { pendingApprovals, settingsView } from './views/settings';

const VERSION = chrome.runtime.getManifest().version;
let provenance: Provenance | null = null;
let mountedView: View | null = null;
let running: (ViewParts & { update: () => void }) | null = null;

// ── Actions ──

async function select(p: any) {
  const cached = cachedProfile(p.id);
  setState({ selected: cached || p, view: 'ready' });
  void rememberSelected(p.id);
  const full = await fullProfile(p);
  if (state.selected?.id === p.id && full !== state.selected) setState({ selected: full });
}

function changeCustomer() {
  void forgetFill();
  void rememberSelected(null);
  revokeThumbs();
  setState({ selected: null, view: 'pick' });
}

async function show(row: { selector: string | null; label: string }) {
  const ok = await showBox(state.lastFill.tabId || state.page.tabId, row.selector);
  if (!ok) status(`Could not find “${row.label}” on the page. It may have moved or closed.`, 'warning');
}

async function undo() {
  const ok = await undoLast();
  status(ok ? 'Fill undone. The boxes have their earlier values again.' : 'Undo did not work on this page.', ok ? 'success' : 'danger');
}

const say = (t: string, tone: any) => status(t, tone);
const phoneOfSelected = () => getPhone(state.selected || {});

async function retryProfiles() {
  setState({ profilesLoading: true, profilesError: '' });
  try {
    const list = await loadProfiles();
    setState({ profiles: list, profilesLoading: false });
  } catch (e) {
    console.error('[CC] loadProfiles', e);
    setState({ profilesLoading: false, profilesError: String((e as Error).message || 'failed') });
  }
}

// ── Rendering ──

function build(view: View): ViewParts {
  switch (view) {
    case 'loading': return loadingView();
    case 'locked': return lockedView(state.locked?.title || 'Sign in to start filling forms', state.locked?.body || '', {
      openHub: () => void openHub(HUB_APP_PATH), retry: () => void boot(),
    });
    case 'pick': return pickView({
      select: (p) => void select(p), retry: () => void retryProfiles(),
      openHub: () => void openHub('/app/customers'), openSettings: () => openSide('settings'),
    }, pickQuery());
    case 'ready': return readyView({
      fill: () => void startFill(), profile: () => openSide('profile'), files: () => openSide('files'),
      completeInHub: () => void openCustomerInHub(phoneOfSelected()),
    });
    case 'running': return (running = runningView());
    case 'result': return resultView(state.result!, {
      show: (r) => void show(r), fillAgain: () => void startFill(), undo: () => void undo(),
      newCustomer: changeCustomer, openFiles: () => openSide('files'),
      completeInHub: () => void openCustomerInHub(phoneOfSelected()),
    });
    case 'error': return errorView(state.error!, { fillAgain: () => void startFill(), newCustomer: changeCustomer });
    case 'profile': return profileView(state.selected, !hasDetail(state.selected), {
      back: goBack, openInHub: () => void openCustomerInHub(phoneOfSelected()),
    });
    case 'files': return filesView(state.selected, { back: goBack, openInHub: () => void openFilesInHub(phoneOfSelected()), say });
    case 'settings': return settingsView(provenance, {
      back: goBack, say, onPending: (n) => { if (n !== state.pendingApprovals) setState({ pendingApprovals: n }); },
    });
  }
}

/** Keys that change what a mounted view shows. Anything else does not remount it. */
const REMOUNT_ON: Partial<Record<View, string[]>> = {
  locked: ['locked'],
  pick: ['profiles', 'profilesLoading', 'profilesError', 'page', 'pendingApprovals'],
  ready: ['page', 'selected'],
  result: ['result'],
  error: ['error'],
  profile: ['selected'],
};

function render(changed: string[]) {
  const view = state.view;
  if (view === mountedView) {
    if (view === 'running' && changed.includes('run')) { running?.update(); return; }
    if (!(REMOUNT_ON[view] || []).some((k) => changed.includes(k))) return;
  }
  if (view !== 'running') running = null;
  mountedView = view;
  if (view !== 'files') revokeThumbsIfLeavingCustomer();
  const parts = build(view);
  mountView(view, parts, state.selected, changeCustomer);
}

let thumbsFor: string | null = null;
function revokeThumbsIfLeavingCustomer() {
  const id = state.selected?.id || null;
  if (thumbsFor && thumbsFor !== id) revokeThumbs();
  thumbsFor = id;
}

// ── Page and connection ──

async function syncPage() {
  try {
    const page = await readPage();
    const left = state.lastFill.tabId && (page.tabId !== state.lastFill.tabId || hostOf(page.url) !== state.lastFill.host);
    if (left && (state.view === 'result' || state.view === 'error')) {
      await forgetFill();
      setState({ page, view: state.selected ? 'ready' : 'pick' });
    } else {
      setState({ page });
    }
    if (page.tabId) {
      const cont = await continueResult(page.tabId, page.host);
      if (cont) status(cont.text, cont.tone);
    }
  } catch { /* tab gone */ }
}

async function paintConnection() {
  paintConn(connView(await readWss(), state.operator));
}

async function refreshApprovals() {
  const n = await pendingApprovals();
  if (n !== state.pendingApprovals) setState({ pendingApprovals: n });
}

onState((changed) => {
  render(changed);
  if (changed.includes('pendingApprovals') || changed.includes('versionMismatch')) {
    const label = state.pendingApprovals ? `${state.pendingApprovals} waiting` : 'build mismatch';
    paintSettingsDot(state.pendingApprovals > 0 || state.versionMismatch, label);
  }
});

async function boot() {
  setState({ view: 'loading', locked: null });
  const auth = await checkAuth();
  if (auth.kind === 'signed_out' || auth.kind === 'expired') {
    paintConn({ tone: 'off', text: auth.kind === 'expired' ? 'Session expired' : 'Signed out', title: 'Not signed in' });
    setState({
      view: 'locked',
      locked: auth.kind === 'expired'
        ? { title: 'Your session expired', body: 'Sign in again in the Hub, then come back to this tab.' }
        : { title: 'Sign in to start filling forms', body: 'Open the Hub, sign in as the cafe account, then come back to this tab.' },
    });
    return;
  }
  state.operator = auth.kind === 'ok' ? auth.operator : '';
  await paintConnection();
  ensureWss();
  const [recents, page, selectedId] = await Promise.all([loadRecents(), readPage(), readSelected()]);
  setState({ recents, page, view: 'pick', profilesLoading: true });
  await retryProfiles();
  const restored = selectedId ? state.profiles.find((p) => p.id === selectedId) : null;
  if (restored && state.view === 'pick') void select(restored);
  void refreshApprovals();
}

// ── Wiring ──

$('settings-btn')!.addEventListener('click', () => (state.view === 'settings' ? goBack() : openSide('settings')));
$('hub-btn')!.addEventListener('click', () => void openHub(HUB_APP_PATH));

document.addEventListener('keydown', (e) => {
  if (e.key !== 'Escape' || e.defaultPrevented) return;
  if (['profile', 'files', 'settings'].includes(state.view)) { e.preventDefault(); goBack(); }
  else if (state.view === 'ready') { e.preventDefault(); changeCustomer(); }
});

chrome.storage.onChanged.addListener((changes, area) => {
  if (area === 'local' && changes.ccWssState) void paintConnection();
  if (area === 'local' && (changes.accessToken || changes.backendUrl)) void boot();
});

chrome.tabs?.onActivated?.addListener(() => void syncPage());
chrome.tabs?.onUpdated?.addListener((tabId, info) => {
  if (info.status !== 'complete' && !info.url) return;
  chrome.tabs.query({ active: true, currentWindow: true }).then(([active]) => {
    if (active?.id === tabId) void syncPage();
  }).catch(() => {});
});

chrome.runtime.onMessage.addListener((msg) => {
  if (!msg || msg.type !== 'cc_file_placed') return;
  if (msg.ok) { clearArmedTiles(); status('Placed ' + (msg.fileName || 'the file'), 'success'); }
  else if (msg.error === 'open_a_form_page') status('Open a form page to place this file', 'danger');
  else if (msg.error) status(String(msg.error), 'danger');
});

setInterval(() => { if (document.visibilityState === 'visible' && state.view !== 'locked') void refreshApprovals(); }, 30000);

void initTheme();
void loadProvenance(VERSION).then((p) => { provenance = p; setState({ versionMismatch: p.mismatch }); });
void boot();
