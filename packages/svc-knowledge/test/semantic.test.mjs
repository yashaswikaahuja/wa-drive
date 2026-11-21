import assert from 'node:assert/strict';
import { judgeMappingCandidates } from '../dist/semantic/judgment.js';
import {
  assertNoIdentityText,
  cosineSimilarity,
  fieldSignature,
  fieldSourceText,
  addressSourceText,
  normalizeToken,
} from '../dist/semantic/text.js';
import {
  buildSuggestionFields,
  deriveLifecycle,
  differingComponents,
  normalizeAddressParts,
  rankScore,
} from '../dist/semantic/address.js';
import { embedWithRetry, embedBatchWithRetry, toVectorLiteral, isStale } from '../dist/semantic/embedding.js';
import { semanticMetrics } from '../dist/semantic/metrics.js';
import { sourceHash } from '../dist/semantic/text.js';

const base = {
  label: 'Applicant Name',
  sectionLabel: 'Personal',
  inputType: 'text',
  mappingType: 'profile_attribute',
};

// --- field text and privacy
assert.equal(fieldSignature(base), fieldSignature({ ...base, label: '  applicant   NAME ' }));
assert.notEqual(fieldSignature(base), fieldSignature({ ...base, mappingType: 'option' }));
assert.throws(() => fieldSourceText({ ...base, canonicalKey: 'full_name', label: 'Aadhaar 1234 5678 9012' }));
assert.throws(() => assertNoIdentityText('call 9876543210'));
assert.throws(() => assertNoIdentityText('pan abcde1234f'));
// A field named "Aadhaar Number" is knowledge about a field, not identity data.
assert.doesNotThrow(() => fieldSourceText({ ...base, label: 'Aadhaar Number', canonicalKey: 'aadhaar_number' }));
assert.ok(normalizeToken('पोस्ट ऑफिस').length > 0, 'non-Latin labels must survive normalization');
assert.equal(normalizeToken('Post-Office (PO)'), 'post office po');
assert.equal(cosineSimilarity([1, 0], [1, 0]), 1);
assert.ok(cosineSimilarity([1, 0], [0, 1]) < 0.01);

// --- judgment
const validated = {
  id: 'a', canonicalKey: 'full_name', mappingType: 'profile_attribute',
  validationState: 'validated', similarity: 0.93,
};
assert.equal(judgeMappingCandidates([validated]).action, 'reuse');
assert.equal(judgeMappingCandidates([{ ...validated, validationState: 'candidate' }]).action, 'fallback');
assert.equal(judgeMappingCandidates([{ ...validated, similarity: 0.7 }]).action, 'fallback');
assert.equal(judgeMappingCandidates([]).action, 'fallback');
assert.equal(
  judgeMappingCandidates([validated, { ...validated, id: 'b', canonicalKey: 'father_name', similarity: 0.9 }]).action,
  'fallback',
);
// Same canonical key close together is not ambiguous.
assert.equal(
  judgeMappingCandidates([validated, { ...validated, id: 'b', similarity: 0.92 }]).action,
  'reuse',
);
assert.equal(
  judgeMappingCandidates([{ ...validated, similarity: 0.8 }], { minSimilarity: 0.75 }).action,
  'reuse',
);

// --- address model
const norm = normalizeAddressParts({ village: ' Charwara ', pin_code: '823 311', district: 'GAYA' });
assert.equal(norm.village, 'charwara');
assert.equal(norm.pin_code, '823311');
assert.equal(norm.block, '');
assert.equal(addressSourceText({ village: 'Charwara', pin_code: '823311' }), 'village: charwara\npin_code: 823311');

