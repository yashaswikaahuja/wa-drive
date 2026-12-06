import test from 'node:test';
import assert from 'node:assert/strict';
import { describeDownloadError, downloadMedia, isIgnoredChat, isImageOrPdfDocument } from './media.ts';

const msg = { key: { id: 'ABC' }, message: { imageMessage: {} } };

test('the socket is passed so Baileys can ask the phone to re-upload expired media', async () => {
  const updateMediaMessage = async (m: unknown) => m;
  const logger = { info() {} };
  let seen: any;
  const r = await downloadMedia({ updateMediaMessage, logger }, msg, {
    download: async (_m, type, _o, ctx) => {
      seen = { type, ctx };
      return Buffer.from('jpeg');
    },
  });
  assert.equal(r.buffer?.toString(), 'jpeg');
  assert.equal(r.attempts, 1);
  assert.equal(seen.type, 'buffer');
  assert.equal(seen.ctx.reuploadRequest, updateMediaMessage);
  assert.equal(seen.ctx.logger, logger);
});

test('a socket without a logger still gets a working no-op logger', async () => {
  let ctx: any;
  await downloadMedia({ updateMediaMessage: async (m: unknown) => m }, msg, {
    download: async (_m, _t, _o, c) => {
      ctx = c;
      return Buffer.from('x');
    },
  });
  assert.doesNotThrow(() => ctx.logger.child({}).info({ key: 1 }, 'sending reupload media request...'));
});

test('retries, and a later attempt can succeed', async () => {
  let calls = 0;
  const r = await downloadMedia({}, msg, {
    delayMs: 1,
    download: async () => {
      calls++;
      if (calls < 2) throw new Error('socket hang up');
      return Buffer.from('ok');
    },
  });
  assert.equal(calls, 2);
  assert.equal(r.buffer?.toString(), 'ok');
  assert.equal(r.error, null);
});

test('gives up after three attempts and says why; an empty buffer is a failure', async () => {
  let calls = 0;
  const empty = await downloadMedia({}, msg, { delayMs: 1, download: async () => (calls++, Buffer.alloc(0)) });
  assert.equal(calls, 3);
  assert.deepEqual({ buffer: empty.buffer, error: empty.error, attempts: empty.attempts }, { buffer: null, error: 'empty download', attempts: 3 });

  const failed = await downloadMedia({}, msg, {
    delayMs: 1,
    download: async () => {
      throw Object.assign(new Error('Request failed with status code 410'), { response: { status: 410 } });
    },
  });
  assert.equal(failed.buffer, null);
  assert.equal(failed.error, 'Request failed with status code 410 (HTTP 410)');
});

test('error text drops media URLs (they carry tokens) and masks long digit runs', () => {
  const text = describeDownloadError(
    Object.assign(new Error('Failed to fetch stream from https://mmg.whatsapp.net/v/t62/abc?oh=tok&oe=1 for 917209372901'), {
      output: { statusCode: 403 },
    }),
  );
  assert.equal(text, 'Failed to fetch stream from <url> for ***2901 (HTTP 403)');
  assert.doesNotMatch(text, /mmg\.whatsapp|tok|917209/);
});

test('channels and status updates are ignored; people and groups are not', () => {
  assert.equal(isIgnoredChat('120363000000005813@newsletter'), true);
  assert.equal(isIgnoredChat('status@broadcast'), true);
  assert.equal(isIgnoredChat('917209372901@s.whatsapp.net'), false);
  assert.equal(isIgnoredChat('1234567890123@lid'), false);
  assert.equal(isIgnoredChat('120363000000000000@g.us'), false);
  assert.equal(isIgnoredChat(undefined), false);
});
test('documents: PDFs and images sent as files are kept, other types are skipped', () => {
  assert.equal(isImageOrPdfDocument({ mimetype: 'application/pdf', fileName: 'x.pdf' }), true);
  assert.equal(isImageOrPdfDocument({ mimetype: 'image/jpeg', fileName: 'scan' }), true);
  assert.equal(isImageOrPdfDocument({ mimetype: 'application/octet-stream', fileName: 'Aadhaar.PDF' }), true);
  assert.equal(isImageOrPdfDocument({ fileName: 'photo.png' }), true);
  assert.equal(isImageOrPdfDocument({ mimetype: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', fileName: 'cv.docx' }), false);
  assert.equal(isImageOrPdfDocument({ mimetype: 'application/vnd.android.package-archive', fileName: 'app.apk' }), false);
  assert.equal(isImageOrPdfDocument({ mimetype: 'application/octet-stream', fileName: 'archive.zip' }), false);
  assert.equal(isImageOrPdfDocument(undefined), false);
});
