import { test } from 'node:test';
import assert from 'node:assert/strict';
import { findDocumentConflicts, nameWords, normalizeDob, type ExtractionRow } from './documentConflicts.js';

const doc = (fileId: string, type: string, fields: Record<string, string>): ExtractionRow => {
  const suggested: any = { document_type: { value: type, documentId: fileId } };
  for (const [k, v] of Object.entries(fields)) suggested[k] = { value: v, source: 'document', documentType: type, documentId: fileId };
  return { fileId, suggested };
};

test('normalizeDob reads day-first and named-month dates', () => {
  assert.equal(normalizeDob('01/02/2003'), '2003-02-01');
  assert.equal(normalizeDob('1-2-2003'), '2003-02-01');
  assert.equal(normalizeDob('01.02.2003'), '2003-02-01');
  assert.equal(normalizeDob('2003-02-01'), '2003-02-01');
  assert.equal(normalizeDob('1st February 2003'), '2003-02-01');
  assert.equal(normalizeDob('Feb 1, 2003'), '2003-02-01');
  assert.equal(normalizeDob('31/02/2003'), null, 'no 31 February');
  assert.equal(normalizeDob('2003'), null);
});

test('nameWords drops case, punctuation, relation prefixes and honorifics', () => {
  assert.deepEqual(nameWords('Shri RAVI  KUMAR.'), ['ravi', 'kumar']);
  assert.deepEqual(nameWords('S/O Ram Prasad'), ['ram', 'prasad']);
  assert.deepEqual(nameWords('Priya Kumari'), ['priya', 'kumari'], 'Kumari is part of the name');
});

test('agreeing documents give no warning, even with case and spacing differences', () => {
  const rows = [
    doc('a', 'aadhaar', { name: 'RAVI KUMAR', father_name: 'Ram Prasad', dob: '01/02/2003' }),
    doc('m', 'marksheet_10th', { name: 'Ravi  Kumar', father_name: 'RAM PRASAD', dob: '1-2-2003' }),
  ];
  assert.deepEqual(findDocumentConflicts(rows), []);
});

test('a missing surname and a different DOB are reported with their documents', () => {
  const rows = [
    doc('a', 'aadhaar', { name: 'RAVI KUMAR SINGH', dob: '01/02/2003' }),
    doc('m', 'marksheet_10th', { name: 'RAVI KUMAR', dob: '02/01/2003' }),
    doc('p', 'pan', { name: 'Ravi Kumar Singh' }),
  ];
  const out = findDocumentConflicts(rows);
  const name = out.find((c) => c.field === 'name')!;
  assert.equal(name.kind, 'differs');
  assert.equal(name.closeSpelling, false);
  assert.deepEqual(name.values.map((v) => v.sources.map((s) => s.documentType)), [['aadhaar', 'pan'], ['marksheet_10th']]);
  assert.equal(name.values[0].sources[0].label, 'Aadhaar');
  const dob = out.find((c) => c.field === 'dob')!;
  assert.deepEqual(dob.values.map((v) => v.value), ['01/02/2003', '02/01/2003']);
});

test('one or two letters apart is flagged as a possible reading error', () => {
  const out = findDocumentConflicts([
    doc('a', 'aadhaar', { father_name: 'Ramesh Prasad' }),
    doc('m', 'marksheet_10th', { father_name: 'Ramesh Parsad' }),
  ]);
  assert.equal(out.length, 1);
  assert.equal(out[0].closeSpelling, true);
});

test('same words in another order are reported as order, not as different', () => {
  const out = findDocumentConflicts([
    doc('a', 'aadhaar', { name: 'Kumar Ravi' }),
    doc('m', 'marksheet_10th', { name: 'Ravi Kumar' }),
  ]);
  assert.equal(out[0].kind, 'order');
});

test('Hindi and English spellings are not compared with each other', () => {
  const out = findDocumentConflicts([
    doc('a', 'aadhaar', { name: 'Ravi Kumar' }),
    doc('y', 'ayushman', { name: 'रवि कुमार' }),
  ]);
  assert.deepEqual(out, []);
});

test('photos, signatures and forms are ignored; an operator-saved value is compared', () => {
  const rows = [
    doc('a', 'aadhaar', { name: 'Ravi Kumar' }),
    doc('f', 'form', { name: 'Somebody Else' }),
    doc('s', 'signature', { name: 'R K' }),
  ];
  assert.deepEqual(findDocumentConflicts(rows), []);
  const out = findDocumentConflicts(rows, { name: { value: 'Ravi Kumar Singh', source: 'manual' } });
  assert.equal(out.length, 1);
  assert.deepEqual(out[0].values.map((v) => v.sources[0].label), ['Aadhaar', 'Saved by operator']);
  assert.deepEqual(findDocumentConflicts(rows, { name: { value: 'Other', source: 'document' } }), [], 'only operator sources count');
});

test('an unreadable DOB is skipped rather than reported', () => {
  const out = findDocumentConflicts([
    doc('a', 'aadhaar', { dob: '01/02/2003' }),
    doc('m', 'marksheet_10th', { dob: 'not clear' }),
  ]);
  assert.deepEqual(out, []);
});
