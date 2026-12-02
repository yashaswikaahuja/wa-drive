import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import jwt from 'jsonwebtoken';
import { JWT_SECRET, signPurposeToken } from '@cybercontrol/backend-core';
import { getIO, setupSocket, workspaceFromToken } from './index.js';

// Speaks the Engine.IO v4 / Socket.IO v5 wire format over Node's built-in WebSocket, so the test
// needs no client library: "0{..}" open, "40{auth}" connect, "40{sid}" ok, "44{..}" refused,
// "42[event, data]" an event, "2"/"3" ping/pong.
type Client = { events: any[][]; status: 'ok' | 'refused' | 'pending'; ws: WebSocket; send: (evt: string, data: any) => void };

const login = (workspaceId: string) => jwt.sign({ userId: `u-${workspaceId}`, workspaceId, role: 'admin' }, JWT_SECRET);

let server: http.Server;
let port = 0;

test.before(async () => {
  server = http.createServer();
  setupSocket(server);
  await new Promise<void>((r) => server.listen(0, r));
  port = (server.address() as AddressInfo).port;
});

test.after(() => {
  getIO().close();
  server.close();
});

function connect(auth: Record<string, unknown> | null, query = ''): Promise<Client> {
  return new Promise((resolve) => {
    const ws = new WebSocket(`ws://127.0.0.1:${port}/socket.io/?EIO=4&transport=websocket${query}`);
    const c: Client = { events: [], status: 'pending', ws, send: (evt, data) => ws.send('42' + JSON.stringify([evt, data])) };
    ws.onmessage = (m) => {
      const s = String(m.data);
      if (s.startsWith('0{')) ws.send('40' + (auth ? JSON.stringify(auth) : ''));
      else if (s === '2') ws.send('3');
      else if (s.startsWith('40')) { c.status = 'ok'; resolve(c); }
      else if (s.startsWith('44')) { c.status = 'refused'; resolve(c); }
      else if (s.startsWith('42')) c.events.push(JSON.parse(s.slice(2)));
    };
    ws.onerror = () => { c.status = 'refused'; resolve(c); };
  });
}

const settle = () => new Promise((r) => setTimeout(r, 150));

test('only Hub logins can connect', async () => {
  assert.equal((await connect(null)).status, 'refused');
  assert.equal((await connect({ token: 'garbage' })).status, 'refused');
  assert.equal((await connect({ token: jwt.sign({ workspaceId: 'ws-a' }, 'other-secret') })).status, 'refused');
  // The token in the URL is no longer read (it ends up in proxy logs).
  assert.equal((await connect(null, `&token=${login('ws-a')}`)).status, 'refused');
  const a = await connect({ token: login('ws-a') });
  assert.equal(a.status, 'ok');
  a.ws.close();
});

test('purpose and MCP tokens are not logins', () => {
  assert.equal(workspaceFromToken(signPurposeToken('drive-oauth', { ws: 'ws-a', uid: 'u' }, '5m')), null);
  assert.equal(workspaceFromToken(jwt.sign({ workspaceId: 'ws-a', mcpClientId: 'c1' }, JWT_SECRET)), null);
  assert.equal(workspaceFromToken(login('ws-a')), 'ws-a');
});

test("server events reach only the cafe's own sockets", async () => {
  const a = await connect({ token: login('ws-a') });
  const b = await connect({ token: login('ws-b') });
  getIO().to('ws-a').emit('new_whatsapp_file', { id: 'f1' });
  await settle();
  assert.deepEqual(a.events, [['new_whatsapp_file', { id: 'f1' }]]);
  assert.deepEqual(b.events, []);
  a.ws.close(); b.ws.close();
});

test('a client can no longer broadcast to other cafes or inject files', async () => {
  const attacker = await connect({ token: login('ws-a') });
  const victim = await connect({ token: login('ws-b') });
  attacker.send('connection:status', { connected: false, qrCode: 'attacker-qr' });
  attacker.send('new_whatsapp_file', { workspaceId: 'ws-b', id: 'fake', fileUrl: 'https://evil.example' });
  attacker.send('upload:done', { x: 1 });
  await settle();
  assert.deepEqual(victim.events, []);
  assert.deepEqual(attacker.events, []);
  attacker.ws.close(); victim.ws.close();
});
