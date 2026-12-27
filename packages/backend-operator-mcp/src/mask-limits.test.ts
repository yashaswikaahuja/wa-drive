import test from 'node:test';
import assert from 'node:assert/strict';
import { initials, maskAadhaar, maskField, maskPan, maskPhone, shapeOf } from './mask.js';
import { createLimits, RateLimiter } from './limits.js';
import { decodeCursor, encodeCursor, errorCode } from './tools.js';

test('ID numbers and phones keep only the last four', () => {
  assert.equal(maskAadhaar('2345 6789 1234'), 'XXXX XXXX 1234');
  assert.equal(maskPan('abcde1234f'), 'XXXXXX234F');
  assert.equal(maskPhone('+91 98765 43210'), '******3210');
  assert.equal(maskPhone('12'), '******');
});

test('names become initials; other values only their shape', () => {
  assert.equal(initials('ram  kumar singh'), 'R. K. S.');
  assert.equal(initials('राम कुमार'), 'र. क.');
  assert.equal(shapeOf('01/02/1990'), 'date');
  assert.equal(shapeOf('800001'), '6 digits');
  assert.equal(shapeOf('Village Rampur, Gaya'), 'text, 3 words');
  assert.deepEqual(maskField('father_name', 'Shyam Lal'), { value: 'S. L.' });
  assert.deepEqual(maskField('bank_name', 'State Bank of India'), { shape: 'text, 4 words' }, 'a bank is not a person');
  assert.deepEqual(maskField('alt_phone', '9876543210'), { value: '******3210' });
  assert.deepEqual(maskField('pincode', '823001'), { shape: '6 digits' });
});

test('rate limits: per session, per workspace, and view_file has its own budget', () => {
  let t = 0;
  const r = new RateLimiter(2, 60_000, () => t);
  assert.equal(r.take('a').ok, true);
  assert.equal(r.take('a').ok, true);
  const third = r.take('a');
  assert.equal(third.ok, false);
  assert.equal((third as any).retryAfterSec, 60);
  t = 60_000;
  assert.equal(r.take('a').ok, true, 'a new window');

  const limits = createLimits(() => 0);
  for (let i = 0; i < 20; i++) assert.equal(limits.take('ws', 's1', 'hub_view_file').ok, true);
  assert.equal(limits.take('ws', 's1', 'hub_view_file').ok, false);
  assert.equal(limits.take('ws', 's1', 'hub_status').ok, true, 'other tools still allowed');

  // A session over its own limit does not use up the workspace quota.
  const l2 = createLimits(() => 0);
  for (let i = 0; i < 60; i++) l2.take('ws2', 'noisy', 'hub_status');
  for (let i = 0; i < 500; i++) assert.equal(l2.take('ws2', 'noisy', 'hub_status').ok, false);
  for (let i = 0; i < 60; i++) assert.equal(l2.take('ws2', 'quiet', 'hub_status').ok, true, 'another session still gets its calls');
});

test('cursors round-trip and reject garbage', () => {
  const c = encodeCursor(new Date('2026-12-25T10:00:00Z'), 'file_1');
  assert.deepEqual(decodeCursor(c), { at: '2026-12-25T10:00:00.000Z', id: 'file_1' });
  assert.equal(decodeCursor(undefined), null);
  assert.throws(() => decodeCursor('bm90LWEtY3Vyc29y'));
});

test('stored job errors become short codes (no paths or ids)', () => {
  assert.equal(errorCode('Command failed: pdftoppm ... Incorrect password'), 'pdf_password');
  assert.equal(errorCode('Vision AI unavailable: mistral rate-limited'), 'vision_unavailable');
  assert.equal(errorCode('no Drive client for workspace'), 'drive_unavailable');
  assert.equal(errorCode(null), null);
});

test('the AI reader tools have an hourly cap per session and per workspace', () => {
  let now = 0;
  const l = createLimits(() => now);
  // 10 writes a minute: spread the reads over minutes to reach the hourly cap of 30.
  for (let i = 0; i < 30; i++) { now = Math.floor(i / 10) * 60_000; assert.equal(l.take('ws', 's1', i % 2 ? 'hub_reread_file' : 'hub_set_document_type').ok, true); }
  now = 5 * 60_000;
  assert.equal(l.take('ws', 's1', 'hub_reread_file').ok, false, '31st read in the hour');
  assert.equal(l.take('ws', 's1', 'hub_set_tag').ok, true, 'a tag change does not use the reader');
  now = 3_600_000;
  assert.equal(l.take('ws', 's1', 'hub_reread_file').ok, true, 'a new hour');
  // Workspace: 120 an hour across sessions.
  const w = createLimits(() => 0);
  for (let s = 0; s < 12; s++) for (let i = 0; i < 10; i++) assert.equal(w.take('ws3', 's' + s, 'hub_reread_file').ok, true);
  assert.equal(w.take('ws3', 'fresh', 'hub_reread_file').ok, false);
});
