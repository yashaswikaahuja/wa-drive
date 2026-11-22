// Semantic memory step before the mapper AI (#367). No database: the
// resolver is faked, so this checks routing, dispositions and fallbacks.
import assert from 'node:assert/strict';
import { recallFromSemanticMemory } from '../dist/semantic-recall.js';

const embedder = { modelId: 'm', modelVersion: '1', embed: async () => [1] };
const on = { enabled: true, embedder, autoAcceptSemantic: false, minSimilarity: 0.9 };
const memId = '3f2504e0-4f89-11d3-9a0c-0305e82c3301';

const field = (node_id, label, extra = {}) => ({
  node_id,
  kind: 'input',
  label,
  field_type: 'text',
  affordances: ['type_text'],
  state: { visible: true, hidden: false, enabled: true, readonly: false },
  ...extra,
});
const fields = [
  field('n1', 'Applicant Name'),
  field('n2', 'Name of Applicant'),
  field('n3', 'Bank IFSC'),
  field('n4', 'Gender', { field_type: 'select', affordances: ['select_one'], options: [{ label: 'Male' }, { label: 'Female' }] }),
];
const request = { fields, scope: { organization_id: 'ws1', portal_id: 'portal.example' } };

const candidate = (canonicalKey, similarity) => ({
  id: memId, canonicalKey, mappingType: 'profile_attribute', validationState: 'validated', similarity,
});

let seen;
const resolve = async (queries, emb, options) => {
  seen = { queries, emb, options };
  return [
    { ok: true, path: 'exact', action: 'reuse', reason: 'exact_signature', candidate: candidate('full_name', 1) },
    { ok: true, path: 'semantic', action: 'reuse', reason: 'validated_margin', candidate: candidate('full_name', 0.93) },
    { ok: true, path: 'semantic', action: 'fallback', reason: 'below_similarity', candidates: [] },
    { ok: false, error: 'field context contains identity data' },
  ];
};

// Disabled: no lookup, every field goes to the AI.
{
  let called = false;
  const out = await recallFromSemanticMemory(request, {
    config: { ...on, enabled: false }, resolve: async () => { called = true; return []; },
  });
  assert.equal(called, false);
  assert.equal(out.hits.length, 0);
  assert.equal(out.remaining.length, 4);
  assert.equal(out.diagnostics.enabled, false);
}

// No workspace: memory is per workspace, so it is skipped.
{
  const out = await recallFromSemanticMemory({ ...request, scope: {} }, { config: on, resolve });
  assert.equal(out.diagnostics.enabled, false);
}

// Enabled.
{
  const out = await recallFromSemanticMemory(request, { config: on, resolve });
  assert.equal(seen.queries.length, 4);
  assert.equal(seen.queries[0].workspaceId, 'ws1');
  assert.equal(seen.queries[0].portalId, 'portal.example');
  assert.equal(seen.queries[3].inputType, 'select');
  assert.deepEqual(seen.queries[3].optionLabels, ['Male', 'Female']);
  assert.equal(seen.options.judgment.minSimilarity, 0.9);

  assert.equal(out.hits.length, 2);
  const [exact, semantic] = out.hits;
  assert.equal(exact.node_id, 'n1');
  assert.equal(exact.disposition, 'auto_accept', 'exact validated signature is reused directly');
  assert.equal(exact.confidence, 1);
  assert.equal(exact.knowledgeRecordId, `semantic:${memId}`);
  assert.equal(semantic.node_id, 'n2');
  assert.equal(semantic.disposition, 'needs_confirmation', 'semantic hits need the operator by default');
  assert.equal(semantic.needsHumanConfirmation, true);
  assert.equal(semantic.confidence, 0.93);

  assert.deepEqual(out.remaining.map((f) => f.node_id), ['n3', 'n4']);
  assert.equal(out.diagnostics.exact_hits, 1);
  assert.equal(out.diagnostics.semantic_hits, 1);
  assert.equal(out.diagnostics.fallbacks, 2);
  assert.deepEqual(out.diagnostics.fallback_reasons, { below_similarity: 1, invalid_field: 1 });
}

// SEMANTIC_AUTO_ACCEPT=1 lets semantic hits fill without confirmation.
{
  const out = await recallFromSemanticMemory(request, { config: { ...on, autoAcceptSemantic: true }, resolve });
  assert.equal(out.hits[1].disposition, 'auto_accept');
}

// Memory failure (no pgvector, embedding API down) falls back to the AI for everything.
{
  const logs = [];
  const out = await recallFromSemanticMemory(request, {
    config: on,
    resolve: async () => { throw new Error('extension "vector" is not available'); },
    log: (m) => logs.push(m),
  });
  assert.equal(out.hits.length, 0);
  assert.equal(out.remaining.length, 4);
  assert.match(out.diagnostics.error, /vector/);
  assert.equal(logs.length, 1);
}

// Ineligible fields (hidden) are not looked up but stay in remaining so the AI step reports them.
{
  const hidden = field('h1', 'Captcha', { state: { visible: false, hidden: true, enabled: true } });
  let count = 0;
  const out = await recallFromSemanticMemory(
    { ...request, fields: [hidden] },
    { config: on, resolve: async (q) => { count = q.length; return []; } },
  );
  assert.equal(count, 0);
  assert.deepEqual(out.remaining.map((f) => f.node_id), ['h1']);
}

// An operator-taught mapping (admin page, form_mappings shape) must produce the
// same signature as /semantic-map's lookup of that field (sequentialFieldToPseudoNode
// in apps/extension-service/src/http/routes/fill.ts builds field_type from type).
{
  const { taughtFieldQuery, fieldSignature } = await import('@cybercontrol/svc-knowledge');
  let captured;
  const capture = async (queries) => { captured = queries; return queries.map(() => ({ ok: true, path: 'semantic', action: 'fallback', reason: 'no_candidates', candidates: [] })); };
  const pseudo = {
    node_id: 'sel1', kind: 'input', label: 'Gender *', field_type: 'select',
    options: [{ label: 'Male' }, { label: 'Female' }], affordances: ['select_one'],
    state: { visible: true, hidden: false, enabled: true, readonly: false },
  };
  await recallFromSemanticMemory({ fields: [pseudo], scope: { organization_id: 'ws1', portal_id: 'portal.example' } }, { config: on, resolve: capture });
  const taught = taughtFieldQuery(
    { label: 'Gender *', type: 'Select', options: [{ label: 'Male', value: 'M' }, { label: 'Female', value: 'F' }] },
    'gender', { workspaceId: 'ws1', portalId: 'portal.example' },
  );
  assert.equal(fieldSignature(taught), fieldSignature(captured[0]), 'taught and looked-up signatures differ');
  assert.deepEqual(taughtFieldQuery({ label: 'District', options: 'dynamic' }, 'district', { workspaceId: 'ws1' }).optionLabels, []);
}

console.log('svc-ai-mapper semantic recall tests ok');
