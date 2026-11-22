// Server-private step provenance: the learning loop needs knowledge_record_id
// on each session step, or AI drafts never get execution feedback (#367).
import assert from 'node:assert/strict';
import { createSession, attachPlan, getSession } from '../dist/fill-session.js';

const session = createSession({
  workspace_id: 'ws1', document_id: 'doc1', snapshot_id: 'snap1', correlation_id: 'corr1',
  metadata: { portal_id: 'p', form_key: 'f' },
});

attachPlan(session.session_id, 'plan1', 3, ['s1', 's2', 's3'], ['n1', 'n2', 'n3'], {
  labels: ['Name', 'Father', 'Extra'],
  semanticKeys: ['full_name', null, null],
  stepMeta: [
    { knowledge_record_id: 'rec-1', profile_key: 'full_name', mapping_status: 'draft', mapping_confidence: 0.8, value: 'SECRET', selector: '#x' },
    { knowledge_record_id: 'semantic:3f2504e0-4f89-11d3-9a0c-0305e82c3301', profile_key: 'father_name' },
    null,
  ],
});

const steps = getSession(session.session_id).steps;
assert.equal(steps[0].knowledge_record_id, 'rec-1');
assert.equal(steps[0].profile_key, 'full_name');
assert.equal(steps[0].mapping_status, 'draft');
assert.equal(steps[0].mapping_confidence, 0.8);
assert.equal(steps[0].value, undefined, 'values are never kept on steps');
assert.equal(steps[0].selector, undefined, 'only whitelisted keys are kept');
assert.equal(steps[0].status, 'pending');
assert.equal(steps[1].knowledge_record_id, 'semantic:3f2504e0-4f89-11d3-9a0c-0305e82c3301');
assert.equal(steps[2].knowledge_record_id, undefined);
assert.equal(steps[2].label, 'Extra');

// Old callers without stepMeta keep working.
const legacy = createSession({ workspace_id: 'ws1', document_id: 'd', snapshot_id: 's', correlation_id: 'c', metadata: {} });
attachPlan(legacy.session_id, 'plan2', 1, ['s1'], ['n1']);
assert.equal(getSession(legacy.session_id).steps[0].knowledge_record_id, undefined);

// mapping_disposition is kept (it marks client-supplied candidate ids).
{
  const s = createSession({ workspace_id: 'ws1', document_id: 'd', snapshot_id: 's', correlation_id: 'c', metadata: {} });
  attachPlan(s.session_id, 'plan3', 1, ['s1'], ['n1'], { stepMeta: [{ knowledge_record_id: 'r', mapping_disposition: 'confirmed' }] });
  assert.equal(getSession(s.session_id).steps[0].mapping_disposition, 'confirmed');
}

// Candidate record ids are client-supplied: only same-workspace, same-key records are trusted.
{
  const { ownsCandidateRecord } = await import('../dist/execution-evidence.js');
  const records = {
    mine: { kind: 'field_mapping', scope: { organization_id: 'ws1' }, payload: { profile_key: 'full_name' } },
    other: { kind: 'field_mapping', scope: { organization_id: 'ws2' }, payload: { profile_key: 'full_name' } },
    global: { kind: 'field_mapping', scope: { organization_id: null }, payload: { profile_key: 'full_name' } },
    adapter: { kind: 'component_adapter', scope: { organization_id: 'ws1' }, payload: { profile_key: 'full_name' } },
  };
  const store = { getById: async (id) => records[id] || null };
  const step = (id, profile_key = 'full_name') => ({ knowledge_record_id: id, profile_key });
  assert.equal(await ownsCandidateRecord(step('mine'), 'ws1', store), true);
  assert.equal(await ownsCandidateRecord(step('mine', 'dob'), 'ws1', store), false, 'profile key must match');
  assert.equal(await ownsCandidateRecord(step('other'), 'ws1', store), false, 'other workspace');
  assert.equal(await ownsCandidateRecord(step('global'), 'ws1', store), false, 'global record via a candidate');
  assert.equal(await ownsCandidateRecord(step('adapter'), 'ws1', store), false, 'wrong kind');
  assert.equal(await ownsCandidateRecord(step('missing'), 'ws1', store), false);
  assert.equal(await ownsCandidateRecord(step('mine'), '', store), false);
  const throwing = { getById: async () => { throw new Error('invalid input syntax for type uuid'); } };
  assert.equal(await ownsCandidateRecord(step('not-a-uuid'), 'ws1', throwing), false);
}

console.log('svc-session step meta tests ok');
