import test from 'node:test';
import assert from 'node:assert/strict';
import { createDocumentServices, type DocumentDeps } from './doc-services.js';

// The work behind the document tools with its dependencies faked: the file lookup scoped to the
// workspace, the AI marker on a type, the operator-type branch of a re-read (type and hand-set tag
// kept), the automatic branch, and Drive not connected.
const WS = 'ws-1';
const FILE = 'drivefile_abcdefghij';

function setup(file: { tag: string | null; cached: any; drive?: boolean }) {
  const calls: any[] = [];
  let tag = file.tag;
  const deps: DocumentDeps = {
    async q(sql, params) {
      assert.equal(params[1], WS, 'scoped to the workspace');
      if (params[0] !== FILE) return { rows: [] };
      if (/SELECT id, drive_file_id, customer_id, tag/.test(sql)) return { rows: [{ id: FILE, drive_file_id: null, customer_id: '9000000001', tag }] };
      if (/SELECT tag FROM drive_files/.test(sql)) return { rows: [{ tag }] };
      throw new Error('unexpected SQL ' + sql);
    },
    drive: async () => (file.drive === false ? null : { drive: true }),
    download: async (_d, id) => { calls.push(['download', id]); return Buffer.from('x'); },
    async applyType(o) {
      calls.push(['applyType', o.documentType, o.operatorId ?? null, o.via ?? null, !!o.keepTag]);
      await o.download();
      if (!o.keepTag) tag = o.documentType === 'pan' ? 'PAN' : o.documentType; // as applyConfirmedDocumentType: the label
      return { suggested: { document_type: { value: o.documentType }, name: {}, number: {} }, needsType: false };
    },
    cached: async () => file.cached,
    async extract() { calls.push(['extract']); return { suggested: { document_type: { value: 'aadhaar' }, name: {} }, needsType: false }; },
    async cache() { calls.push(['cache']); },
    async setTag(_id, _ws, t) { calls.push(['setTag', t]); tag = t; return true; },
  };
  return { svc: createDocumentServices(deps), calls };
}

test('setDocumentType: reads as that type, marked as an AI choice; another workspace\'s file is null', async () => {
  const { svc, calls } = setup({ tag: 'Needs type', cached: null });
  assert.deepEqual(await svc.setDocumentType(WS, FILE, 'pan', 'user-1'), { documentType: 'pan', tag: 'PAN', needsType: false, fieldCount: 2 });
  assert.deepEqual(calls[0], ['applyType', 'pan', 'user-1', 'ai', false]);
  assert.deepEqual(calls[1], ['download', FILE], 'the Google id falls back to the row id');
  assert.equal(await svc.setDocumentType(WS, 'drivefile_other00000', 'pan', 'user-1'), null);
});

test('rereadFile with an operator type: read as that type, and a hand-set tag is kept (not written)', async () => {
  const { svc, calls } = setup({ tag: 'Salary Slip', cached: { document_type: { value: 'pan', source: 'operator', correctedBy: 'user-0' } } });
  const out = await svc.rereadFile(WS, FILE);
  assert.deepEqual(calls.filter((c) => c[0] !== 'download'), [['applyType', 'pan', 'user-0', null, true]], 'one write: no tag write to fail after it');
  assert.equal(out!.tag, 'Salary Slip');
  assert.equal(out!.documentType, 'pan');
});

test('rereadFile with an operator type and its own label as the tag: no extra tag write; an AI-set type stays marked', async () => {
  const { svc, calls } = setup({ tag: 'PAN', cached: { document_type: { value: 'pan', source: 'operator', via: 'ai' } } });
  await svc.rereadFile(WS, FILE);
  assert.deepEqual(calls.filter((c) => c[0] !== 'download'), [['applyType', 'pan', null, 'ai', false]]);
});

test('rereadFile with "Needs type" as the tag does not put it back', async () => {
  const { svc, calls } = setup({ tag: 'Needs type', cached: { document_type: { value: 'pan', source: 'operator' } } });
  await svc.rereadFile(WS, FILE);
  assert.equal(calls.some((c) => c[0] === 'setTag'), false);
});

test('rereadFile without an operator type: classify, extract and cache', async () => {
  const { svc, calls } = setup({ tag: 'Aadhaar', cached: { document_type: { value: 'aadhaar', source: 'ai' } } });
  const out = await svc.rereadFile(WS, FILE);
  assert.deepEqual(calls.map((c) => c[0]), ['download', 'extract', 'cache']);
  assert.deepEqual(out, { documentType: 'aadhaar', tag: 'Aadhaar', needsType: false, fieldCount: 1 });
});

test('Drive not connected: the read fails with drive_not_connected', async () => {
  const { svc } = setup({ tag: null, cached: null, drive: false });
  await assert.rejects(svc.rereadFile(WS, FILE), /drive_not_connected/);
  await assert.rejects(svc.setDocumentType(WS, FILE, 'pan', 'u'), /drive_not_connected/);
});
