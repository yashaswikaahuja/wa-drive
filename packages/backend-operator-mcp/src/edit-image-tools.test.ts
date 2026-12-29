import test, { after, before } from 'node:test';
import assert from 'node:assert/strict';
import type { AddressInfo } from 'node:net';
import express from 'express';
import jwt from 'jsonwebtoken';
import sharp from 'sharp';
import { createOperatorMcpRouter } from './routes.js';
import { parseEdits } from './edit-image-tools.js';

// hub_edit_image: the gate, arguments, the workspace's file only, the saved new file (same phone
// and person, provenance) and the audit row. Made-up ids and numbers.
const JWT = 'test-jwt-secret';
const SECRET = 'test-operator-mcp-secret';
const WS = '11111111-1111-1111-1111-111111111111';
const USER = '33333333-3333-3333-3333-333333333333';
const P1 = '44444444-4444-4444-4444-444444444444';
const IMG = 'drivefile_imageaaaaa';
const PDF = 'drivefile_pdfbbbbbbb';
const NOPHONE = 'drivefile_nophonecc';

const files: Record<string, { customer_id: string | null; person_id: string | null }> = {
  [IMG]: { customer_id: '919000000001', person_id: P1 },
  [PDF]: { customer_id: '919000000001', person_id: null },
  [NOPHONE]: { customer_id: null, person_id: null },
};
let writesEnabled = true;
let grantCategories: string[] = ['file_changes'];
const audits: any[][] = [];
async function q(sql: string, params: any[] = []) {
  if (/FROM users u JOIN workspaces/.test(sql)) return { rows: params[0] === USER && params[1] === WS ? [{ role: 'operator', plan: 'free' }] : [] };
  if (/FROM auth_sessions/.test(sql)) return { rows: [{ '?column?': 1 }] };
  if (/FROM operator_mcp_settings/.test(sql)) return { rows: [{ tools_enabled: true, writes_enabled: writesEnabled, review_grants_enabled: true }] };
  if (/FROM operator_mcp_review_grants/.test(sql)) return { rows: grantCategories.length ? [{ categories: grantCategories }] : [] };
  if (/INSERT INTO operator_mcp_audit/.test(sql)) { audits.push(params); return { rows: [] }; }
  if (/SELECT id, customer_id, person_id FROM drive_files/.test(sql)) {
    assert.equal(params[0], WS);
    const f = files[params[1]];
    return { rows: f ? [{ id: params[1], ...f }] : [] };
  }
  throw new Error('unexpected SQL: ' + sql);
}

