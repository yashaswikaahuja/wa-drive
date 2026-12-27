import test from 'node:test';
import assert from 'node:assert/strict';
import './hub-settings.ts';

const { isHubSettingsUrl, hubSettingsBlocked, guardBrowserTask } = (globalThis as any).CcHubSettings;

test('isHubSettingsUrl: Settings on every Hub host and spelling', () => {
  for (const url of [
    'https://app.cybercontrol.fun/app/settings',
    'https://APP.cybercontrol.fun/app/Settings?tab=ai#x',
    'https://app.cybercontrol.fun//app//settings/',
    'https://app.cybercontrol.fun/app/%73ettings',
    'https://app.cybercontrol.fun/app/./settings',
    'https://app.cybercontrol.fun/app/settings/ai',
    'https://www.cybercontrol.fun/app/settings',
    'https://cybercontrol.fun/app/settings',
    'https://app.cybercontrol.fun./app/settings',
    'http://localhost:5173/app/settings',
    'http://127.0.0.1:3000/app/settings',
    'https://frontend-git-x-y.vercel.app/app/settings',
  ]) assert.equal(isHubSettingsUrl(url), true, url);
});

test('isHubSettingsUrl: other pages and other sites are allowed', () => {
  for (const url of [
    'https://app.cybercontrol.fun/app',
    'https://app.cybercontrol.fun/app/settingsx',
    'https://app.cybercontrol.fun/app/files?next=/app/settings',
    'https://example.com/app/settings',
    'https://cybercontrol.fun.example.com/app/settings',
    'https://evilcybercontrol.fun/app/settings',
    'https://landing-x.vercel.app/app/settings',
    'chrome://newtab/',
    'not a url',
    '',
    null,
  ]) assert.equal(isHubSettingsUrl(url), false, String(url));
});

function deps(over: any = {}) {
  return {
    getTab: async (id: number) => ({ id, url: 'https://portal.example.com/form' }),
    pickTaskTab: async () => ({ id: 1, url: 'https://portal.example.com/form' }),
    pickWebTab: async () => ({ id: 1, url: 'https://portal.example.com/form' }),
    frameUrls: async () => ['https://portal.example.com/form'],
    ...over,
  };
}

test('hubSettingsBlocked: open_url checks the address', async () => {
  assert.equal(await hubSettingsBlocked({ task: 'open_url', url: 'https://app.cybercontrol.fun/app/settings' }, deps()), true);
  assert.equal(await hubSettingsBlocked({ task: 'open_url', url: 'https://app.cybercontrol.fun/app' }, deps()), false);
});

test('hubSettingsBlocked: a named tab on Settings, or loading Settings, is refused', async () => {
  const onSettings = deps({ getTab: async (id: number) => ({ id, url: 'https://app.cybercontrol.fun/app/settings' }) });
  assert.equal(await hubSettingsBlocked({ task: 'click', tabId: 9 }, onSettings), true);
  const loading = deps({ getTab: async (id: number) => ({ id, url: 'https://app.cybercontrol.fun/app', pendingUrl: 'https://app.cybercontrol.fun/app/settings' }) });
  assert.equal(await hubSettingsBlocked({ task: 'read_form', tabId: 9 }, loading), true);
  assert.equal(await hubSettingsBlocked({ task: 'read_form', tabId: 9 }, deps()), false);
});

test('hubSettingsBlocked: with no tabId, either picker on Settings refuses', async () => {
  const settings = async () => ({ id: 2, url: 'https://app.cybercontrol.fun/app/settings' });
  assert.equal(await hubSettingsBlocked({ task: 'snapshot' }, deps({ pickTaskTab: settings })), true);
  assert.equal(await hubSettingsBlocked({ task: 'snapshot' }, deps({ pickWebTab: settings })), true);
  assert.equal(await hubSettingsBlocked({ task: 'snapshot' }, deps({ pickTaskTab: async () => null })), false);
});

test('hubSettingsBlocked: Settings framed inside another page is refused', async () => {
  const framed = deps({ frameUrls: async () => ['https://evil.example.com/', 'https://app.cybercontrol.fun/app/settings'] });
  assert.equal(await hubSettingsBlocked({ task: 'click', tabId: 4 }, framed), true);
  assert.equal(await hubSettingsBlocked({ task: 'mouse_click' }, framed), true);
});

test('hubSettingsBlocked: tab-free tasks and closed tabs pass through', async () => {
  const settings = async () => ({ id: 2, url: 'https://app.cybercontrol.fun/app/settings' });
  for (const task of ['list_tabs', 'focus_tab', 'close_tab', 'list_files']) {
    assert.equal(await hubSettingsBlocked({ task, tabId: 2 }, deps({ getTab: settings })), false, task);
  }
  const closed = deps({ getTab: async () => { throw new Error('No tab with id'); } });
  assert.equal(await hubSettingsBlocked({ task: 'click', tabId: 5 }, closed), false);
});

test('hubSettingsBlocked: non-web tabs skip the frame read', async () => {
  let read = 0;
  const d = deps({
    getTab: async (id: number) => ({ id, url: 'chrome://newtab/' }),
    frameUrls: async () => { read++; return []; },
  });
  assert.equal(await hubSettingsBlocked({ task: 'read_form', tabId: 3 }, d), false);
  assert.equal(read, 0);
});

async function guarded(msg: any, d: any) {
  const replies: any[] = [];
  const ran: any[] = [];
  await guardBrowserTask(msg, d, (taskId: any, result: any) => replies.push({ taskId, result }), (m: any) => ran.push(m));
  return { replies, ran };
}

test('guardBrowserTask: refuses Settings, runs other tasks, fails closed when the check throws', async () => {
  const blocked = await guarded({ task: 'click', taskId: 't1', tabId: 2 }, deps({ getTab: async (id: number) => ({ id, url: 'https://app.cybercontrol.fun/app/settings' }) }));
  assert.equal(blocked.ran.length, 0);
  assert.equal(blocked.replies[0].taskId, 't1');
  assert.equal(blocked.replies[0].result.error, 'hub_settings_blocked');

  const allowed = await guarded({ task: 'click', taskId: 't2', tabId: 2 }, deps());
  assert.equal(allowed.ran.length, 1);
  assert.equal(allowed.replies.length, 0);

  const broken = await guarded({ task: 'click', taskId: 't3', tabId: 2 }, deps({ frameUrls: async () => { throw new Error('Cannot access'); } }));
  assert.equal(broken.ran.length, 0);
  assert.deepEqual(broken.replies[0].result, { ok: false, error: 'tab_check_failed' });

  const pickerThrows = await guarded({ task: 'snapshot', taskId: 't4' }, deps({ pickWebTab: async () => { throw new Error('boom'); } }));
  assert.equal(pickerThrows.ran.length, 0);
  assert.equal(pickerThrows.replies[0].result.error, 'tab_check_failed');
});
