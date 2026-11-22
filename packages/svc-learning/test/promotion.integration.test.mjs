// AI draft -> verified fills by two operators -> active -> semantic memory.
// Skipped unless SEMANTIC_TEST_DATABASE_URL points at a throwaway pgvector database.
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { randomUUID } from 'node:crypto';

const url = process.env.SEMANTIC_TEST_DATABASE_URL;
if (!url) {
  console.log('svc-learning promotion integration tests skipped (SEMANTIC_TEST_DATABASE_URL not set)');
  process.exit(0);
}

const require = createRequire(new URL('../../../apps/extension-service/package.json', import.meta.url));
const { Pool } = require('pg');
const pool = new Pool({ connectionString: url });

const kn = await import('@cybercontrol/svc-knowledge');
kn.setPool(pool);
const { recordSuccessfulExecution } = await import('../dist/learning-engine.js');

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

const workspaceId = randomUUID();
const portal = `portal-${randomUUID().slice(0, 8)}.test`;
// Same shape svc-ai-mapper stores for a cold-start AI mapping.
const draft = await kn.knowledgeStore.create({
  kind: 'field_mapping',
  status: 'draft',
  scope: { level: 'portal_form', portal_id: portal, form_key: 'apply', organization_id: workspaceId, country: null },
  confidence: 0.8,
  source: { origin: 'ai_generated', actor: 'test', evidence_ref: 'cold_start_mapping:n1' },
  tags: ['cold_start', 'ai_generated', 'needs_confirmation'],
  payload: {
    semantic_key: 'father_name',
    profile_key: 'father_name',
    transformation: 'direct',
    field_label: "Father's Name",
    field_context: { label: "Father's Name", section: 'Family details', input_type: 'text', option_labels: [] },
    reasoning: 'test',
    execution_stats: { successful_executions: 0, total_executions: 0, human_confirmed: false, last_executed_at: null },
  },
});

const fill = (userId) => recordSuccessfulExecution(draft.id, {
  sessionId: `s-${randomUUID()}`, workspaceId, userId, verified: true,
});

// Same operator three times: verified, but only one operator.
assert.equal((await fill('op-a')).promoted, false);
assert.equal((await fill('op-a')).promoted, false);
assert.equal((await fill('op-a')).promoted, false);
let stored = await kn.knowledgeStore.getById(draft.id);
assert.equal(stored.status, 'draft');
assert.deepEqual(stored.payload.execution_stats.operators, ['op-a']);
assert.equal(stored.payload.execution_stats.verified_executions, 3);

// A second operator supplies cross-operator evidence: promoted.
const outcome = await fill('op-b');
assert.equal(outcome.promoted, true, JSON.stringify(outcome));
stored = await kn.knowledgeStore.getById(draft.id);
assert.equal(stored.status, 'active');

// What execution-evidence does on promotion: copy into semantic memory.
const memId = await kn.rememberPromotedMapping(stored, workspaceId, { enabled: true, embedder, autoAcceptSemantic: false });
assert.ok(memId);
const [hit] = await kn.resolveFieldMappings([{
  workspaceId, label: "Father's Name", sectionLabel: 'Family details', inputType: 'text',
  optionLabels: [], mappingType: 'profile_attribute', portalId: portal,
}], embedder);
assert.equal(hit.ok && hit.path, 'exact');
assert.equal(hit.candidate.canonicalKey, 'father_name');

await pool.end();
console.log('svc-learning promotion integration tests ok');
