import test from 'node:test';
import assert from 'node:assert/strict';
import { sniffMime } from './mime.js';

const pad = (head: number[] | string) => Buffer.concat([typeof head === 'string' ? Buffer.from(head, 'latin1') : Buffer.from(head), Buffer.alloc(16)]);

test('generic types are read from the first bytes', () => {
  assert.equal(sniffMime(pad([0xff, 0xd8, 0xff, 0xe0]), 'application/octet-stream'), 'image/jpeg');
  assert.equal(sniffMime(pad([0x89, 0x50, 0x4e, 0x47]), ''), 'image/png');
  assert.equal(sniffMime(pad('%PDF-1.7'), undefined), 'application/pdf');
  assert.equal(sniffMime(pad('RIFF\0\0\0\0WEBP'), 'application/octet-stream'), 'image/webp');
  assert.equal(sniffMime(pad('\0\0\0\x18ftypheic'), 'application/octet-stream'), 'image/heic');
  assert.equal(sniffMime(pad('OggS'), 'application/octet-stream'), 'audio/ogg');
  assert.equal(sniffMime(pad('hello world'), 'application/octet-stream'), 'application/octet-stream');
});

test('a specific declared type is kept', () => {
  assert.equal(sniffMime(pad([0xff, 0xd8, 0xff]), 'application/vnd.ms-excel'), 'application/vnd.ms-excel');
  assert.equal(sniffMime(pad('%PDF'), 'IMAGE/JPEG'), 'image/jpeg');
});

test('a sniffed HEIC, video or audio is not sent to extraction; declared types keep their old path', async () => {
  const { isUnextractable } = await import('./mime.js');
  assert.equal(isUnextractable('image/heic', 'application/octet-stream'), true);
  assert.equal(isUnextractable('video/mp4', ''), true);
  assert.equal(isUnextractable('image/jpeg', 'application/octet-stream'), false);
  assert.equal(isUnextractable('application/pdf', ''), false);
  assert.equal(isUnextractable('image/webp', 'application/octet-stream'), true);
  assert.equal(isUnextractable('image/gif', 'application/octet-stream'), true);
  assert.equal(isUnextractable('image/heic', 'image/heic'), false);
});

test('MP4 audio brands are audio, not video', () => {
  assert.equal(sniffMime(Buffer.concat([Buffer.from('\0\0\0\x20ftypM4A ', 'latin1'), Buffer.alloc(16)]), 'application/octet-stream'), 'audio/mp4');
  assert.equal(sniffMime(Buffer.concat([Buffer.from('\0\0\0\x20ftypisom', 'latin1'), Buffer.alloc(16)]), 'application/octet-stream'), 'video/mp4');
});
