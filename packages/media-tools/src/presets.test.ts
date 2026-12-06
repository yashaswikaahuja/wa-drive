import test from 'node:test';
import assert from 'node:assert/strict';
import { padJpegBytes } from './imageOps.ts';
import { PORTAL_PRESETS, SIGNATURE_PRESETS } from './bgPresets.ts';

const fakeJpeg = () => new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 1, 2, 3, 4, 0xff, 0xd9]);

test('padJpegBytes grows a JPEG to the target with comment segments after SOI', () => {
  const src = fakeJpeg();
  const out = padJpegBytes(src, 10 * 1024 + 256);
  assert.ok(out.length >= 10 * 1024 + 256 && out.length <= 10 * 1024 + 256 + 4);
  assert.deepEqual([...out.subarray(0, 4)], [0xff, 0xd8, 0xff, 0xfe]);
  const len = (out[4] << 8) | out[5];
  assert.equal(len, out.length - src.length - 2);
  assert.deepEqual([...out.subarray(out.length - (src.length - 2))], [...src.subarray(2)]);
});

test('padJpegBytes splits payloads over 64 KB into several segments', () => {
  const out = padJpegBytes(fakeJpeg(), 150 * 1024);
  assert.ok(out.length >= 150 * 1024);
  let at = 2, segments = 0;
  while (out[at] === 0xff && out[at + 1] === 0xfe) {
    const len = (out[at + 2] << 8) | out[at + 3];
    assert.ok(len <= 65535);
    at += 2 + len;
    segments++;
  }
  assert.ok(segments >= 3);
  assert.deepEqual([...out.subarray(at, at + 2)], [0xff, 0xe0]);
});

test('padJpegBytes leaves non-JPEG and big-enough input alone', () => {
  const png = new Uint8Array([0x89, 0x50, 0x4e, 0x47]);
  assert.equal(padJpegBytes(png, 5000), png);
  const src = fakeJpeg();
  assert.equal(padJpegBytes(src, 4), src);
});

test('exam presets carry a source and a check date, and sane KB ranges', () => {
  for (const p of [...PORTAL_PRESETS, ...SIGNATURE_PRESETS]) {
    assert.ok(p.width > 0 && p.height > 0, p.id);
    if (p.minKb != null) assert.ok(p.minKb < p.maxKb, p.id);
    if (p.source) assert.match(p.checked || '', /^\d{4}-\d{2}-\d{2}$/, p.id);
  }
  assert.ok(PORTAL_PRESETS.every((p) => p.kind === 'photo'));
  assert.ok(SIGNATURE_PRESETS.every((p) => p.kind === 'signature'));
  assert.equal(PORTAL_PRESETS.some((p) => /^ssc/.test(p.id)), false, 'SSC photo is captured live');
  assert.ok(SIGNATURE_PRESETS.some((p) => p.id.startsWith('sig_ssc')));
});
