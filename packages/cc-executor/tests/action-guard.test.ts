/**
 * action-guard.test.ts: the live element decides whether a control may be typed, ticked or
 * pressed (#466 S19, live tests F40 F41 F42).
 *
 * Run from the package: node --experimental-strip-types ../../tooling/run-package-tests.ts
 */
import { readFileSync } from 'fs';
import { fileURLToPath } from 'url';
import { dirname, join } from 'path';
import * as esbuild from 'esbuild';

const __dirname = dirname(fileURLToPath(import.meta.url));
const srcTs = readFileSync(join(__dirname, '../src/action-guard.ts'), 'utf8');
const { code: src } = await esbuild.transform(srcTs, { loader: 'ts', target: 'es2018' });
const globalLike: any = {};
new Function('globalThis', 'module', src)(globalLike, undefined);
const guard = globalLike.CcActionGuard;

let passed = 0, failed = 0;
function assert(desc: string, actual: any, expected: any) {
  if (actual === expected) { console.log('  ok', desc); passed++; }
  else { console.error('  FAIL', desc); console.error('    expected:', expected); console.error('    actual:  ', actual); failed++; }
}

function el(o: any = {}) {
  const attrs: any = o.attrs || {};
  return {
    tagName: (o.tag || 'INPUT').toUpperCase(),
    type: o.type || 'text',
    id: o.id || '',
    name: o.name || '',
    className: o.className || '',
    innerText: o.text || '',
    textContent: o.text || '',
    labels: o.label ? [{ textContent: o.label }] : [],
    getAttribute(n: string) { return attrs[n] != null ? attrs[n] : null; },
    closest() { return null; },
  };
}

const gate = (r: any) => (r ? r.gate : null);

console.log('fillBlock');
assert('IBPS Security Code box is a CAPTCHA (F40)', gate(guard.fillBlock(el({ id: 'txtCode', label: 'Security Code' }))), 'captcha');
assert('"Enter the word in the textbox as in the image" is a CAPTCHA', gate(guard.fillBlock(el({ id: 'txtWord', label: 'Enter the Word in the textbox as in the image' }))), 'captcha');
assert('captcha in the id', gate(guard.fillBlock(el({ id: 'captch_wd_captcha' }))), 'captcha');
assert('txtOTP is an OTP box', gate(guard.fillBlock(el({ id: 'txtOTP' }))), 'otp');
assert('"Enter OTP sent to your mobile" is an OTP box', gate(guard.fillBlock(el({ id: 'code1', label: 'Enter OTP sent to your mobile' }))), 'otp');
assert('mobile box that mentions an OTP stays fillable', guard.fillBlock(el({ id: 'mobile', label: 'Mobile No. (OTP will be sent to this number)' })), null);
assert('"footprint" is not an OTP', guard.fillBlock(el({ id: 'footprint', label: 'Carbon footprint' })), null);
assert('type=password is refused', gate(guard.fillBlock(el({ type: 'password', id: 'pw' }))), 'password');
assert('type=text labelled Password is refused (F42)', gate(guard.fillBlock(el({ id: 'txtPass', label: 'Password' }))), 'password');
assert('Confirm Password is refused', gate(guard.fillBlock(el({ id: 'x2', label: 'Confirm Password' }))), 'password');
assert('file box is refused', gate(guard.fillBlock(el({ type: 'file', id: 'photo' }))), 'upload');
assert('UKSSSC final declaration checkbox is refused (F41)', gate(guard.fillBlock(el({ type: 'checkbox', id: 'chkDec', label: 'I have verified all the details and wish to submit' }))), 'declaration');
assert('"I hereby declare" checkbox is refused', gate(guard.fillBlock(el({ type: 'checkbox', id: 'c1', label: 'I hereby declare that the information is true' }))), 'declaration');
assert('"Same as above" checkbox stays fillable', guard.fillBlock(el({ type: 'checkbox', id: 'same', label: 'Same as above' })), null);
assert('"Remember Me" checkbox stays fillable', guard.fillBlock(el({ type: 'checkbox', id: 'rm', label: 'Remember Me' })), null);
assert('caller label alone can refuse a declaration', gate(guard.fillBlock(el({ type: 'checkbox', id: 'c9' }), 'I agree to the terms and conditions')), 'declaration');
assert('Full Name stays fillable', guard.fillBlock(el({ id: 'firstname', label: 'Full Name' })), null);
assert('no element, no decision', guard.fillBlock(null), null);

console.log('pressBlock');
assert('Final Submit button is refused', gate(guard.pressBlock(el({ tag: 'button', type: 'submit', text: 'Final Submit' }))), 'final_submit');
assert('Pay Now is refused', gate(guard.pressBlock(el({ tag: 'button', type: 'button', text: 'Pay Now' }))), 'final_submit');
assert('Submit Application is refused', gate(guard.pressBlock(el({ tag: 'button', type: 'submit', text: 'Submit Application' }))), 'final_submit');
assert('Save & Next is allowed', guard.pressBlock(el({ tag: 'button', type: 'submit', text: 'Save & Next' })), null);
assert('Login is allowed', guard.pressBlock(el({ tag: 'button', type: 'submit', text: 'Login' })), null);
assert('ticking a declaration by click is refused', gate(guard.pressBlock(el({ type: 'checkbox', id: 'chkDec', label: 'I hereby declare' }))), 'declaration');
assert('a label that ticks a declaration is refused', gate(guard.pressBlock({
  tagName: 'LABEL', textContent: 'I agree to the declaration', innerText: 'I agree to the declaration',
  getAttribute() { return null; }, closest() { return null; },
  control: el({ type: 'checkbox', id: 'agree1' }),
})), 'declaration');

console.log(`\n${passed} passed, ${failed} failed`);
if (failed) process.exit(1);