const saved: any[] = [];
let photo: Buffer;
let base = '';
let server: any;
before(async () => {
  photo = await sharp({ create: { width: 600, height: 400, channels: 3, background: '#3366cc' } }).jpeg().toBuffer();
  const app = express();
  app.use('/api/operator-mcp', createOperatorMcpRouter({
    q: q as any,
    driveStatus: async () => ({ connected: true }),
    viewFile: async () => { throw new Error('not used'); },
    conflicts: async () => [],
    services: {
      fileForSend: async (ws, id) => {
        assert.equal(ws, WS);
        if (id === IMG) return { buffer: photo, fileName: 'photo.jpg', mimeType: 'image/jpeg' };
        if (id === PDF) return { buffer: Buffer.from('%PDF-1.7\n'), fileName: 'doc.pdf', mimeType: 'application/pdf' };
        return null;
      },
      saveGeneratedFile: async (ws, file) => { saved.push({ ws, ...file }); return { fileId: 'drivefile_editednew1' }; },
    },
    secret: () => SECRET,
    jwtSecret: JWT,
  }));
  server = app.listen(0);
  await new Promise((r) => server.once('listening', r));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api/operator-mcp`;
});
after(() => server.close());

let sessionN = 0;
let session = 'ei-0';
const reset = () => { saved.length = 0; audits.length = 0; writesEnabled = true; grantCategories = ['file_changes']; session = `ei-${++sessionN}`; };
async function call(args: any) {
  const token = jwt.sign({ userId: USER, workspaceId: WS, role: 'owner', mcpClientId: 'client-1', mcpClientName: 'Test AI', mcpSessionId: session }, JWT, { expiresIn: '15m' });
  const r = await fetch(`${base}/call`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', authorization: `Bearer ${token}`, 'x-operator-mcp-secret': SECRET },
    body: JSON.stringify({ name: 'hub_edit_image', arguments: args }),
  });
  const body: any = await r.json();
  return body.isError ? JSON.parse(body.content[0].text) : body.structuredContent;
}
const lastDetails = () => { const row = [...audits].reverse().find((a) => a[4] === 'hub_edit_image'); return row?.[8] ? JSON.parse(row[8]) : null; };

test('a form photo: crop, exact size, size limit; saved as a new file of the same person', async () => {
  reset();
  const r = await call({ fileId: IMG, crop: { left: 0.25, top: 0, width: 0.5, height: 1 }, width: 213, height: 213, fit: 'cover', maxKB: 100 });
  assert.equal(r.fileId, 'drivefile_editednew1');
  assert.match(r.link, /\/app\/files\?file=drivefile_editednew1$/);
  assert.equal(r.fromFileId, IMG);
  assert.match(r.fromLink, new RegExp(`file=${IMG}$`));
  assert.deepEqual([r.width, r.height, r.format, r.personId], [213, 213, 'jpeg', P1]);
  assert.ok(r.sizeKB > 0 && r.sizeKB <= 100);
  const s = saved[0];
  assert.deepEqual([s.ws, s.phone, s.personId, s.source, s.by, s.mimeType], [WS, '919000000001', P1, 'photo-editor', 'Photo Editor', 'image/jpeg']);
  assert.match(s.fileName, /^919000000001_\d{4}-\d{2}-\d{2}_edited\.jpg$/);
  assert.equal(s.metadata.fromFileId, IMG);
  assert.equal(s.metadata.by, 'ai');
  assert.deepEqual((await sharp(s.buffer).metadata()).width, 213);
  const d = lastDetails();
  assert.equal(d.fileId, IMG);
  assert.equal(d.newFileId, 'drivefile_editednew1');
  assert.equal(d.edits.fit, 'cover');
});

test('a pasted Hub link works as the fileId; PNG gets a .png name', async () => {
  reset();
  const r = await call({ fileId: `https://app.example.test/app/files?file=${IMG}`, rotate: 90, format: 'png' });
  assert.deepEqual([r.width, r.height, r.format], [400, 600, 'png']);
  assert.match(saved[0].fileName, /_edited\.png$/);
  assert.equal(saved[0].mimeType, 'image/png');
});

test('the gate: no file_changes grant, or writes off, saves nothing (and the refusal is audited)', async () => {
  reset();
  grantCategories = [];
  assert.equal((await call({ fileId: IMG, rotate: 90 })).error, 'changes_grant_required');
  assert.equal(lastDetails().fileId, IMG);
  reset();
  writesEnabled = false;
  assert.equal((await call({ fileId: IMG, rotate: 90 })).error, 'writes_disabled');
  assert.equal(saved.length, 0);
});

test('refusals: no edits, bad arguments, unknown file, no phone, a PDF', async () => {
  reset();
  assert.equal((await call({ fileId: IMG })).error, 'no_edits');
  assert.equal((await call({ fileId: IMG, rotate: 45 })).error, 'invalid_arguments');
  assert.equal((await call({ fileId: IMG, crop: { left: 0.6, top: 0, width: 0.6, height: 1 } })).error, 'invalid_arguments');
  assert.equal((await call({ fileId: IMG, width: 200, fit: 'cover' })).error, 'invalid_arguments', 'cover needs both sides');
  assert.equal((await call({ fileId: IMG, maxKB: 1 })).error, 'invalid_arguments');
  assert.equal((await call({ fileId: 'drivefile_unknownzz', rotate: 90 })).error, 'file_not_found');
  assert.equal((await call({ fileId: NOPHONE, rotate: 90 })).error, 'no_phone');
  assert.equal((await call({ fileId: PDF, rotate: 90 })).error, 'not_an_image');
  assert.equal(saved.length, 0);
});

test('parseEdits defaults', () => {
  assert.deepEqual(parseEdits({ width: 300 }), { crop: null, rotate: 0, width: 300, height: null, fit: 'inside', format: 'jpeg', maxKB: null });
  assert.equal(parseEdits({ format: 'png' }).format, 'png', 'a format change alone is an edit');
});
