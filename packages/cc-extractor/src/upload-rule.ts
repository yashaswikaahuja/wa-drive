/**
 * upload-rule — read a file input's size and type rule from the page
 *
 * Exam and service portals print the upload rule next to the file box, for
 * example "Photo (JPG, 20-50 KB, 200 x 230 px)" or "Signature: max 20 KB,
 * 3.5 cm x 1.5 cm". This module finds that text and turns it into numbers so
 * the server can fit the file before the extension places it (roadmap 1.1/1.2).
 *
 * Public API (on (globalThis as any).CcUploadRule):
 *   parse(text, accept?) => rule | null   pure, no DOM
 *   read(el, label?)     => rule | null   gathers text around one <input type=file>
 *
 * rule: { formats?, minKb?, maxKb?, widthPx?, heightPx?, widthCm?, heightCm?, hint }
 *   formats: lower-case extensions (jpg, png, pdf, ...); jpeg is reported as jpg. `image`
 *            means accept="image/*": any image type, not only the ones listed.
 *   hint: the text the rule came from (≤ 160 chars) so the operator can check it.
 *
 * The reader stops climbing at a container that holds a second file input, so a
 * block listing both photo and signature rules is not read for either box.
 */
(function (root: any) {
  'use strict';

  var NUM = '(\\d+(?:\\.\\d+)?)';
  var UNIT = '(kb|mb)';
  var MAX_WORDS = '(?:max(?:imum)?\\.?|up ?to|less than|not (?:to )?exceed(?:ing)?|should not exceed|below|under|within|<=?|≤|अधिकतम)';
  var MIN_WORDS = '(?:min(?:imum)?\\.?|at ?least|more than|above|>=?|≥|न्यूनतम)';
  var FILLER = '(?:\\s*(?:file\\s*)?(?:size\\s*)?(?:of\\s*)?(?:is\\s*)?(?:should be\\s*)?[:\\-]?\\s*)';

  var RANGE_RE = new RegExp(NUM + '\\s*' + UNIT + '?\\s*(?:-|to|and|से)\\s*' + NUM + '\\s*' + UNIT + '(?![a-z])');
  var MAX_RE = new RegExp(MAX_WORDS + FILLER + NUM + '\\s*' + UNIT + '(?![a-z])');
  var MAX_AFTER_RE = new RegExp(NUM + '\\s*' + UNIT + '\\s*(?:max(?:imum)?\\.?|or less)(?![a-z])');
  var MIN_RE = new RegExp(MIN_WORDS + FILLER + NUM + '\\s*' + UNIT + '(?![a-z])');
  var ANY_SIZE_RE = new RegExp(NUM + '\\s*' + UNIT + '(?![a-z])', 'g');
  var PX_RE = /(\d{2,4})\s*(?:px|pixels?)?\s*x\s*(\d{2,4})\s*(?:px|pixels?)/;
  var PX_WH_RE = /width\s*[:\-]?\s*(\d{2,4})\s*(?:px|pixels?)[^\d]{0,40}height\s*[:\-]?\s*(\d{2,4})\s*(?:px|pixels?)/;
  var LEN_RE = /(\d+(?:\.\d+)?)\s*(cm|mm)?\s*(?:\((?:w|width)\)\s*)?x\s*(\d+(?:\.\d+)?)\s*(cm|mm)(?![a-z])/;
  var FORMAT_RE = /\b(jpe?g|png|pdf|gif|webp|bmp|tiff?)\b/g;

  function normalize(text: any) {
    return String(text || '')
      .toLowerCase()
      .replace(/[\u2012\u2013\u2014\u2015~]/g, '-')
      .replace(/[×✕✖*]/g, ' x ')
      .replace(/केबी/g, 'kb')
      .replace(/एमबी/g, 'mb')
      .replace(/kilo ?bytes?/g, 'kb')
      .replace(/mega ?bytes?/g, 'mb')
      .replace(/\bk\.b\.?/g, 'kb')
      .replace(/\bm\.b\.?/g, 'mb')
      .replace(/\s+/g, ' ')
      .trim();
  }

  function toKb(value: any, unit: any) {
    var n = Number(value);
    if (!isFinite(n) || n <= 0) return null;
    var kb = unit === 'mb' ? n * 1024 : n;
    return Math.round(kb * 100) / 100;
  }

  function formatsFromAccept(accept: any) {
    var out: string[] = [];
    String(accept || '').toLowerCase().split(',').forEach(function (part) {
      var p = part.trim();
      if (!p) return;
      if (p === 'image/jpeg' || p === 'image/jpg' || p === '.jpg' || p === '.jpeg') out.push('jpg');
      else if (p === 'image/png' || p === '.png') out.push('png');
      else if (p === 'application/pdf' || p === '.pdf') out.push('pdf');
      else if (p === 'image/gif' || p === '.gif') out.push('gif');
      else if (p === 'image/webp' || p === '.webp') out.push('webp');
      else if (p === 'image/*') out.push('image');
    });
    return out;
  }

  function uniq(list: string[]) {
    var seen: any = {};
    return list.filter(function (x) { if (seen[x]) return false; seen[x] = true; return true; });
  }

  function parse(text: any, accept?: any) {
    var t = normalize(text);
    var rule: any = {};
    var range = t.match(RANGE_RE);
    if (range) {
      var unit = range[2] || range[4];
      var lo = toKb(range[1], unit);
      var hi = toKb(range[3], range[4]);
      if (lo != null && hi != null && lo < hi) { rule.minKb = lo; rule.maxKb = hi; }
    }
    if (rule.maxKb == null) {
      var max = t.match(MAX_RE) || t.match(MAX_AFTER_RE);
      if (max) {
        var mx = toKb(max[1], max[2]);
        if (mx != null) rule.maxKb = mx;
      }
    }
    if (rule.minKb == null) {
      var min = t.match(MIN_RE);
      if (min) {
        var mn = toKb(min[1], min[2]);
        if (mn != null && (rule.maxKb == null || mn < rule.maxKb)) rule.minKb = mn;
      }
    }
    if (rule.maxKb == null && rule.minKb == null) {
      var sizes = t.match(ANY_SIZE_RE) || [];
      if (sizes.length === 1) {
        var lone = sizes[0].match(new RegExp(NUM + '\\s*' + UNIT));
        var lk = lone ? toKb(lone[1], lone[2]) : null;
        if (lk != null) rule.maxKb = lk;
      }
    }
    var px = t.match(PX_RE) || t.match(PX_WH_RE);
    if (px) {
      var w = Number(px[1]), h = Number(px[2]);
      if (w >= 20 && h >= 20 && w <= 5000 && h <= 5000) { rule.widthPx = w; rule.heightPx = h; }
    }
    var len = t.match(LEN_RE);
    if (len) {
      var unitA = len[2] || len[4];
      var wc = Number(len[1]) / (unitA === 'mm' ? 10 : 1);
      var hc = Number(len[3]) / (len[4] === 'mm' ? 10 : 1);
      if (wc > 0 && hc > 0 && wc < 60 && hc < 60) {
        rule.widthCm = Math.round(wc * 100) / 100;
        rule.heightCm = Math.round(hc * 100) / 100;
      }
    }
    var formats: string[] = [];
    var m;
    FORMAT_RE.lastIndex = 0;
    while ((m = FORMAT_RE.exec(t))) formats.push(m[1].indexOf('jp') === 0 ? 'jpg' : m[1].replace(/^tif$/, 'tiff'));
    formats = uniq(formats.concat(formatsFromAccept(accept)));
    if (formats.length) rule.formats = formats;
    if (!Object.keys(rule).length) return null;
    var hasNumbers = rule.minKb != null || rule.maxKb != null || rule.widthPx != null || rule.widthCm != null;
    rule.hint = hasNumbers ? String(text || '').replace(/\s+/g, ' ').trim().slice(0, 160) : '';
    return rule;
  }

  function textOf(node: any) {
    if (!node) return '';
    var s = node.innerText != null ? node.innerText : node.textContent;
    return String(s || '').replace(/\s+/g, ' ').trim();
  }

  function fileInputCount(node: any) {
    try { return node.querySelectorAll ? node.querySelectorAll('input[type="file"]').length : 0; }
    catch (e) { return 0; }
  }

  function describedBy(el: any) {
    var ids = String((el && el.getAttribute && el.getAttribute('aria-describedby')) || '').split(/\s+/).filter(Boolean);
    var doc = el && el.ownerDocument;
    return ids.map(function (id) { return textOf(doc && doc.getElementById ? doc.getElementById(id) : null); }).join(' ');
  }

  function hasNumbers(rule: any) {
    return !!(rule && (rule.minKb != null || rule.maxKb != null || rule.widthPx != null || rule.widthCm != null));
  }

  function read(el: any, label?: any) {
    if (!el) return null;
    var accept = (el.accept || (el.getAttribute && el.getAttribute('accept'))) || '';
    var own = [label, describedBy(el), el.title, el.getAttribute && el.getAttribute('data-rule')]
      .filter(Boolean).join(' ');
    var rule = parse(own, accept);
    if (hasNumbers(rule)) return rule;
    var node = el.parentElement;
    for (var depth = 0; node && depth < 5; depth++, node = node.parentElement) {
      if (fileInputCount(node) > 1) break;
      var text = textOf(node);
      if (text.length > 600) break;
      var found = parse(own + ' ' + text, accept);
      if (hasNumbers(found)) {
        found.hint = text.slice(0, 160);
        return found;
      }
    }
    return rule;
  }

  root.CcUploadRule = { parse: parse, read: read };
})(typeof globalThis !== 'undefined' ? globalThis : this);

if (typeof module !== 'undefined' && module.exports) {
  module.exports = (typeof globalThis !== 'undefined' ? globalThis : this).CcUploadRule;
}
