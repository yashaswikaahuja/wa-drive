import test from 'node:test';
import assert from 'node:assert/strict';
import { createHubTools } from './hub-tools.ts';
import { respondToMcp } from './mcp-rpc.ts';

const USER = { workspaceId: 'ws-1', userId: 'u-1', mcpSessionId: 'sess-1' };
const TOKEN = 'Bearer mcp-token';

function hub(answers: Array<(url: string, init: any) => Response>, opts: { secret?: string; active?: boolean } = {}) {
  const seen: Array<{ url: string; init: any }> = [];
  let t = 0;
  const tools = createHubTools({
    origin: () => 'http://backend:3000',
    secret: () => opts.secret ?? 's3cret',
    now: () => t,
    sessionActive: async () => opts.active ?? true,
    fetch: (async (url: any, init: any) => {
      seen.push({ url: String(url), init });
      const next = answers.shift();
      if (!next) throw new Error('unexpected call');
      return next(String(url), init);
    }) as any,
  });
  return { tools, seen, advance: (ms: number) => { t += ms; } };
}
const json = (status: number, body: any) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
const HUB_TOOLS = [
  { name: 'hub_status', description: 'status', inputSchema: { type: 'object' }, annotations: { readOnlyHint: true } },
  { name: 'open_url', description: 'a clash', inputSchema: { type: 'object' } },
  { name: 'not a tool' },
];

test('tools are listed from the Hub with both credentials, cached, and junk is dropped', async () => {
  const h = hub([() => json(200, { tools: HUB_TOOLS })]);
  const c = h.tools.forCaller(TOKEN, USER);
  const first = await c.list();
  assert.deepEqual(first.map((t) => t.name), ['hub_status'], 'only well-formed hub_ tools');
  assert.equal(h.seen[0]!.url, 'http://backend:3000/api/operator-mcp/tools');
  assert.equal(h.seen[0]!.init.headers.authorization, TOKEN);
  assert.equal(h.seen[0]!.init.headers['x-operator-mcp-secret'], 's3cret');
  await c.list();
  assert.equal(h.seen.length, 1, 'cached for 5 minutes');
});

test('no secret: no hub tools listed, and calls answer hub_tools_unavailable', async () => {
  const h = hub([], { secret: '' });
  const c = h.tools.forCaller(TOKEN, USER);
  assert.deepEqual(await c.list(), []);
  const r = await c.call('hub_status', {});
  assert.equal(r.isError, true);
  assert.match(r.content[0].text, /hub_tools_unavailable/);
  assert.equal(h.seen.length, 0);
});

test('a revoked session is refused before anything reaches the Hub', async () => {
  const h = hub([], { active: false });
  const r = await h.tools.forCaller(TOKEN, USER).call('hub_status', {});
  assert.match(r.content[0].text, /session_revoked/);
  assert.equal(h.seen.length, 0);
});

test('calls are forwarded unchanged and Hub errors become tool errors', async () => {
  const h = hub([
    (_u, init) => {
      assert.deepEqual(JSON.parse(init.body), { name: 'hub_get_file', arguments: { fileId: 'abc_defghijk' } });
      return json(200, { content: [{ type: 'text', text: '{"ok":true}' }, { type: 'bogus' }], structuredContent: { ok: true } });
    },
    () => json(429, { error: 'rate_limited', retryAfterSec: 12 }),
    () => json(403, { error: 'tools_disabled' }),
    () => json(401, { error: 'unauthorized' }),
    () => json(500, {}),
  ]);
  const c = h.tools.forCaller(TOKEN, USER);
  const ok = await c.call('hub_get_file', { fileId: 'abc_defghijk' });
  assert.deepEqual(ok, { content: [{ type: 'text', text: '{"ok":true}' }], structuredContent: { ok: true }, isError: false });
  assert.match((await c.call('hub_status', {})).content[0].text, /rate_limited.*12/);
  assert.match((await c.call('hub_status', {})).content[0].text, /tools_disabled/);
  assert.match((await c.call('hub_status', {})).content[0].text, /hub_unauthorized/);
  assert.match((await c.call('hub_status', {})).content[0].text, /hub_unavailable/);
});

test('respondToMcp lists hub tools after the browser tools and routes hub_ calls to the Hub', async () => {
  const run = async () => ({ status: 200, payload: { ok: true } });
  const fakeHub = {
    list: async () => [{ name: 'hub_status', description: 'x', inputSchema: { type: 'object' } }, { name: 'open_url', description: 'clash', inputSchema: {} }],
    call: async (name: string, args: any) => ({ content: [{ type: 'text', text: JSON.stringify({ name, args }) }], isError: false }),
  };
  const listed = await respondToMcp({ jsonrpc: '2.0', id: 1, method: 'tools/list' }, 'ws', run as any, undefined, fakeHub);
  const names = listed.body.result.tools.map((t: any) => t.name);
  assert.equal(names[0], 'open_url');
  assert.equal(names.at(-1), 'hub_status');
  assert.equal(names.filter((n: string) => n === 'open_url').length, 1, 'a Hub tool cannot replace a browser tool');
  const called = await respondToMcp({ jsonrpc: '2.0', id: 2, method: 'tools/call', params: { name: 'hub_status', arguments: { a: 1 } } }, 'ws', run as any, undefined, fakeHub);
  assert.deepEqual(JSON.parse(called.body.result.content[0].text), { name: 'hub_status', args: { a: 1 } });
  const noHub = await respondToMcp({ jsonrpc: '2.0', id: 3, method: 'tools/call', params: { name: 'hub_status' } }, 'ws', run as any);
  assert.match(noHub.body.result.content[0].text, /hub_tools_unavailable/);
  const failingList = await respondToMcp({ jsonrpc: '2.0', id: 4, method: 'tools/list' }, 'ws', run as any, undefined, { list: async () => { throw new Error('down'); }, call: fakeHub.call });
  assert.equal(failingList.body.result.tools.some((t: any) => t.name.startsWith('hub_')), false, 'Hub down: browser tools still listed');
});
