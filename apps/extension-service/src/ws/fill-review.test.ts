import test from 'node:test';
import assert from 'node:assert/strict';
import { markForReview, profileReviewKeys, REVIEW_CONFIDENCE } from './fill-review.ts';

test('profileReviewKeys picks flagged and low-confidence keys only', () => {
  assert.deepEqual(profileReviewKeys({
    name: { confidence: 0.95, needsReview: false },
    dob: { confidence: 0.55 },
    father_name: { confidence: 0.9, needsReview: true },
    pincode: { confidence: REVIEW_CONFIDENCE },
    mobile: {},
    junk: 'x',
  }), ['dob', 'father-name', 'father_name']);
  assert.deepEqual(profileReviewKeys(null), []);
  assert.deepEqual(profileReviewKeys('nope'), []);
});

test('profileReviewKeys adds aliases and -/_ spellings that have no value of their own', () => {
  const aliases = { mobile: ['phone', 'mobile_number'], phone: ['mobile'], email: ['email_id'], email_id: ['email'] };
  // mobile is doubtful and phone is not stored: a mapping on phone reads mobile's value.
  assert.deepEqual(
    profileReviewKeys({ mobile: { confidence: 0.4, needsReview: false } }, aliases),
    ['mobile', 'mobile_number', 'phone'],
  );
  // phone stores its own trusted value: it is not marked because mobile is doubtful.
  assert.deepEqual(
    profileReviewKeys({ mobile: { confidence: 0.4 }, phone: { confidence: 0.95, needsReview: false } }, aliases),
    ['mobile', 'mobile_number'],
  );
  // email-id is the stored key; the kernel copies it to email_id and email.
  assert.deepEqual(
    profileReviewKeys({ 'email-id': { confidence: null, needsReview: true } }, aliases),
    ['email', 'email-id', 'email_id'],
  );
});

test('markForReview marks flagged values, DOB parts and conditional guesses', () => {
  const mapping: Record<string, any> = {
    '#name': { value: 'A', profileKey: 'name', matchBy: 'wss-saved' },
    '#dd': { value: '05', profileKey: 'dob__day', matchBy: 'wss-saved' },
    '#yyyy': { value: '1999', matchBy: 'split-dob' },
    '#cat': { value: 'GEN', profileKey: null, matchBy: 'wss-conditional' },
    '#father': { value: 'B', profileKey: 'father_name', matchBy: 'wss-saved' },
  };
  const fbs: Record<string, any> = {
    '#name': { source: 'wss-saved', profileKey: 'name' },
    '#dd': { source: 'wss-saved', profileKey: 'dob__day' },
    '#cat': { source: 'wss-conditional', profileKey: null },
    '#father': { source: 'wss-saved', profileKey: 'father_name' },
  };
  const n = markForReview(mapping, fbs, ['dob']);
  assert.equal(n, 3);
  assert.equal(mapping['#name'].needsReview, undefined, 'a trusted value is left alone');
  assert.equal(mapping['#father'].needsReview, undefined);
  assert.equal(mapping['#dd'].reviewReason, 'profile_flagged');
  assert.equal(fbs['#dd'].reviewReason, 'profile_flagged');
  assert.equal(mapping['#yyyy'].reviewReason, 'profile_flagged', 'split-dob entries come from dob');
  assert.equal(mapping['#cat'].reviewReason, 'conditional_guess');
  assert.equal(fbs['#cat'].needsReview, true);
});
