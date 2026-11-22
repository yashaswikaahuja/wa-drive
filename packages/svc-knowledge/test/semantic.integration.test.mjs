// Runs against a real PostgreSQL with pgvector. Skipped unless
// SEMANTIC_TEST_DATABASE_URL is set. Use a throwaway database: it creates the
// #367 tables and writes rows under random workspace ids.
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const url = process.env.SEMANTIC_TEST_DATABASE_URL;
if (!url) {
  console.log('svc-knowledge semantic integration tests skipped (SEMANTIC_TEST_DATABASE_URL not set)');
  process.exit(0);
}

const require = createRequire(import.meta.url);
let Pool;
try {
  ({ Pool } = require('pg'));
} catch {
  ({ Pool } = createRequire(new URL('../../../apps/extension-service/package.json', import.meta.url))('pg'));
}
const pool = new Pool({ connectionString: url });

const { setPool } = await import('../dist/db-adapter.js');
const sem = await import('../dist/semantic/store.js');
const { ensureSemanticSchema } = await import('../dist/semantic/schema.js');
setPool(pool);
await ensureSemanticSchema();

// Deterministic bag-of-words embedder. Close wording gives close vectors.
const embedder = {
  modelId: 'test-bow', modelVersion: '1',
  async embed(text) {
    const v = new Array(64).fill(0);
    for (const w of text.toLowerCase().split(/\W+/).filter(Boolean)) {
      let h = 0;
      for (const ch of w) h = (h * 31 + ch.charCodeAt(0)) % 64;
      v[h] += 1;
    }
    return v;
  },
};

const rand = () => Math.random().toString(36).slice(2, 8);
const ws = `ws-${rand()}`;
const otherWs = `ws-${rand()}`;
const field = { workspaceId: ws, label: 'Applicant Full Name', sectionLabel: 'Personal', inputType: 'text', mappingType: 'profile_attribute' };

// Candidates are never reused.
const id = await sem.saveCandidateMapping({ ...field, canonicalKey: 'full_name' });
assert.equal((await sem.resolveFieldMapping(field, embedder)).action, 'fallback');

// Promotion makes it reusable, first by exact signature, then by similarity.
assert.equal(await sem.promoteMapping(id, ws, embedder), true);
const exact = await sem.resolveFieldMapping(field, embedder);
assert.equal(exact.action, 'reuse');
assert.equal(exact.path, 'exact');
const similar = await sem.resolveFieldMapping({ ...field, label: 'Applicant Full Name :' , sectionLabel: 'Personal '}, embedder);
assert.equal(similar.action, 'reuse');

// Workspace isolation.
assert.equal((await sem.resolveFieldMapping({ ...field, workspaceId: otherWs, label: 'Applicant Full Names' }, embedder)).action, 'fallback');

// Repeated failures demote the mapping.
await sem.recordMappingOutcome(id, ws, 'failure');
const demoted = await sem.recordMappingOutcome(id, ws, 'failure');
assert.equal(demoted.validationState, 'rejected');
assert.equal((await sem.resolveFieldMapping(field, embedder)).action, 'fallback');