assert.equal(deriveLifecycle({ distinctProfiles: 1, applicationPrints: 0, employeeConfirmations: 0 }), 'candidate');
// Five submissions from one profile count as one distinct profile.
assert.equal(deriveLifecycle({ distinctProfiles: 1, applicationPrints: 0, employeeConfirmations: 0 }), 'candidate');
assert.equal(deriveLifecycle({ distinctProfiles: 2, applicationPrints: 0, employeeConfirmations: 0 }), 'repeated');
assert.equal(deriveLifecycle({ distinctProfiles: 1, applicationPrints: 1, employeeConfirmations: 0 }), 'document_corroborated');
// An employee can verify directly, skipping the earlier stages.
assert.equal(deriveLifecycle({ distinctProfiles: 0, applicationPrints: 0, employeeConfirmations: 1 }), 'employee_verified');
assert.equal(deriveLifecycle({ distinctProfiles: 5, applicationPrints: 2, employeeConfirmations: 1 }), 'employee_verified');

const a = normalizeAddressParts({ village: 'Charwara', pin_code: '823311', post_office: 'Yamunapur' });
const b = normalizeAddressParts({ village: 'Charwara', pin_code: '823311', post_office: 'Naudiha' });
const c = normalizeAddressParts({ village: 'Charwara', pin_code: '823311' });
assert.deepEqual(differingComponents(a, b), ['post_office']);
assert.deepEqual(differingComponents(a, c), []); // extra detail only, not a conflict

// --- suggestion provenance
const none = { distinctProfiles: 0, applicationPrints: 0, employeeConfirmations: 0 };
const row = { village: 'Charwara', post_office: 'Yamunapur', pin_code: '823311' };
const query = normalizeAddressParts({ pin_code: '823311' });
const weak = buildSuggestionFields(row, query, 'candidate', { ...none, distinctProfiles: 1 }, false);
assert.equal(weak.pin_code.support, 'operator_supplied');
assert.equal(weak.pin_code.needsConfirmation, false);
assert.equal(weak.post_office.needsConfirmation, true);
const verified = buildSuggestionFields(row, query, 'employee_verified', { ...none, employeeConfirmations: 1 }, false);
assert.equal(verified.post_office.needsConfirmation, false);
assert.equal(verified.post_office.support, 'employee_verified');
const conflicted = buildSuggestionFields(row, query, 'employee_verified', { ...none, employeeConfirmations: 1 }, true);
assert.equal(conflicted.post_office.needsConfirmation, true);
assert.ok(rankScore(0.9, 'employee_verified', false) > rankScore(0.9, 'candidate', false));
assert.ok(rankScore(0.9, 'candidate', true) < rankScore(0.9, 'candidate', false));

// --- embedding lifecycle
assert.equal(toVectorLiteral([1, 0.5]), '[1,0.5]');
assert.equal(isStale(undefined, 'x'), true);
assert.equal(isStale({ source_hash: sourceHash('x') }, 'x'), false);
assert.equal(isStale({ source_hash: sourceHash('x') }, 'y'), true);

let calls = 0;
const flaky = {
  modelId: 'm', modelVersion: '1',
  async embed() { if (++calls < 3) throw new Error('rate limit'); return [0.1, 0.2]; },
};
const noSleep = { sleep: async () => {} };
assert.deepEqual(await embedWithRetry(flaky, 'x', noSleep), [0.1, 0.2]);
assert.equal(calls, 3);
await assert.rejects(embedWithRetry({ ...flaky, embed: async () => [NaN] }, 'x', { attempts: 2, ...noSleep }));
assert.deepEqual(await embedBatchWithRetry(flaky, ['a', 'b'], noSleep), [[0.1, 0.2], [0.1, 0.2]]);
await assert.rejects(embedBatchWithRetry({ ...flaky, embedBatch: async () => [[1]] }, ['a', 'b'], { attempts: 1 }));

// --- metrics
semanticMetrics.reset();
semanticMetrics.count('mapping_resolutions', 4);
semanticMetrics.count('mapping_exact_hits', 1);
semanticMetrics.count('mapping_vector_hits', 1);
semanticMetrics.count('mapping_ai_fallbacks', 2);
const snap = semanticMetrics.snapshot();
assert.equal(snap.mapping.aiFallbackRate, 0.5);
assert.equal(snap.mapping.exactHitRate, 0.25);

console.log('svc-knowledge semantic tests ok');
