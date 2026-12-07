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
  }), ['dob', 'father_name']);
  assert.deepEqual(profileReviewKeys(null), []);
  assert.deepEqual(profileReviewKeys('nope'), []);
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