// Batch lookup: exact + semantic + identity-text field in one call, one embedding batch.
{
  const bws = `ws-${rand()}`;
  const nameField = { workspaceId: bws, label: 'Name of Applicant', sectionLabel: 'Details', inputType: 'text', mappingType: 'profile_attribute' };
  const memId = await sem.saveValidatedMapping({ ...nameField, canonicalKey: 'full_name' }, embedder);
  let batchCalls = 0;
  const counting = { ...embedder, async embedBatch(texts) { batchCalls++; return Promise.all(texts.map((t) => embedder.embed(t))); } };
  const out = await sem.resolveFieldMappings([
    nameField,
    { ...nameField, label: 'Name of the Applicant' },
    { ...nameField, label: 'Pincode 845401 2345 6789 0123' },
    { ...nameField, label: 'Bank IFSC' },
  ], counting);
  assert.equal(batchCalls, 1, 'misses share one embedding call');
  assert.equal(out[0].ok && out[0].path, 'exact');
  assert.equal(out[1].ok && out[1].action, 'reuse');
  assert.equal(out[1].candidate.id, memId);
  assert.equal(out[2].ok, false, 'identity-looking text is refused');
  assert.equal(out[3].ok && out[3].action, 'fallback');

  // Feedback through semantic record ids.
  const { recordSemanticOutcome, rememberPromotedMapping } = await import('../dist/semantic/promotion.js');
  assert.equal((await recordSemanticOutcome(`semantic:${memId}`, bws, 'success')).validationState, 'validated');
  assert.equal(await recordSemanticOutcome(`semantic:${memId}`, otherWs, 'success'), null, 'other workspace cannot touch it');

  // A promoted knowledge record lands in memory with the same signature the lookup uses.
  const config = { enabled: true, embedder, autoAcceptSemantic: false };
  const promotedId = await rememberPromotedMapping({
    kind: 'field_mapping', status: 'active', scope: { portal_id: 'portal.example' },
    payload: { field_label: 'Father Name', profile_key: 'father_name', field_context: { label: 'Father Name', section: 'Family', input_type: 'text', option_labels: [] } },
  }, bws, config);
  assert.ok(promotedId);
  const hit = await sem.resolveFieldMappings([{ workspaceId: bws, label: 'Father Name', sectionLabel: 'Family', inputType: 'text', mappingType: 'profile_attribute' }], embedder);
  assert.equal(hit[0].path, 'exact');
  assert.equal(hit[0].candidate.canonicalKey, 'father_name');

  // Operator-taught (admin page) mapping: remembered, then forgotten on delete.
  const taughtApi = await import('../dist/semantic/promotion.js');
  const scope = { workspaceId: bws, portalId: 'portal.example' };
  const taught = { label: 'Category', type: 'select', options: [{ label: 'General' }, { label: 'OBC' }], profileKey: 'caste_category' };
  assert.ok(await taughtApi.rememberTaughtMapping(taught, 'category', scope, config));
  const q = taughtApi.taughtFieldQuery(taught, 'category', scope);
  assert.equal((await sem.resolveFieldMapping(q, embedder)).path, 'exact');
  assert.equal(await taughtApi.forgetTaughtMapping(taught, 'category', scope, config), 1);
  assert.equal((await sem.resolveFieldMapping(q, embedder)).action, 'fallback');
  // Re-teaching validates it again.
  await taughtApi.rememberTaughtMapping(taught, 'category', scope, config);
  assert.equal((await sem.resolveFieldMapping(q, embedder)).path, 'exact');
  // Memory disabled: no writes.
  assert.equal(await taughtApi.rememberTaughtMapping(taught, 'category', scope, { enabled: false, embedder: null, autoAcceptSemantic: false }), null);
}

// Addresses.
const village = `Village${rand()}`;
const pin = String(800000 + Math.floor(Math.random() * 99999));
const parts = { village, post_office: 'Yamunapur', district: 'Gaya', state: 'Bihar', pin_code: pin };
const first = await sem.captureAddress({ workspaceId: ws, profileId: 'p1', parts }, embedder);
assert.equal(first.created, true);
assert.equal(first.lifecycle, 'candidate');
const again = await sem.captureAddress({ workspaceId: ws, profileId: 'p1', parts }, embedder);
assert.equal(again.id, first.id);
assert.equal(again.lifecycle, 'candidate', 'same profile repeating must not promote');
const second = await sem.captureAddress({ workspaceId: otherWs, profileId: 'p2', parts }, embedder);
assert.equal(second.lifecycle, 'repeated');

const print = await sem.captureAddress({ workspaceId: ws, profileId: 'p1', parts, evidenceKind: 'application_print', provenance: { printId: 'print-1' } });
assert.equal(print.lifecycle, 'document_corroborated');
await assert.rejects(sem.captureAddress({ workspaceId: ws, parts, evidenceKind: 'employee_confirmation' }));
assert.equal(await sem.verifyAddress({ addressId: first.id, workspaceId: ws, actor: 'employee-1' }), 'employee_verified');

// A disagreeing record is kept and flagged, never overwriting.
const rival = await sem.captureAddress({ workspaceId: ws, profileId: 'p3', parts: { ...parts, post_office: 'Naudiha' } }, embedder);
assert.notEqual(rival.id, first.id);
assert.equal(rival.conflictIds.length, 1);

const found = await sem.suggestAddresses({ parts: { pin_code: pin } }, embedder);
assert.ok(found.suggestions.length >= 2);
assert.ok(found.suggestions.every((s) => s.openConflict));

// Spelling variant reaches the record through vectors, inside the PIN.
const typo = await sem.suggestAddresses({ parts: { village: village.toLowerCase(), pin_code: pin, post_office: 'Yamunapur' } }, embedder);
assert.ok(typo.suggestions.some((s) => s.addressId === first.id));

await pool.end();
console.log('svc-knowledge semantic integration tests ok');
