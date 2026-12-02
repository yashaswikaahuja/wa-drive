import assert from 'node:assert/strict';
import jwt from 'jsonwebtoken';
import { JWT_SECRET, WA_SECRET } from './config.js';
import { authMiddleware, requireWorkerSecret, secretsMatch, signPurposeToken, verifyPurposeToken } from './auth.js';

function responseRecorder() {
  return {
    statusCode: 200,
    body: null as any,
    status(code: number) { this.statusCode = code; return this; },
    json(body: any) { this.body = body; return this; },
  };
}

const ordinaryToken = jwt.sign({ userId: 'operator-1', workspaceId: 'workspace-1', role: 'admin' }, JWT_SECRET);
let ordinaryNext = false;
const ordinaryResponse = responseRecorder();
authMiddleware(
  { headers: { authorization: `Bearer ${ordinaryToken}` } } as any,
  ordinaryResponse as any,
  () => { ordinaryNext = true; },
);
assert.equal(ordinaryNext, true);
assert.equal(ordinaryResponse.statusCode, 200);

const mcpToken = jwt.sign({
  userId: 'operator-1',
  workspaceId: 'workspace-1',
  role: 'admin',
  mcpClientId: 'mcp_client_hash',
  mcpSessionId: 'mcp_session_test',
}, JWT_SECRET);
let mcpNext = false;
const mcpResponse = responseRecorder();
authMiddleware(
  { headers: { authorization: `Bearer ${mcpToken}` } } as any,
  mcpResponse as any,
  () => { mcpNext = true; },
);
assert.equal(mcpNext, false);
assert.equal(mcpResponse.statusCode, 403);
assert.equal(mcpResponse.body.error, 'mcp_token_not_allowed_for_rest_api');

// A purpose token (OAuth state) is never accepted as a login.
const stateToken = signPurposeToken('drive_oauth', { ws: 'workspace-1', uid: 'operator-1' }, '10m');
let stateNext = false;
const stateResponse = responseRecorder();
authMiddleware(
  { headers: { authorization: `Bearer ${stateToken}` } } as any,
  stateResponse as any,
  () => { stateNext = true; },
);
assert.equal(stateNext, false);
assert.equal(stateResponse.statusCode, 401);
assert.equal(verifyPurposeToken(stateToken, 'drive_oauth')?.ws, 'workspace-1');
assert.equal(verifyPurposeToken(stateToken, 'other_flow'), null);
assert.equal(verifyPurposeToken(ordinaryToken, 'drive_oauth'), null);
assert.equal(verifyPurposeToken('not-a-jwt', 'drive_oauth'), null);
assert.throws(() => signPurposeToken('drive_oauth', { workspaceId: 'w' }, '10m'));

// Worker secret: constant-time match, empty never matches.
assert.equal(secretsMatch('abc', 'abc'), true);
assert.equal(secretsMatch('abd', 'abc'), false);
assert.equal(secretsMatch('ab', 'abc'), false);
assert.equal(secretsMatch('', ''), false);
assert.equal(secretsMatch(undefined, 'abc'), false);

function runWorkerGuard(headers: Record<string, string>) {
  let passed = false;
  const res = responseRecorder();
  requireWorkerSecret({ headers } as any, res as any, () => { passed = true; });
  return { passed, status: res.statusCode };
}
assert.deepEqual(runWorkerGuard({}), { passed: false, status: 401 });
assert.deepEqual(runWorkerGuard({ 'x-worker-secret': 'wrong' }), { passed: false, status: 401 });
assert.deepEqual(runWorkerGuard({ 'x-worker-secret': WA_SECRET }), { passed: true, status: 200 });
assert.deepEqual(runWorkerGuard({ 'x-service-secret': WA_SECRET }), { passed: true, status: 200 });

console.log('BACKEND_AUTH_MCP_SCOPE_OK');
