import test, { after, before } from 'node:test';
import assert from 'node:assert/strict';
import type { AddressInfo } from 'node:net';
import express from 'express';
import sharp from 'sharp';
import { createAiAppsRouter } from './admin.js';
import { categoryOf, parseCategories } from './grants.js';
import { toViewJpeg, VIEW_MAX_SIDE } from './image.js';

const WS = '11111111-1111-1111-1111-111111111111';
const ADMIN = 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa';
const OP = 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb';
const OTHER_OP = 'cccccccc-cccc-cccc-cccc-cccccccccccc';
const GRANT = '55555555-5555-5555-5555-555555555555';

let settings: any = null;
let grant: any = null;
const writes: string[] = [];
const settingsWrites: any[][] = [];
async function q(sql: string, params: any[] = []) {
  if (/SELECT role FROM users/.test(sql)) return { rows: [{ role: params[0] === ADMIN ? 'admin' : 'operator' }] };
  if (/FROM operator_mcp_settings/.test(sql)) return { rows: settings ? [settings] : [] };
  if (/INSERT INTO operator_mcp_settings/.test(sql)) {
    // Mirrors the coalesce: a null parameter keeps the stored value or the default.
    const cur = settings || { tools_enabled: true, writes_enabled: true, review_grants_enabled: false };
    settings = {
      tools_enabled: params[1] ?? cur.tools_enabled,
      writes_enabled: params[2] ?? cur.writes_enabled,
      review_grants_enabled: params[3] ?? cur.review_grants_enabled,
    };
    settingsWrites.push(params.slice(1, 4));
    return { rows: [settings] };
  }
  if (/SELECT requested_by, status, categories FROM operator_mcp_review_grants/.test(sql)) {
    return { rows: grant && params[0] === GRANT && params[1] === WS ? [grant] : [] };
  }
  if (/SET status = 'approved'/.test(sql)) {
    if (!grant || grant.status !== 'pending') return { rows: [] };
    grant.status = 'approved'; writes.push('approved');
    return { rows: [{ expires_at: new Date('2026-12-26T10:00:00Z') }] };
  }
  if (/SET status = \$4/.test(sql)) {
    if (!grant || !params[4].includes(grant.status)) return { rows: [] };
    grant.status = params[3]; writes.push(params[3]);
    return { rows: [{ id: GRANT }] };
  }
  if (/SET status = 'revoked'/.test(sql)) {
    writes.push('revoke_all');
    return { rows: [] };
  }
  return { rows: [] };
}

let base = '';
let server: any;
let as = ADMIN;
before(async () => {
  const app = express();
  const auth: express.RequestHandler = (req: any, _res, next) => { req.user = { userId: as, workspaceId: WS }; next(); };
  app.use('/api/ai-apps', createAiAppsRouter({ q: q as any, auth }));
  server = app.listen(0);
  await new Promise((r) => server.once('listening', r));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api/ai-apps`;
});
after(() => server.close());

const send = (method: string, path: string, body?: any) => fetch(base + path, {
  method, headers: { 'content-type': 'application/json' }, body: body ? JSON.stringify(body) : undefined,
});

test('settings: defaults, admin-only changes, grants off revokes active grants', async () => {
  assert.deepEqual(await (await send('GET', '/settings')).json(), { toolsEnabled: true, writesEnabled: true, reviewGrantsEnabled: false });
  as = OP;
  assert.equal((await send('PUT', '/settings', { reviewGrantsEnabled: true })).status, 403);
  as = ADMIN;
  assert.equal((await send('PUT', '/settings', { reviewGrantsEnabled: 'yes' })).status, 400);
  assert.equal((await send('PUT', '/settings', {})).status, 400);
  const on = await (await send('PUT', '/settings', { reviewGrantsEnabled: true })).json() as any;
  assert.equal(on.reviewGrantsEnabled, true);
  assert.equal(on.toolsEnabled, true, 'other switches kept');
  assert.deepEqual(settingsWrites.at(-1), [null, null, true], 'only the submitted switch is written');
  writes.length = 0;
  await send('PUT', '/settings', { reviewGrantsEnabled: false });
  assert.deepEqual(writes, ['revoke_all']);
});

test('reviews: requester or admin decides; approve needs the switch; only pending can be approved', async () => {
  settings = { tools_enabled: true, writes_enabled: true, review_grants_enabled: false };
  grant = { requested_by: OP, status: 'pending' };
  as = OP;
  assert.equal((await send('POST', `/reviews/${GRANT}/approve`)).status, 409, 'switch off');
  settings.review_grants_enabled = true;
  as = OTHER_OP;
  assert.equal((await send('POST', `/reviews/${GRANT}/approve`)).status, 403, 'another operator');
  as = OP;
  const ok = await (await send('POST', `/reviews/${GRANT}/approve`)).json() as any;
  assert.equal(ok.status, 'approved');
  assert.equal((await send('POST', `/reviews/${GRANT}/approve`)).status, 409, 'already approved');
  as = ADMIN;
  assert.equal((await (await send('POST', `/reviews/${GRANT}/revoke`)).json() as any).status, 'revoked');
  assert.equal((await send('POST', '/reviews/not-a-uuid/deny')).status, 400);
  assert.equal((await send('POST', `/reviews/66666666-6666-6666-6666-666666666666/deny`)).status, 404);
});

test('a customer_messages request: only an admin approves it, even for the requester', async () => {
  settings = { tools_enabled: true, writes_enabled: true, review_grants_enabled: true };
  grant = { requested_by: OP, status: 'pending', categories: ['customer_messages'] };
  as = OP;
  const r = await send('POST', `/reviews/${GRANT}/approve`);
  assert.equal(r.status, 403);
  assert.equal(((await r.json()) as any).error, 'admin_only_for_messages');
  assert.equal(grant.status, 'pending');
  assert.equal((await (await send('POST', `/reviews/${GRANT}/deny`)).json() as any).status, 'denied', 'the requester can still deny it');
  grant = { requested_by: OP, status: 'pending', categories: ['file_changes', 'customer_messages'] };
  as = ADMIN;
  assert.equal((await (await send('POST', `/reviews/${GRANT}/approve`)).json() as any).status, 'approved');
});

test('categories: field keys map to the read_profile buckets; unknown categories are refused', () => {
  assert.equal(categoryOf('aadhaar_number'), 'government_id');
  assert.equal(categoryOf('pan_number'), 'government_id');
  assert.equal(categoryOf('dob'), 'date_of_birth');
  assert.equal(categoryOf('post_office'), 'address');
  assert.equal(categoryOf('alt_phone'), 'contact_details');
  assert.equal(categoryOf('ifsc_code'), 'financial');
  assert.equal(categoryOf('roll_number_10th'), 'education');
  assert.equal(categoryOf('father_name'), 'customer_identity');
  assert.deepEqual(parseCategories(['address', 'address']), ['address']);
  assert.equal(parseCategories(['address', 'passwords']), null);
  assert.equal(parseCategories('address'), null);
});

test('view images are JPEG, at most 1600 px on the long side', async () => {
  const big = await sharp({ create: { width: 4000, height: 3000, channels: 3, background: '#c0ffee' } }).png().toBuffer();
  const out = await toViewJpeg(big);
  const meta = await sharp(out).metadata();
  assert.equal(meta.format, 'jpeg');
  assert.equal(Math.max(meta.width!, meta.height!), VIEW_MAX_SIDE);
  const small = await sharp({ create: { width: 300, height: 200, channels: 3, background: '#000' } }).png().toBuffer();
  assert.equal((await sharp(await toViewJpeg(small)).metadata()).width, 300, 'never enlarged');
});
