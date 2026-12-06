/**
 * upload-rule.test.ts — CcUploadRule.parse on real portal wording, and read()
 * on minimal DOM stubs (no jsdom).
 */
import { readFileSync } from 'fs';
import { fileURLToPath } from 'url';
import path from 'path';
import assert from 'node:assert/strict';
import * as esbuild from 'esbuild';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const srcTs = readFileSync(path.join(__dirname, '../src/upload-rule.ts'), 'utf8');
const { code: src } = await esbuild.transform(srcTs, { loader: 'ts', target: 'es2018' });
const root: any = {};
new Function('globalThis', 'module', src)(root, undefined);
const { parse, read } = root.CcUploadRule;

function pick(rule: any, keys: string[]) {
  const out: any = {};
  for (const k of keys) if (rule && rule[k] !== undefined) out[k] = rule[k];
  return out;
}
const KEYS = ['formats', 'minKb', 'maxKb', 'widthPx', 'heightPx', 'widthCm', 'heightCm'];

const cases: Array<[string, string, any]> = [
  ['IBPS photo', 'Photograph (JPG/JPEG, 20 KB - 50 KB, 200 x 230 pixels)', { formats: ['jpg'], minKb: 20, maxKb: 50, widthPx: 200, heightPx: 230 }],
  ['SSC signature', 'Signature: JPEG, 10 to 20 KB, 6.0 cm (width) x 2.0 cm (height)', { formats: ['jpg'], minKb: 10, maxKb: 20, widthCm: 6, heightCm: 2 }],
  ['en dash and no space', 'Upload photo 20kb–50kb', { minKb: 20, maxKb: 50 }],
  ['between and', 'File size should be between 10 KB and 200 KB', { minKb: 10, maxKb: 200 }],
  ['max only', 'Photo (Max. Size 50 KB)', { maxKb: 50 }],
  ['maximum colon', 'Maximum file size: 100KB', { maxKb: 100 }],
  ['up to MB', 'Upload PDF up to 2 MB', { formats: ['pdf'], maxKb: 2048 }],
  ['not exceed', 'Size should not exceed 300 kb', { maxKb: 300 }],
  ['after word', 'Signature 30 KB maximum', { maxKb: 30 }],
  ['min and max', 'minimum 10 KB, maximum 40 KB', { minKb: 10, maxKb: 40 }],
  ['abbreviated min and max', 'Min. Size 20 KB, Max. Size 50 KB', { minKb: 20, maxKb: 50 }],
  ['abbreviated with format', 'JPG only. Min. 10 KB / Max. 100 KB', { formats: ['jpg'], minKb: 10, maxKb: 100 }],
  ['lone size is max', 'Upload Aadhaar (PDF, 500 KB)', { formats: ['pdf'], maxKb: 500 }],
  ['cm pair', 'Photo 3.5 cm x 4.5 cm', { widthCm: 3.5, heightCm: 4.5 }],
  ['mm pair', 'Passport photo 35 mm × 45 mm, JPG', { formats: ['jpg'], widthCm: 3.5, heightCm: 4.5 }],
  ['px width height', 'Width 140 px, Height 60 px', { widthPx: 140, heightPx: 60 }],
  ['hindi', 'फोटो अधिकतम 50 केबी', { maxKb: 50 }],
];

for (const [name, text, want] of cases) {
  assert.deepEqual(pick(parse(text), KEYS), want, name);
}

assert.equal(parse('Upload your photograph'), null, 'no rule');
assert.deepEqual(parse('Choose file', '.jpg,.jpeg,application/pdf').formats, ['jpg', 'pdf'], 'accept only');
assert.equal(parse('Choose file', '.jpg').hint, '', 'no hint without numbers');
assert.deepEqual(parse('Choose file', 'image/*').formats, ['image'], 'image wildcard is kept, not narrowed');
assert.deepEqual(parse('Photo or PDF', 'image/*,.pdf').formats, ['pdf', 'image'], 'wildcard plus pdf');
assert.match(parse('Photo (Max 50 KB)').hint, /Max 50 KB/);

// read(): climb from the input until a rule is found, never past a block with two file boxes.
function node(text: string, fileInputs: number, parent: any = null) {
  return { innerText: text, parentElement: parent, querySelectorAll: () => ({ length: fileInputs }) };
}
function input(parent: any, accept = '') {
  return {
    parentElement: parent,
    accept,
    title: '',
    getAttribute: (k: string) => (k === 'accept' ? accept : null),
    ownerDocument: { getElementById: () => null },
  };
}

const both = node('Photo: 20-50 KB. Signature: 10-20 KB.', 2);
const photoRow = node('Upload Photo (JPG, 20-50 KB)', 1, both);
let r = read(input(photoRow, 'image/jpeg'), 'Photo');
assert.deepEqual(pick(r, KEYS), { formats: ['jpg'], minKb: 20, maxKb: 50 }, 'row rule');

const bareRow = node('Upload', 1, both);
r = read(input(bareRow, '.pdf'), 'Document');
assert.deepEqual(pick(r, KEYS), { formats: ['pdf'] }, 'stops at the shared block');

const wrapper = node('Signature (max 20 KB, 140 x 60 px)', 1);
const inner = node('Choose file', 1, wrapper);
r = read(input(inner), 'Signature');
assert.deepEqual(pick(r, KEYS), { maxKb: 20, widthPx: 140, heightPx: 60 }, 'climbs to the wrapper');

assert.equal(read(null), null);
console.log('upload-rule: all assertions passed');
