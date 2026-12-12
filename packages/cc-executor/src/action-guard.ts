/**
 * action-guard: the one place that decides whether the extension may type into, tick or press
 * a control on the live page (issue #466, S19).
 *
 * Every write path asks this guard about the real element, whatever the caller said about it:
 * the popup Fill and MCP fill_form (via install-sequential), MCP keyboard (pointer-keys) and
 * MCP click (click-control). The caller's label is only extra evidence; the element's own
 * id, name, type, label, placeholder and aria-label are always read.
 *
 * Refused:
 *   captcha      CAPTCHA boxes, including "Security Code" / "enter the word in the image" (F40)
 *   otp          one-time password boxes
 *   password     password boxes (F42)
 *   upload       file inputs (upload_file is the only way to set them)
 *   declaration  declaration / consent checkboxes the customer must read (F41)
 *   final_submit final submit and payment buttons (press only)
 *
 * Public API (globalThis.CcActionGuard):
 *   fillBlock(el, label?)  => null | { gate, reason }
 *   pressBlock(el, label?) => null | { gate, reason }
 *   textOf(el)             => the evidence string the guard read
 */
(function (root: any) {
  'use strict';

  var CAPTCHA = /captcha|security\s*code|verification\s*code|image\s*code|enter\s+(the\s+)?(word|text|characters|letters|code)\b[^.]{0,40}\b(image|shown|displayed|above|below|picture)|कैप्चा|सुरक्षा\s*कोड/i;
  // "txtOTP" and "otpCode" match; "footprint" does not.
  var OTP = /(?<![a-z])otp|otp(?![a-z])|one[\s-]?time[\s-]?pass|ओटीपी/i;
  var CONTACT = /mobile|phone|e-?mail|मोबाइल|ईमेल/i;
  var PASSWORD = /^\W*(confirm\s+|re-?\s*enter\s+|retype\s+|new\s+)?password\b|पासवर्ड/i;
  var DECLARATION = /\b(i\s+)?(hereby|declare|declaration|certify|undertake|undertaking|consent|agree|accept|affirm|verified)\b|terms\s*(and|&)\s*conditions|घोषणा|सहमत|प्रमाणित/i;
  var FINAL_SUBMIT = /final\s*submit|submit\s+(the\s+)?(final\s+)?(application|form)|pay\s*(now|fee|fees|online)|make\s*payment|proceed\s*to\s*pay(ment)?|confirm\s*(and|&)\s*pay|अंतिम\s*(रूप\s*से\s*)?(जमा|सबमिट)|भुगतान\s*करें/i;

  function attr(el: any, name: string) {
    try { return (el && el.getAttribute && el.getAttribute(name)) || ''; } catch (e) { return ''; }
  }

  function labelText(el: any) {
    var parts: string[] = [];
    try {
      if (el && el.labels && el.labels.length) {
        for (var i = 0; i < el.labels.length; i++) parts.push(String(el.labels[i].textContent || ''));
      }
    } catch (e) { /* no labels */ }
    try {
      var wrap = el && el.closest ? el.closest('label') : null;
      if (wrap) parts.push(String(wrap.textContent || ''));
    } catch (e2) { /* no closest */ }
    var by = attr(el, 'aria-labelledby');
    if (by && el && el.ownerDocument) {
      by.split(/\s+/).forEach(function (id) {
        try { var n = el.ownerDocument.getElementById(id); if (n) parts.push(String(n.textContent || '')); } catch (e3) { /* skip */ }
      });
    }
    return parts.join(' ');
  }

  function textOf(el: any) {
    if (!el) return '';
    return [
      el.id, el.name, attr(el, 'aria-label'), attr(el, 'placeholder'), attr(el, 'title'),
      typeof el.className === 'string' ? el.className : '',
      labelText(el),
    ].filter(Boolean).join(' ').replace(/\s+/g, ' ').trim();
  }

  function typeOf(el: any) {
    return String((el && (el.type || attr(el, 'type'))) || '').toLowerCase();
  }

  function isCheckbox(el: any) {
    var t = typeOf(el);
    var role = attr(el, 'role');
    var tag = String((el && el.tagName) || '').toLowerCase();
    return t === 'checkbox' || role === 'checkbox' || tag === 'mat-checkbox';
  }

  function block(gate: string, reason: string) {
    return { gate: gate, reason: reason };
  }

  function fillBlock(el: any, label?: any) {
    if (!el) return null;
    var t = typeOf(el);
    var own = [el.id, el.name, attr(el, 'aria-label'), attr(el, 'placeholder')].filter(Boolean).join(' ');
    var words = labelText(el) + ' ' + String(label || '');
    var blob = textOf(el) + ' ' + String(label || '');
    if (t === 'password' || PASSWORD.test(words.trim()) || /(^|[^a-z])(pass(word|wd)|pwd)([^a-z]|$)/i.test(own)) return block('password', 'password box: the operator types it');
    if (t === 'file') return block('upload', 'file box: use upload_file');
    if (CAPTCHA.test(blob)) return block('captcha', 'CAPTCHA: the operator types it');
    // "Mobile No. (OTP will be sent here)" is the mobile box; "Enter OTP sent to your mobile" is not.
    var otpFirst = /^\W*(please\s+)?(enter\s+(the\s+)?)?(otp|one[\s-]?time|ओटीपी)/i.test(words.trim());
    if (OTP.test(own) || (OTP.test(words) && (otpFirst || !CONTACT.test(words)))) return block('otp', 'OTP: the operator types it');
    if (isCheckbox(el) && DECLARATION.test(blob)) return block('declaration', 'declaration: the customer must read and tick it');
    return null;
  }

  function pressBlock(el: any, label?: any) {
    if (!el) return null;
    var visible = String((el && (el.innerText || el.textContent || el.value)) || '');
    var blob = textOf(el) + ' ' + visible + ' ' + String(label || '');
    if (isCheckbox(el) && DECLARATION.test(blob)) return block('declaration', 'declaration: the customer must read and tick it');
    // A label wrapping a declaration checkbox ticks it when pressed.
    try {
      var tag = String(el.tagName || '').toLowerCase();
      var target = tag === 'label' ? (el.control || (el.htmlFor && el.ownerDocument && el.ownerDocument.getElementById(el.htmlFor)) || (el.querySelector && el.querySelector('input[type="checkbox"]'))) : null;
      if (target && isCheckbox(target) && DECLARATION.test(blob + ' ' + textOf(target))) return block('declaration', 'declaration: the customer must read and tick it');
    } catch (e) { /* no label target */ }
    if (FINAL_SUBMIT.test(blob)) return block('final_submit', 'final submit or payment: the operator presses it');
    return null;
  }

  root.CcActionGuard = { fillBlock: fillBlock, pressBlock: pressBlock, textOf: textOf };
})(typeof globalThis !== 'undefined' ? globalThis : this);

if (typeof module !== 'undefined') module.exports = (globalThis as any).CcActionGuard;
