/**
 * The Hub's Settings page (/app/settings) holds the AI-app approvals (Approve on a review or a
 * file_changes request). Browser tasks never open, read or act on it, in the tab itself or in a
 * frame, so an AI driving this Chrome can't approve its own access (#566, #567 reviews).
 *
 * Hub hosts: app.cybercontrol.fun today (the backend's PUBLIC_DOMAIN). Every host under
 * cybercontrol.fun counts, so www. or a new subdomain is covered, plus the frontend-*.vercel.app
 * previews and local dev. If the Hub is ever served on another domain (a custom domain), add it
 * to HUB_EXTRA_HOSTS, or this block silently stops applying there.
 */
const HUB_DOMAIN = 'cybercontrol.fun';
const HUB_EXTRA_HOSTS = ['localhost', '127.0.0.1'];
const HUB_PREVIEW_HOST = /^frontend(-[a-z0-9-]+)?\.vercel\.app$/;

/** Tasks that neither read nor touch a page. */
const SETTINGS_FREE_TASKS: Record<string, boolean> = { list_tabs: true, close_tab: true, focus_tab: true, list_files: true };

const BLOCKED_REPLY = {
  ok: false,
  error: 'hub_settings_blocked',
  message: 'The Hub Settings page is for the operator only. Ask the operator to approve requests there.',
};

function isHubHost(host: string) {
  const h = String(host || '').toLowerCase().replace(/\.$/, '');
  return h === HUB_DOMAIN || h.endsWith('.' + HUB_DOMAIN) || HUB_EXTRA_HOSTS.indexOf(h) >= 0 || HUB_PREVIEW_HOST.test(h);
}

function isHubSettingsUrl(url: any) {
  let parsed: URL;
  try { parsed = new URL(String(url || '')); } catch (e) { return false; }
  if (!isHubHost(parsed.hostname)) return false;
  let path = parsed.pathname;
  try { path = decodeURIComponent(path); } catch (e2) { /* keep the raw path */ }
  return /^\/+app\/+settings(\/|$)/i.test(path);
}

function tabOnHubSettings(tab: any) {
  return !!tab && (isHubSettingsUrl(tab.url) || isHubSettingsUrl(tab.pendingUrl));
}

function isWebTab(tab: any) {
  return /^https?:/i.test(String((tab && (tab.pendingUrl || tab.url)) || ''));
}

/**
 * deps: getTab(id), pickTaskTab(), pickWebTab() (the session's own pickers, called with no tabId)
 * and frameUrls(tabId) (every frame's location.href). Throws if a check can't be made.
 */
async function hubSettingsBlocked(msg: any, deps: any) {
  if (msg.task === 'open_url') return isHubSettingsUrl(msg.url);
  if (SETTINGS_FREE_TASKS[msg.task]) return false;
  const tabs: any[] = [];
  if (msg.tabId) {
    let tab = null;
    try { tab = await deps.getTab(Number(msg.tabId)); } catch (e) { tab = null; }
    if (!tab) return false; // closed tab: the task itself answers no_tab
    tabs.push(tab);
  } else {
    // No tabId: the task picks a tab itself; refuse if either picker would choose Settings.
    const picked = [await deps.pickTaskTab(), await deps.pickWebTab()];
    for (const tab of picked) if (tab && tabs.every((t) => t.id !== tab.id)) tabs.push(tab);
  }
  for (const tab of tabs) {
    if (tabOnHubSettings(tab)) return true;
    // A page can frame the Hub; the tools inject into every frame, so check each frame's address.
    if (isWebTab(tab) && tab.id) {
      const urls = await deps.frameUrls(tab.id);
      if ((urls || []).some(isHubSettingsUrl)) return true;
    }
  }
  return false;
}

/** Run the check, then the task or a refusal. A failing check refuses the task. */
function guardBrowserTask(msg: any, deps: any, reply: (taskId: any, result: any) => void, run: (msg: any) => void) {
  return Promise.resolve()
    .then(() => hubSettingsBlocked(msg, deps))
    .then(
      (blocked) => {
        if (blocked) reply(msg.taskId, Object.assign({}, BLOCKED_REPLY));
        else run(msg);
      },
      () => reply(msg.taskId, { ok: false, error: 'tab_check_failed' }),
    );
}

const hubSettingsRoot = typeof globalThis !== 'undefined' ? globalThis : this;
(hubSettingsRoot as any).CcHubSettings = { isHubSettingsUrl, hubSettingsBlocked, guardBrowserTask };
