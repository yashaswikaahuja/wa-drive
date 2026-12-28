import { test } from 'node:test';
import assert from 'node:assert/strict';
import { CHANGES, MESSAGES, requestGrant } from './grants.js';

const op: any = { workspaceId: 'w1', userId: 'u1', mcpClientId: 'c1', mcpClientName: 'AI', mcpSessionId: 's1' };

/** A tiny in-memory grants table that runs requestGrant's two statements. */
function table(rows: any[]) {
  let next = rows.length + 1;
  const q: any = async (sql: string, params: any[]) => {
    if (/^\s*UPDATE operator_mcp_review_grants SET status = 'denied'/.test(sql)) {
      const [ws, session, changes, isChanges, messages, isMessages] = params;
      assert.equal(changes, CHANGES);
      assert.equal(messages, MESSAGES);
      for (const r of rows) {
        if (r.workspace_id === ws && r.mcp_session_id === session && r.status === 'pending'
          && r.categories.includes(changes) === isChanges && r.categories.includes(messages) === isMessages) r.status = 'denied';
      }
      return { rows: [] };
    }
    if (/^\s*INSERT INTO operator_mcp_review_grants/.test(sql)) {
      const id = String(next++);
      rows.push({ id, workspace_id: params[0], mcp_session_id: params[4], categories: params[5], status: 'pending' });
      return { rows: [{ id }] };
    }
    throw new Error('unexpected SQL: ' + sql);
  };
  return q;
}

test('asking for file_changes does not cancel a pending data request, and vice versa', async () => {
  const rows: any[] = [];
  const q = table(rows);
  const data = await requestGrant(q, op, ['customer_identity'], 1);
  const changes = await requestGrant(q, op, [CHANGES], 1);
  assert.equal(rows.find((r) => r.id === data).status, 'pending', 'data request kept');
  assert.equal(rows.find((r) => r.id === changes).status, 'pending');

  const data2 = await requestGrant(q, op, ['document_images'], 1);
  assert.equal(rows.find((r) => r.id === data).status, 'denied', 'a new data request replaces the old one');
  assert.equal(rows.find((r) => r.id === changes).status, 'pending', 'the changes request is untouched');

  const changes2 = await requestGrant(q, op, [CHANGES, 'customer_identity'], 1);
  assert.equal(rows.find((r) => r.id === changes).status, 'denied', 'a request with file_changes replaces the old one');
  assert.equal(rows.find((r) => r.id === data2).status, 'pending');
  assert.equal(rows.find((r) => r.id === changes2).status, 'pending');
});

test('the cancel statement compares the kind with typed parameters', async () => {
  let seen: any = null;
  const q: any = async (sql: string, params: any[]) => {
    if (/UPDATE/.test(sql)) seen = { sql, params };
    return { rows: [{ id: '1' }] };
  };
  await requestGrant(q, op, [CHANGES], 2);
  assert.match(seen.sql, /\(\$3::text = ANY\(categories\)\) = \$4::boolean AND \(\$5::text = ANY\(categories\)\) = \$6::boolean/);
  assert.deepEqual(seen.params, ['w1', 's1', CHANGES, true, MESSAGES, false]);
});

test('a customer_messages request is its own kind: it replaces neither a data nor a changes request', async () => {
  const rows: any[] = [];
  const q = table(rows);
  const data = await requestGrant(q, op, ['customer_identity'], 1);
  const changes = await requestGrant(q, op, [CHANGES], 1);
  const messages = await requestGrant(q, op, [MESSAGES], 1);
  for (const id of [data, changes, messages]) assert.equal(rows.find((r) => r.id === id).status, 'pending');
  const messages2 = await requestGrant(q, op, [MESSAGES], 2);
  assert.equal(rows.find((r) => r.id === messages).status, 'denied');
  assert.equal(rows.find((r) => r.id === messages2).status, 'pending');
  assert.equal(rows.find((r) => r.id === data).status, 'pending');
  assert.equal(rows.find((r) => r.id === changes).status, 'pending');
});