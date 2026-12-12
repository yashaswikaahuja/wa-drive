/**
 * AUTO-GENERATED — do not edit.
 * Source: @cc/extractor
 * Rebuild: pnpm --filter cybercontrol-extension build
 */

/* ==== upload-rule.ts ==== */
(function(root) {
  "use strict";
  var NUM = "(\\d+(?:\\.\\d+)?)";
  var UNIT = "(kb|mb)";
  var MAX_WORDS = "(?:max(?:imum)?\\.?|up ?to|less than|not (?:to )?exceed(?:ing)?|should not exceed|below|under|within|<=?|\u2264|\u0905\u0927\u093F\u0915\u0924\u092E)";
  var MIN_WORDS = "(?:min(?:imum)?\\.?|at ?least|more than|above|>=?|\u2265|\u0928\u094D\u092F\u0942\u0928\u0924\u092E)";
  var FILLER = "(?:\\s*(?:file\\s*)?(?:size\\s*)?(?:of\\s*)?(?:is\\s*)?(?:should be\\s*)?[:\\-]?\\s*)";
  var RANGE_RE = new RegExp(NUM + "\\s*" + UNIT + "?\\s*(?:-|to|and|\u0938\u0947)\\s*" + NUM + "\\s*" + UNIT + "(?![a-z])");
  var MAX_RE = new RegExp(MAX_WORDS + FILLER + NUM + "\\s*" + UNIT + "(?![a-z])");
  var MAX_AFTER_RE = new RegExp(NUM + "\\s*" + UNIT + "\\s*(?:max(?:imum)?\\.?|or less)(?![a-z])");
  var MIN_RE = new RegExp(MIN_WORDS + FILLER + NUM + "\\s*" + UNIT + "(?![a-z])");
  var ANY_SIZE_RE = new RegExp(NUM + "\\s*" + UNIT + "(?![a-z])", "g");
  var PX_RE = /(\d{2,4})\s*(?:px|pixels?)?\s*x\s*(\d{2,4})\s*(?:px|pixels?)/;
  var PX_WH_RE = /width\s*[:\-]?\s*(\d{2,4})\s*(?:px|pixels?)[^\d]{0,40}height\s*[:\-]?\s*(\d{2,4})\s*(?:px|pixels?)/;
  var LEN_RE = /(\d+(?:\.\d+)?)\s*(cm|mm)?\s*(?:\((?:w|width)\)\s*)?x\s*(\d+(?:\.\d+)?)\s*(cm|mm)(?![a-z])/;
  var FORMAT_RE = /\b(jpe?g|png|pdf|gif|webp|bmp|tiff?)\b/g;
  function normalize(text) {
    return String(text || "").toLowerCase().replace(/[\u2012\u2013\u2014\u2015~]/g, "-").replace(/[×✕✖*]/g, " x ").replace(/केबी/g, "kb").replace(/एमबी/g, "mb").replace(/kilo ?bytes?/g, "kb").replace(/mega ?bytes?/g, "mb").replace(/\bk\.b\.?/g, "kb").replace(/\bm\.b\.?/g, "mb").replace(/\s+/g, " ").trim();
  }
  function toKb(value, unit) {
    var n = Number(value);
    if (!isFinite(n) || n <= 0) return null;
    var kb = unit === "mb" ? n * 1024 : n;
    return Math.round(kb * 100) / 100;
  }
  function formatsFromAccept(accept) {
    var out = [];
    String(accept || "").toLowerCase().split(",").forEach(function(part) {
      var p = part.trim();
      if (!p) return;
      if (p === "image/jpeg" || p === "image/jpg" || p === ".jpg" || p === ".jpeg") out.push("jpg");
      else if (p === "image/png" || p === ".png") out.push("png");
      else if (p === "application/pdf" || p === ".pdf") out.push("pdf");
      else if (p === "image/gif" || p === ".gif") out.push("gif");
      else if (p === "image/webp" || p === ".webp") out.push("webp");
      else if (p === "image/*") out.push("image");
    });
    return out;
  }
  function uniq(list) {
    var seen = {};
    return list.filter(function(x) {
      if (seen[x]) return false;
      seen[x] = true;
      return true;
    });
  }
  function parse(text, accept) {
    var t = normalize(text);
    var rule = {};
    var range = t.match(RANGE_RE);
    if (range) {
      var unit = range[2] || range[4];
      var lo = toKb(range[1], unit);
      var hi = toKb(range[3], range[4]);
      if (lo != null && hi != null && lo < hi) {
        rule.minKb = lo;
        rule.maxKb = hi;
      }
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
        var lone = sizes[0].match(new RegExp(NUM + "\\s*" + UNIT));
        var lk = lone ? toKb(lone[1], lone[2]) : null;
        if (lk != null) rule.maxKb = lk;
      }
    }
    var px = t.match(PX_RE) || t.match(PX_WH_RE);
    if (px) {
      var w = Number(px[1]), h = Number(px[2]);
      if (w >= 20 && h >= 20 && w <= 5e3 && h <= 5e3) {
        rule.widthPx = w;
        rule.heightPx = h;
      }
    }
    var len = t.match(LEN_RE);
    if (len) {
      var unitA = len[2] || len[4];
      var wc = Number(len[1]) / (unitA === "mm" ? 10 : 1);
      var hc = Number(len[3]) / (len[4] === "mm" ? 10 : 1);
      if (wc > 0 && hc > 0 && wc < 60 && hc < 60) {
        rule.widthCm = Math.round(wc * 100) / 100;
        rule.heightCm = Math.round(hc * 100) / 100;
      }
    }
    var formats = [];
    var m;
    FORMAT_RE.lastIndex = 0;
    while (m = FORMAT_RE.exec(t)) formats.push(m[1].indexOf("jp") === 0 ? "jpg" : m[1].replace(/^tif$/, "tiff"));
    formats = uniq(formats.concat(formatsFromAccept(accept)));
    if (formats.length) rule.formats = formats;
    if (!Object.keys(rule).length) return null;
    var hasNumbers2 = rule.minKb != null || rule.maxKb != null || rule.widthPx != null || rule.widthCm != null;
    rule.hint = hasNumbers2 ? String(text || "").replace(/\s+/g, " ").trim().slice(0, 160) : "";
    return rule;
  }
  function textOf(node) {
    if (!node) return "";
    var s = node.innerText != null ? node.innerText : node.textContent;
    return String(s || "").replace(/\s+/g, " ").trim();
  }
  function fileInputCount(node) {
    try {
      return node.querySelectorAll ? node.querySelectorAll('input[type="file"]').length : 0;
    } catch (e) {
      return 0;
    }
  }
  function describedBy(el) {
    var ids = String(el && el.getAttribute && el.getAttribute("aria-describedby") || "").split(/\s+/).filter(Boolean);
    var doc = el && el.ownerDocument;
    return ids.map(function(id) {
      return textOf(doc && doc.getElementById ? doc.getElementById(id) : null);
    }).join(" ");
  }
  function hasNumbers(rule) {
    return !!(rule && (rule.minKb != null || rule.maxKb != null || rule.widthPx != null || rule.widthCm != null));
  }
  function read(el, label) {
    if (!el) return null;
    var accept = el.accept || el.getAttribute && el.getAttribute("accept") || "";
    var own = [label, describedBy(el), el.title, el.getAttribute && el.getAttribute("data-rule")].filter(Boolean).join(" ");
    var rule = parse(own, accept);
    if (hasNumbers(rule)) return rule;
    var node = el.parentElement;
    for (var depth = 0; node && depth < 5; depth++, node = node.parentElement) {
      if (fileInputCount(node) > 1) break;
      var text = textOf(node);
      if (text.length > 600) break;
      var found = parse(own + " " + text, accept);
      if (hasNumbers(found)) {
        found.hint = text.slice(0, 160);
        return found;
      }
    }
    return rule;
  }
  root.CcUploadRule = { parse, read };
})(typeof globalThis !== "undefined" ? globalThis : this);
if (typeof module !== "undefined" && module.exports) {
  module.exports = (typeof globalThis !== "undefined" ? globalThis : this).CcUploadRule;
}

/* ==== form-context.ts ==== */
(function(root2) {
  "use strict";
  var JOURNEY_RE = /\b(from|to|source|destination|origin|depart|arriv|journey|travel|station|boarding|onward|return|leaving|going|city|date)\b/i;
  function isJourneyLike(el, labelHint) {
    if (!el) return false;
    var blob = [
      labelHint || "",
      el.getAttribute && el.getAttribute("aria-label"),
      el.getAttribute && el.getAttribute("placeholder"),
      el.placeholder,
      el.id,
      el.name,
      typeof el.className === "string" ? el.className : "",
      el.getAttribute && el.getAttribute("data-testid")
    ].filter(Boolean).join(" ");
    return JOURNEY_RE.test(blob);
  }
  function hitsControl(el, top) {
    if (!top) return false;
    if (top === el) return true;
    if (el.contains && el.contains(top)) return true;
    if (top.contains && top.contains(el)) return true;
    var id = el.id;
    if (id && top.getAttribute && top.getAttribute("for") === id) return true;
    if (id && top.closest && top.closest('label[for="' + id + '"]')) return true;
    return false;
  }
  function select2Box(el) {
    if (!el || String(el.tagName || "").toUpperCase() !== "SELECT") return null;
    if (!/\bselect2-hidden-accessible\b/.test(String(el.className || ""))) return null;
    var next = el.nextElementSibling;
    return next && /\bselect2(-container)?\b/.test(String(next.className || "")) ? next : null;
  }
  function isVisuallyPresent(el, view) {
    if (!el) return false;
    var s2 = select2Box(el);
    if (s2) return isVisuallyPresent(s2, view);
    if (typeof el.getBoundingClientRect !== "function") return true;
    var box = el.getBoundingClientRect();
    if (!box || box.width < 2 || box.height < 2) return false;
    if (typeof el.getClientRects === "function") {
      var rects = el.getClientRects();
      if (!rects || rects.length === 0) return false;
    }
    if (el.closest) {
      if (el.closest("[hidden]")) return false;
      if (el.closest('[aria-hidden="true"]')) return false;
      var details = el.closest("details");
      if (details && !details.open) return false;
    }
    var getStyle = view && view.getComputedStyle || typeof window !== "undefined" && window.getComputedStyle;
    if (typeof getStyle === "function") {
      var style = getStyle(el);
      if (style && (style.display === "none" || style.visibility === "hidden" || String(style.opacity) === "0")) return false;
    }
    var hit = view && view.elementFromPoint;
    var iw = view && view.innerWidth;
    var ih = view && view.innerHeight;
    if (typeof hit !== "function" && typeof document !== "undefined" && document.elementFromPoint) {
      hit = function(x, y) {
        return document.elementFromPoint(x, y);
      };
      iw = window.innerWidth;
      ih = window.innerHeight;
    }
    if (typeof hit === "function" && iw && ih) {
      var cx = box.left + box.width / 2;
      var cy = box.top + box.height / 2;
      var inView = cx >= 0 && cy >= 0 && cx <= iw && cy <= ih;
      var top = inView ? hit(cx, cy) : null;
      if (inView && !hitsControl(el, top) && !isAdCover(top, el)) return false;
    }
    return true;
  }
  function isAdCover(top, el) {
    if (!top || top === el) return false;
    var node = top;
    var hops = 0;
    while (node && hops < 6) {
      var tag = String(node.tagName || "").toLowerCase();
      if (tag === "iframe" || tag === "ins") return true;
      var blob = ((node.id || "") + " " + (typeof node.className === "string" ? node.className : "")).toLowerCase();
      if (/adplus|adsbygoogle|google_ads|google_vignette|ad-overlay|ad_overlay/.test(blob)) return true;
      node = node.parentElement;
      hops += 1;
    }
    return false;
  }
  function isInSkipContext(el) {
    if (!el || !el.closest) return false;
    if (el.closest('nav,header,footer,[role="navigation"],[role="banner"]')) return true;
    var searchHost = el.closest('[role="search"]');
    if (!searchHost) return false;
    if (isJourneyLike(el) || isJourneyLike(searchHost)) return false;
    return true;
  }
  function isGoodLabel(s, ccDomUtils) {
    if (ccDomUtils && typeof ccDomUtils.isGoodLabel === "function") {
      return ccDomUtils.isGoodLabel(s);
    }
    if (!s || typeof s !== "string") return false;
    const t = s.trim();
    return t.length >= 2 && /[a-zA-Z0-9]/.test(t);
  }
  function isAdFrameUrl(url) {
    return /doubleclick|googlesyndication|googleads|adservice|adnxs|adplus|facebook\.com\/tr|hotjar|clarity\.ms/i.test(String(url || ""));
  }
  function sameOriginDocs(rootDoc) {
    var out = [];
    function walk(doc) {
      if (!doc || out.indexOf(doc) !== -1) return;
      var href = "";
      try {
        href = doc.location && doc.location.href || "";
      } catch (e) {
        href = "";
      }
      if (isAdFrameUrl(href)) return;
      out.push(doc);
      var frames = [];
      try {
        frames = doc.querySelectorAll("iframe,frame");
      } catch (e2) {
        return;
      }
      for (var i = 0; i < frames.length; i++) {
        var frame = frames[i];
        var tag = String(frame && frame.tagName || "").toLowerCase();
        if (tag && tag !== "iframe" && tag !== "frame") continue;
        var child = null;
        try {
          child = frame.contentDocument;
        } catch (e3) {
          child = null;
        }
        if (child) walk(child);
      }
    }
    walk(rootDoc);
    return out;
  }
  function hasContentEditable(doc) {
    var nodes = [];
    try {
      nodes = doc.querySelectorAll('[contenteditable="true"],[contenteditable=""],[contenteditable]');
    } catch (e) {
      return false;
    }
    for (var i = 0; i < nodes.length; i++) {
      var el = nodes[i];
      var tag = String(el && el.tagName || "").toLowerCase();
      if (tag === "input" || tag === "textarea" || tag === "select") continue;
      if (el && el.isContentEditable === true) return true;
      var raw = el && el.getAttribute && el.getAttribute("contenteditable");
      if (raw == null) continue;
      raw = String(raw).toLowerCase().trim();
      if (raw === "true" || raw === "") return true;
    }
    return false;
  }
  function hasLocalFormContext(doc, ccDomUtils) {
    if (!doc || typeof doc.querySelectorAll !== "function") return false;
    const forms = doc.querySelectorAll("form");
    if (forms.length > 0) return true;
    if (hasContentEditable(doc)) return true;
    const inputs = doc.querySelectorAll(
      'input[type="text"],input[type="email"],input[type="tel"],input[type="search"],input[type="date"],input[type="number"],input[type="range"],input:not([type]),textarea,select,input[type="checkbox"],input[type="radio"],[role="combobox"],[role="checkbox"],[role="radio"]'
    );
    let labeled = 0;
    inputs.forEach(function(el) {
      if (isInSkipContext(el)) return;
      const lbl = ccDomUtils && typeof ccDomUtils.getLabel === "function" ? ccDomUtils.getLabel(el) : el.getAttribute && el.getAttribute("aria-label") || el.placeholder || "";
      if (lbl || isJourneyLike(el, lbl) || el.tagName && String(el.tagName).toLowerCase() === "select" || el.type === "number" || el.type === "range") labeled++;
    });
    return labeled >= 1;
  }
  function hasFormContext(doc, ccDomUtils) {
    var docs = sameOriginDocs(doc);
    for (var i = 0; i < docs.length; i++) {
      if (hasLocalFormContext(docs[i], ccDomUtils)) return true;
    }
    return false;
  }
  root2.CcFormContext = { isInSkipContext, isGoodLabel, hasFormContext, isJourneyLike, isVisuallyPresent, sameOriginDocs };
})(typeof globalThis !== "undefined" ? globalThis : this);
if (typeof module !== "undefined" && module.exports) {
  module.exports = (typeof globalThis !== "undefined" ? globalThis : root).CcFormContext;
}

/* ==== scan-standard-fields.ts ==== */
(function(root2) {
  "use strict";
  var INPUT_SELECTOR = 'input[type="text"],input[type="email"],input[type="tel"],input[type="number"],input[type="date"],input[type="search"],input[type="file"],input[type="radio"],input[type="checkbox"],input[type="range"],input[type="submit"],input:not([type]),textarea,select,input[type="password"],[contenteditable="true"],[contenteditable=""]';
  var SKIP_META_HARD_RE = /token|csrf|recaptcha/i;
  var HUMAN_GATE_RE = /captcha|otp/i;
  var SKIP_META_SOFT_RE = /search|query|filter/i;
  var JOURNEY_RE = /\b(from|to|source|destination|origin|depart|arriv|journey|travel|station|boarding|onward|return|leaving|going|city|date)\b/i;
  var AGREEMENT_RE = /\b(i\s+)?(agree|accept|confirm|declare|certify|consent|terms|self.declaration)\b/i;
  var DECLARATION_RE = /\b(i\s+)?(hereby|declare|declaration|certify|undertake|undertaking|consent|agree|accept|affirm|verified)\b|terms\s*(and|&)\s*conditions|घोषणा|सहमत|प्रमाणित/i;
  function isJourneyMeta(meta, label) {
    return JOURNEY_RE.test(String(meta || "") + " " + String(label || ""));
  }
  function isPageSearch(el) {
    if (!el) return false;
    var t = String(el.type || "").toLowerCase();
    if (t === "hidden" || t === "submit" || t === "button" || t === "password" || t === "image" || t === "reset" || t === "checkbox" || t === "radio" || t === "file") return false;
    var meta = ((el.id || "") + " " + (el.name || "") + " " + (typeof el.className === "string" ? el.className : "")).toLowerCase();
    if (SKIP_META_HARD_RE.test(meta) || HUMAN_GATE_RE.test(meta)) return false;
    if (t === "search") return true;
    if (/(^|[^a-z])(search_query|search|query)([^a-z]|$)/.test(meta) && !/(^|[^a-z])filter([^a-z]|$)/.test(meta)) return true;
    var hint = String(el.placeholder || el.getAttribute && (el.getAttribute("aria-label") || el.getAttribute("title")) || "").toLowerCase();
    return /^\s*search\b/.test(hint);
  }
  function isContentEditable(el) {
    if (!el) return false;
    var tag = String(el.tagName || "").toLowerCase();
    if (tag === "input" || tag === "textarea" || tag === "select") return false;
    if (el.isContentEditable === true) return true;
    var raw = el.getAttribute && el.getAttribute("contenteditable");
    if (raw == null) return false;
    raw = String(raw).toLowerCase().trim();
    return raw === "true" || raw === "";
  }
  function uniqueSearchSelector(el, doc) {
    if (!doc || typeof doc.querySelectorAll !== "function") return null;
    var sel = 'input[type="search"]';
    try {
      var hits = doc.querySelectorAll(sel);
      if (hits && hits.length === 1 && hits[0] === el) return sel;
    } catch (e) {
    }
    return null;
  }
  function isMaskedIdBox(el, label) {
    if (!el || String(el.type || "").toLowerCase() !== "password") return false;
    if (!el.id && !el.name) return false;
    var aria = el.getAttribute ? el.getAttribute("aria-label") || "" : "";
    var blob = [el.id, el.name, aria, el.placeholder, label].filter(Boolean).join(" ").toLowerCase();
    if (/pass\s*word|passwd|pwd|\bpin\b|mpin|login|secret|security/.test(blob)) return false;
    return /aadhaa?r|aadhar|\buid\b|\bvid\b|virtual\s*id/.test(blob);
  }
  function uniqueRangeSelector(el, doc) {
    if (!doc || typeof doc.querySelectorAll !== "function") return null;
    var sel = 'input[type="range"]';
    try {
      var hits = doc.querySelectorAll(sel);
      if (hits && hits.length === 1 && hits[0] === el) return sel;
    } catch (e) {
    }
    return null;
  }
  var FORM_FIELD_QUERY = [
    'input[type="text"]',
    'input[type="email"]',
    'input[type="tel"]',
    'input[type="number"]',
    'input[type="date"]',
    'input[type="radio"]',
    'input[type="checkbox"]',
    'input[type="range"]',
    "input:not([type])",
    "textarea",
    "select"
  ].join(",");
  function domFieldIndex(doc, el) {
    if (!doc || !el || typeof doc.querySelectorAll !== "function") return -1;
    var all = doc.querySelectorAll(FORM_FIELD_QUERY);
    for (var i = 0; i < all.length; i++) {
      if (all[i] === el) return i;
    }
    return -1;
  }
  function countAttr(doc, attr, value) {
    if (!doc || typeof doc.querySelectorAll !== "function" || value == null || value === "") return 0;
    try {
      var hits = doc.querySelectorAll("[" + attr + '="' + String(value).replace(/\\/g, "\\\\").replace(/"/g, '\\"') + '"]');
      var n = 0;
      for (var i = 0; i < hits.length; i++) {
        var h = hits[i];
        if (String(h.tagName || "").toUpperCase() === "INPUT" && String(h.type || "").toLowerCase() === "hidden") continue;
        n++;
      }
      return n;
    } catch (e) {
      return 0;
    }
  }
  function makeSelector(el, doc) {
    var domIdx = -1;
    if (el.id) {
      var idSel = el.id.match(/^\d/) ? '[id="' + el.id + '"]' : "#" + el.id;
      if (countAttr(doc, "id", el.id) <= 1) return idSel;
      domIdx = domFieldIndex(doc, el);
      return domIdx >= 0 ? "form-field-" + domIdx : idSel;
    }
    if (el.name) {
      if (countAttr(doc, "name", el.name) <= 1) return '[name="' + el.name + '"]';
      domIdx = domFieldIndex(doc, el);
      return domIdx >= 0 ? "form-field-" + domIdx : '[name="' + el.name + '"]';
    }
    var fcn = el.getAttribute && (el.getAttribute("formcontrolname") || el.getAttribute("ng-reflect-name"));
    if (fcn && doc && typeof doc.querySelectorAll === "function") {
      var fcnSel = '[formcontrolname="' + String(fcn).replace(/\\/g, "\\\\").replace(/"/g, '\\"') + '"]';
      try {
        var hits = doc.querySelectorAll(fcnSel);
        if (hits && hits.length === 1) return fcnSel;
      } catch (e) {
      }
    }
    var domIdx = domFieldIndex(doc, el);
    if (domIdx >= 0) return "form-field-" + domIdx;
    return null;
  }
  function makeRadioSelector(el) {
    if (el.id) return el.id.match(/^\d/) ? '[id="' + el.id + '"]' : "#" + el.id;
    return '[name="' + el.name + '"][value="' + el.value + '"]';
  }
  function attrOf(el, name) {
    if (!el) return "";
    if (el.getAttribute) {
      var v = el.getAttribute(name);
      if (v != null && String(v).trim()) return String(v).trim();
    }
    if (el[name] != null && String(el[name]).trim()) return String(el[name]).trim();
    return "";
  }
  function splitHiEn(text) {
    var raw = String(text || "").replace(/\s+/g, " ").trim();
    var hi = "";
    var en = "";
    var parts = raw.split(/\s*\/\s*/);
    for (var i = 0; i < parts.length; i++) {
      var p = parts[i].trim();
      if (!p) continue;
      if (/[\u0900-\u097F]/.test(p) && !hi) hi = p;
      else if (/[A-Za-z]/.test(p) && !en) en = p;
    }
    if (!en && !hi) en = raw;
    return { labelHi: hi, labelEn: en || raw, text: raw };
  }
  function isPlaceholderOption(text, value) {
    var t = String(text || "").trim();
    var v = String(value == null ? "" : value).trim();
    if (!t) return true;
    if (/^(select|choose|--|please select|loading)/i.test(t)) return true;
    if (v === "" || v === "-1") return true;
    return false;
  }
  function collectSelectOptions(el) {
    var nodes = el && el.querySelectorAll ? el.querySelectorAll("option") : [];
    var labels = [];
    var details = [];
    for (var i = 0; i < nodes.length; i++) {
      var o = nodes[i];
      var text = String(o && (o.textContent || o.label) || "").trim();
      var value = o && o.value != null ? String(o.value) : text;
      if (isPlaceholderOption(text, value)) continue;
      var split = splitHiEn(text);
      labels.push(text);
      details.push({ value, labelHi: split.labelHi, labelEn: split.labelEn, text });
    }
    return { labels, details, dynamic: labels.length === 0 || looksAjaxSelect(el) };
  }
  function looksAjaxSelect(el) {
    if (!el) return false;
    if (el.disabled === true || el.getAttribute && el.getAttribute("disabled") != null && el.getAttribute("disabled") !== "false") return true;
    var blob = [
      el.className,
      el.id,
      el.name,
      attrOf(el, "data-url"),
      attrOf(el, "data-source"),
      attrOf(el, "data-ajax"),
      attrOf(el, "data-parent"),
      attrOf(el, "data-depends"),
      attrOf(el, "data-depends-on"),
      attrOf(el, "data-cascade-parent")
    ].filter(Boolean).join(" ");
    if (/ajax|dependent|cascade|select2-ajax|ng-select/i.test(blob)) return true;
    if (attrOf(el, "data-url") || attrOf(el, "data-source") || attrOf(el, "data-ajax")) return true;
    if (attrOf(el, "data-parent") || attrOf(el, "data-depends") || attrOf(el, "data-depends-on") || attrOf(el, "data-cascade-parent")) return true;
    return false;
  }
  function nearbyText(el) {
    if (!el || !el.closest) return "";
    var row = el.closest('tr,.form-group,.form-field,[class*="form-row"],li,fieldset,div');
    if (!row || !row.querySelector) return "";
    var lbl = row.querySelector("label,.label,.field-label,legend,td:first-child,th");
    if (!lbl || lbl === el || lbl.contains && lbl.contains(el)) return "";
    var t = String(lbl.textContent || "").replace(/\s+/g, " ").trim();
    if (t.length < 2 || t.length > 80) return "";
    return t;
  }
  function stripFieldNumber(label) {
    return String(label || "").replace(/^\s*\d+[\.\)]\s*/, "").replace(/^\s*[a-z][\.\)]\s*/i, "").replace(/\s+/g, " ").trim();
  }
  function widgetHintBlob(el) {
    if (!el) return "";
    return [
      el.placeholder || attrOf(el, "placeholder"),
      el.id,
      el.name,
      attrOf(el, "formcontrolname"),
      nearbyText(el)
    ].filter(Boolean).join(" ");
  }
  function pickCloserLabel(el, current) {
    var cur = String(current || "").replace(/\s+/g, " ").trim();
    var hint = widgetHintBlob(el);
    var nearby = nearbyText(el);
    var ph = String(el && (el.placeholder || attrOf(el, "placeholder")) || "").replace(/\s+/g, " ").trim();
    var heading = /country of nationality|^nationality$|^country$/i.test(cur);
    var widgetDate = /date|birth|dob|dd\s*[\/\-.]\s*mm/i.test(hint);
    var widgetFather = /father|pita/i.test(hint);
    var widgetMother = /mother|mata/i.test(hint);
    var nearbyIsHeading = heading && nearby && /country of nationality|^nationality$|^country$/i.test(nearby);
    if (heading && widgetDate) {
      if (nearby && /date|birth|dob/i.test(nearby) && !nearbyIsHeading) return nearby;
      if (/re[\s_-]*type|confirm|verify/i.test(hint + " " + ph)) return "Re-type Date Of Birth";
      return "Date Of Birth";
    }
    if (heading && widgetFather) {
      if (nearby && /father/i.test(nearby) && !nearbyIsHeading) return nearby;
      if (/re[\s_-]*type|confirm|verify/i.test(hint + " " + ph)) return ph && /father/i.test(ph) ? ph : "Re-type Father's Name";
      return ph && /father/i.test(ph) ? ph : nearbyIsHeading ? "Father's Name" : ph || nearby || cur;
    }
    if (heading && widgetMother) {
      if (nearby && /mother/i.test(nearby) && !nearbyIsHeading) return nearby;
      if (/re[\s_-]*type|confirm|verify/i.test(hint + " " + ph)) return ph && /mother/i.test(ph) ? ph : "Re-type Mother's Name";
      return ph && /mother/i.test(ph) ? ph : nearbyIsHeading ? "Mother's Name" : ph || nearby || cur;
    }
    return cur;
  }
  var SYSTEM_NOISE_RE = /^(original code|cb code|location type|department level)$/i;
  var OFFICE_CAPS_RE = /^(STATE|DISTRICT|BLOCK|CIRCLE|CB CODE|LOCATION TYPE|DEPARTMENT LEVEL)$/;
  var COLLIDE_KEYS = ["state", "district", "block", "sub_division", "circle"];
  var ADDRESS_KEYS = ["state", "district", "sub_division", "block", "village", "police_station", "panchayat", "post_office", "ward", "pincode"];
  var PER_APP_KEYS = ["purpose", "apply_to_office"];
  function isSystemNoise(label) {
    return SYSTEM_NOISE_RE.test(String(label || "").trim());
  }
  function isNumericLabel(label) {
    return /^[0-9]{3,}$/.test(String(label || "").trim());
  }
  function isOfficeCapsLabel(label) {
    var lab = String(label || "").trim();
    return lab.length > 0 && lab === lab.toUpperCase() && OFFICE_CAPS_RE.test(lab);
  }
  function localBodyShowWhen(label) {
    var lab = String(label || "").trim();
    var pairs = [
      [/zilla parishad|जिला परिषद/i, "Zilla Parishad"],
      [/municipal corporation|नगर निगम/i, "Municipal Corporation"],
      [/municipal council/i, "Municipal Council"],
      [/notified area/i, "Notified Area Council"],
      [/town panchayat|नगर पंचायत/i, "Town Panchayat"],
      [/^municipality$|नगरपालिका/i, "Municipality"],
      [/^(gram panchayat|ग्राम पंचायत)$/i, "Gram Panchayat"]
    ];
    for (var i = 0; i < pairs.length; i++) {
      if (pairs[i][0].test(lab)) return { local_body_type: pairs[i][1] };
    }
    return null;
  }
  function isTransliterateField(canonicalKey, label) {
    if (/_hindi$/.test(String(canonicalKey || ""))) return true;
    if (isMostlyHindi(label) && /नाम|\bname\b/i.test(String(label || "")) && !/name of applicant|applicant.?s name/i.test(String(label || ""))) return true;
    return false;
  }
  function catalogKeyOf(f) {
    var c = f && f.canonicalKey;
    if (f && f.section && c && COLLIDE_KEYS.indexOf(c) >= 0) return f.section + "." + c;
    return c || null;
  }
  function assignSections(formFields) {
    var seenOffice = false;
    for (var i = 0; i < formFields.length; i++) {
      var f = formFields[i];
      var lab = String(f.label || "").trim();
      if (f.canonicalKey === "apply_to_office" || /apply to (the )?office/i.test(lab)) {
        f.section = "office";
        seenOffice = true;
      } else if (isOfficeCapsLabel(lab) || seenOffice && COLLIDE_KEYS.indexOf(f.canonicalKey) >= 0) {
        f.section = "office";
        seenOffice = true;
      } else if (ADDRESS_KEYS.indexOf(f.canonicalKey) >= 0) {
        f.section = "address";
      }
      f.catalogKey = catalogKeyOf(f);
    }
  }
  function addLocator(locators, seen, type, value) {
    if (!value) return;
    var v = String(value).trim();
    if (!v) return;
    var k = type + ":" + v;
    if (seen[k]) return;
    seen[k] = true;
    locators.push({ type, value: v });
  }
  function buildLocators(el, doc, label, selectorFallback) {
    var locators = [];
    var seen = {};
    if (el && el.id) addLocator(locators, seen, "id", makeSelector({ id: el.id, name: "", getAttribute: function() {
      return "";
    } }, doc) || (el.id.match(/^\d/) ? '[id="' + el.id + '"]' : "#" + el.id));
    if (el && el.name) addLocator(locators, seen, "name", '[name="' + el.name + '"]');
    var split = splitHiEn(label || "");
    addLocator(locators, seen, "label-hi", split.labelHi);
    addLocator(locators, seen, "label-en", split.labelEn);
    addLocator(locators, seen, "placeholder", el && (el.placeholder || attrOf(el, "placeholder")));
    addLocator(locators, seen, "aria", attrOf(el, "aria-label"));
    addLocator(locators, seen, "nearby", nearbyText(el));
    var fcn = attrOf(el, "formcontrolname") || attrOf(el, "ng-reflect-name");
    if (fcn) addLocator(locators, seen, "css", '[formcontrolname="' + String(fcn).replace(/\\/g, "\\\\").replace(/"/g, '\\"') + '"]');
    addLocator(locators, seen, "css", selectorFallback);
    if (el && el.id) addLocator(locators, seen, "xpath", '//*[@id="' + String(el.id).replace(/"/g, '\\"') + '"]');
    return locators;
  }
  function guessCanonicalKey(label, name, id, type, options, placeholder) {
    var lab = stripFieldNumber(label);
    var blob = [label, name, id, type, placeholder].filter(Boolean).join(" ");
    var optBlob = "";
    if (Array.isArray(options)) {
      optBlob = options.map(function(o) {
        return typeof o === "string" ? o : o && (o.text || o.labelEn || o.label || o.value) || "";
      }).join(" ");
    }
    var all = blob + " " + optBlob;
    var t = String(type || "").toLowerCase();
    if (/police\s*station|\bthana\b|थाना/i.test(all)) return "police_station";
    if (/post\s*office|डाकघर/i.test(all) && !/police|thana/i.test(all)) return "post_office";
    if (/\bpanchayat\b|पंचायत/i.test(blob) && !/local body|ग्राम पंचायत.*नगर|नगर पंचायत|नगर निगम/i.test(all)) return "panchayat";
    if (/local body|ग्राम पंचायत|नगर पंचायत|नगर निगम|municipal/i.test(all) && (type === "radio-group" || /local body/i.test(blob))) return "local_body_type";
    if (/\bgender\b|\bsex\b|\bling\b|पुरुष|स्त्री|तृतीय|male.*female|third\s*gender/i.test(all)) return "gender";
    if (/supporting document|document type|आधार कार्ड|राशन कार्ड/i.test(all) && (type === "radio-group" || /document/i.test(blob))) return "supporting_document_type";
    if (/आवेदक|आवेदिका का नाम/i.test(blob) && !/[A-Za-z]{3,}/.test(String(label || ""))) return "name_hindi";
    if (/पिता का नाम/i.test(blob) && !/[A-Za-z]{3,}/.test(String(label || ""))) return "father_name_hindi";
    if (/माता का नाम/i.test(blob) && !/[A-Za-z]{3,}/.test(String(label || ""))) return "mother_name_hindi";
    if (/पति का नाम/i.test(blob) && !/[A-Za-z]{3,}/.test(String(label || ""))) return "husband_name_hindi";
    if (/name of husband|husband.?s name/i.test(blob)) return "husband_name";
    if (/name of father|father.?s name/i.test(blob)) return "father_name";
    if (/name of mother|mother.?s name/i.test(blob)) return "mother_name";
    if (!/father|mother|husband|wife|spouse|guardian|parent/i.test(lab + " " + blob)) {
      if (/\b(full\s*name|candidate\s*name|applicant\s*name|student\s*name)\b/i.test(lab)) return "name";
      if (/^name$/i.test(lab) || /name of applicant|applicant.?s name/i.test(lab)) return "name";
    }
    if (/name of applicant|applicant.?s name/i.test(blob) && !/father|mother|husband/i.test(blob)) return "name";
    if (/e-?mail/i.test(blob)) return "email";
    if (/(mobile|phone|sampark|मोबाइल)/i.test(blob) && !/otp/i.test(blob)) return "mobile";
    if (t === "tel" && !/otp/i.test(all)) return "mobile";
    if (/aadhaar|aadhar/i.test(blob)) {
      if (t === "checkbox" || t === "checkbox-agreement" || t === "radio-group" || t === "mat-checkbox") return null;
      return "aadhaar_number";
    }
    var dobLike = /date of birth|\bbirth date\b|\bdob\b|dateBirth|effectiveDate/i.test(lab + " " + blob) || /dd\s*[\/\-.]\s*mm\s*[\/\-.]\s*yyyy/i.test(String(placeholder || "") + " " + lab);
    var dobNot = /year of passing|education board|qualification/i.test(lab) || /proof|document|certificate|possess/i.test(lab) || t === "radio-group" || t === "checkbox" || t === "checkbox-group" || t === "checkbox-agreement" || t === "mat-radio" || (/^\s*mm\s*[\/\-.]\s*yyyy\s*$/i.test(String(placeholder || "")) || /^\s*mm\s*[\/\-.]\s*yyyy\s*$/i.test(String(label || "")));
    if (dobLike && !dobNot) return "dob";
    if (/matriculation|10th\s*class|class\s*10|sslc/i.test(lab) && /board|education/i.test(lab) || /matriculation.*education board/i.test(lab)) return "board_10th";
    if (/year of passing/i.test(lab)) return "year_of_passing";
    if (/highest.+(education|qualification)/i.test(lab)) return "highest_education_qualification";
    if (/\broll number\b|\broll no\b/i.test(lab)) return "roll_number";
    if (/pin\s*code|pincode|postal code/i.test(blob)) return "pincode";
    var yesNoOnly = Array.isArray(options) && options.length > 0 && options.length <= 3 && options.every(function(o) {
      var s = typeof o === "string" ? o : o && (o.text || o.labelEn || o.label || o.value) || "";
      return /^\s*(yes|no|हाँ|हां|नहीं|ना)\s*$/i.test(String(s));
    });
    if (yesNoOnly) return null;
    if (/\bstate\b|राज्य/i.test(blob) && !/statement/i.test(blob)) return "state";
    if (/\bdistrict\b|जिला/i.test(blob)) return "district";
    if (/sub[\s-]*division|अनुमंडल/i.test(blob)) return "sub_division";
    if (/\bblock\b|प्रखंड/i.test(blob)) return "block";
    if (type === "dropdown" || type === "select" || type === "ng-dropdown" || type === "mat-select") {
      if (/\bcountry\b|देश/i.test(blob) && !/country.?code/i.test(blob)) return "country";
      if (/\bcity\b|शहर/i.test(blob) && !/capacity/i.test(blob)) return "city";
      if (/\btaluka\b|तालुका/i.test(blob)) return "taluka";
      if (/\btehsil\b|तहसील/i.test(blob)) return "tehsil";
      if (/\bmandal\b|मंडल/i.test(blob) && !/commission/i.test(blob)) return "mandal";
    }
    if (/\bvillage\b|गांव|गाँव/i.test(blob)) return "village";
    if (/\bward\b|वार्ड/i.test(blob)) return "ward";
    if (/purpose|उद्देश्य/i.test(blob)) return "purpose";
    if (/^circle$/i.test(String(label || "").trim()) || /(^|\s)circle(\s|$)/i.test(blob) && !/sub[\s-]*division|अनुमंडल/i.test(blob)) return "circle";
    if (/residence type|type of residence|स्थायी|अस्थायी/i.test(all)) return "residence_type";
    if (/photo|photograph|पासपोर्ट साइज/i.test(blob)) return "photo";
    if (/apply to (the )?office|office to apply/i.test(blob)) return "apply_to_office";
    return null;
  }
  function isMostlyHindi(label) {
    var raw = String(label || "");
    var hi = (raw.match(/[\u0900-\u097F]/g) || []).length;
    var en = (raw.match(/[A-Za-z]/g) || []).length;
    return hi >= 4 && en < 3;
  }
  function isMaterializeSelectBox(el) {
    if (!el || String(el.tagName || "").toUpperCase() !== "INPUT") return false;
    var cls = typeof el.className === "string" ? el.className : "";
    if (!/\bselect-dropdown\b/.test(cls)) return false;
    var wrap = el.closest ? el.closest(".select-wrapper") : null;
    var scope = wrap || el.parentElement;
    try {
      return !!(scope && scope.querySelector && scope.querySelector("select"));
    } catch (e) {
      return false;
    }
  }
  function isCarouselChrome(el, label) {
    var blob = [
      label,
      el && el.id,
      el && el.name,
      el && el.className,
      el && attrOf(el, "aria-label")
    ].filter(Boolean).join(" ");
    return /slide[-_]?dot|swiper-pagination|carousel[-_]?dot|slick-dot/i.test(blob);
  }
  function detectHumanGate(el, label, type) {
    var blob = [el && el.id, el && el.name, el && el.className, label, type].filter(Boolean).join(" ");
    if (isCarouselChrome(el, label)) return null;
    if (/captcha/i.test(blob)) return "captcha";
    if (/security\s*code|verification\s*code|image\s*code|enter\s+(the\s+)?(word|text|characters|letters|code)\b[^.]{0,40}\b(image|shown|displayed|above|below|picture)|कैप्चा|सुरक्षा\s*कोड/i.test(String(label || ""))) return "captcha";
    if (/otp/i.test(blob) && !/slide[-_]?dot/i.test(blob)) return "otp";
    if (type === "file") return "upload";
    if (type === "submit") return "submit";
    if (type === "checkbox-agreement") return "agree";
    if (type === "checkbox" && DECLARATION_RE.test(String(label || ""))) return "agree";
    return null;
  }
  function readRules(el, label, type) {
    var rules = {};
    var maxL = el && (el.maxLength || el.maxlength || attrOf(el, "maxlength"));
    if (maxL && Number(maxL) > 0 && Number(maxL) < 1e5) rules.maxLength = Number(maxL);
    var minL = el && (el.minLength || el.minlength || attrOf(el, "minlength"));
    if (minL && Number(minL) > 0) rules.minLength = Number(minL);
    var pat = el && (el.pattern || attrOf(el, "pattern"));
    if (pat) rules.pattern = String(pat);
    var req = el && (el.required === true || el.getAttribute && el.getAttribute("required") != null && el.getAttribute("required") !== "false");
    if (req) rules.required = true;
    var blob = ((label || "") + " " + (el && el.id || "") + " " + (el && el.name || "") + " " + (type || "")).toLowerCase();
    if (/pin\s*code|pincode|postal/.test(blob)) {
      rules.digits = 6;
      if (!rules.maxLength) rules.maxLength = 6;
    }
    if (/(mobile|phone|sampark)/.test(blob) && !/otp/.test(blob)) {
      rules.digits = 10;
      if (!rules.maxLength) rules.maxLength = 10;
    }
    if (/aadhaar|aadhar/.test(blob)) {
      rules.digits = 12;
      if (!rules.maxLength) rules.maxLength = 12;
    }
    if (type === "file") {
      var uploadApi = typeof globalThis !== "undefined" ? globalThis.CcUploadRule : null;
      var upload = uploadApi && typeof uploadApi.read === "function" ? uploadApi.read(el, label) : null;
      if (upload) rules.upload = upload;
    }
    return Object.keys(rules).length ? rules : null;
  }
  function looksLikeDateField(field) {
    if (!field) return false;
    if (field.canonicalKey === "dob") return true;
    var blob = [field.label, field.placeholder, field.id, field.name].filter(Boolean).join(" ");
    return /date of birth|\bdob\b|birth date|dd\s*[\/\-.]\s*mm/i.test(blob);
  }
  var HEADING_SEL = 'h1,h2,h3,h4,h5,h6,legend,[role="heading"],.card-header,.panel-heading,.card-title,.panel-title,.section-title,.section-header,.form-section-title,.accordion-header,.accordion-button,mat-card-title,.mat-card-title,mat-panel-title,.mat-expansion-panel-header';
  var CONTROL_SEL = 'input:not([type="hidden"]),select,textarea';
  function cleanHeading(s) {
    var t = String(s || "").replace(/\s+/g, " ").trim();
    return t.length >= 2 && t.length <= 140 && /[A-Za-z0-9\u0900-\u097F]/.test(t) ? t : "";
  }
  function hasControls(node) {
    try {
      return !!(node.querySelector && node.querySelector(CONTROL_SEL));
    } catch (e) {
      return false;
    }
  }
  function headingOf(node) {
    if (!node || node.nodeType !== 1) return "";
    var tag = String(node.tagName || "").toUpperCase();
    if (tag === "LABEL" || tag === "BUTTON" || tag === "A" || tag === "SCRIPT" || tag === "STYLE") return "";
    if (tag === "UL" || tag === "OL" || tag === "SELECT" || tag === "OPTION" || tag === "DATALIST") return "";
    var cls = typeof node.className === "string" ? node.className : "";
    if (/\b(select-dropdown|dropdown-content|select-wrapper|select2|chosen-|choices|caret)\b/.test(cls)) return "";
    if (hasControls(node)) return "";
    var text = cleanHeading(node.innerText != null ? node.innerText : node.textContent);
    if (!text) return "";
    try {
      if (node.matches && node.matches(HEADING_SEL)) return text;
    } catch (e) {
    }
    try {
      var inner = node.querySelector && node.querySelector(HEADING_SEL);
      if (inner) {
        var it = cleanHeading(inner.innerText != null ? inner.innerText : inner.textContent);
        if (it) return it;
      }
    } catch (e2) {
    }
    var win = node.ownerDocument && node.ownerDocument.defaultView;
    if (win && typeof win.getComputedStyle === "function") {
      try {
        var cs = win.getComputedStyle(node);
        var bg = String(cs.backgroundColor || "");
        var painted = bg && bg !== "transparent" && !/rgba\([^)]*,\s*0\)\s*$/.test(bg);
        var weight = parseInt(String(cs.fontWeight || "400"), 10) || 400;
        if (painted || weight >= 600 && text.length <= 100) return text;
      } catch (e3) {
      }
    }
    return "";
  }
  function nearestHeading(el) {
    var node = el;
    for (var depth = 0; node && depth < 14; depth++) {
      var sib = node.previousElementSibling;
      for (var hops = 0; sib && hops < 10; hops++) {
        var h = headingOf(sib);
        if (h) return h;
        sib = sib.previousElementSibling;
      }
      node = node.parentElement;
      if (!node || String(node.tagName || "").toUpperCase() === "BODY") break;
    }
    return "";
  }
  function isDisabledControl(el) {
    if (!el) return false;
    try {
      if (el.matches && el.matches(":disabled")) return true;
    } catch (e) {
    }
    if (el.disabled === true) return true;
    var a = el.getAttribute && el.getAttribute("disabled");
    if (a != null && a !== "false") return true;
    return !!(el.getAttribute && el.getAttribute("aria-disabled") === "true");
  }
  function decorateField(field, el, doc) {
    if (field.domIndex == null) field.domIndex = field.index;
    field.disabled = isDisabledControl(el);
    field.heading = el ? nearestHeading(el) : "";
    if ((!field.label || isNumericLabel(field.label)) && el) {
      var nearby = nearbyText(el);
      if (nearby && !isNumericLabel(nearby)) field.label = nearby;
    }
    if (el) field.label = pickCloserLabel(el, field.label);
    if (!field.placeholder && el) {
      field.placeholder = String(el.placeholder || attrOf(el, "placeholder") || "");
    }
    var locators = buildLocators(el, doc, field.label, field.selector);
    field.locators = locators;
    field.lastLocator = locators.length ? locators[0].type : null;
    field.canonicalKey = guessCanonicalKey(field.label, field.name, field.id, field.type, field.options, field.placeholder);
    field.humanGate = detectHumanGate(el, field.label, field.type);
    field.rules = readRules(el, field.label, field.type);
    var transliterate = isTransliterateField(field.canonicalKey, field.label);
    field.transliterate = transliterate;
    var hasReadonly = !!(el && (el.readOnly === true || el.getAttribute && el.getAttribute("readonly") != null));
    var hasDisabled = !!(el && (el.disabled === true || el.getAttribute && el.getAttribute("disabled") != null && el.getAttribute("disabled") !== "false"));
    var readOnly = hasReadonly || hasDisabled;
    if (field.type === "search") {
      field.fillMode = "skip";
    } else if (field.type === "password" || /^\W*(confirm\s+|re-?\s*enter\s+|retype\s+|new\s+)?password\b|पासवर्ड/i.test(String(field.label || ""))) {
      field.fillMode = "skip";
    } else if (field.humanGate === "captcha" || field.humanGate === "otp" || field.humanGate === "upload" || field.humanGate === "submit" || field.humanGate === "agree") {
      field.fillMode = "skip";
    } else if (transliterate) {
      field.fillMode = "auto";
    } else if (readOnly && looksLikeDateField(field)) {
      field.fillMode = "fill";
      field.readOnly = true;
    } else if (readOnly || AGREEMENT_RE.test(String(field.label || "")) && (field.type === "textarea" || field.type === "text")) {
      field.fillMode = "skip";
      field.readOnly = readOnly;
    } else {
      field.fillMode = "fill";
    }
    field.dependsOn = null;
    field.showWhen = localBodyShowWhen(field.label);
    if (PER_APP_KEYS.indexOf(field.canonicalKey) >= 0) field.relationHint = "per_application";
    field.needsReview = !field.canonicalKey && !field.humanGate && field.type !== "search" && field.fillMode !== "auto" || PER_APP_KEYS.indexOf(field.canonicalKey) >= 0;
    if (field.canonicalKey === "residence_type" && Array.isArray(field.options)) {
      var hit = field.options.find(function(o) {
        var t = typeof o === "string" ? o : o && (o.text || o.labelEn || o.labelHi) || "";
        return /स्थायी|permanent/i.test(String(t));
      });
      if (hit) field.constantValue = typeof hit === "string" ? hit : hit.text || hit.labelEn || hit.labelHi;
    }
    return field;
  }
  var ADDRESS_CASCADE = ["country", "state", "district", "sub_division", "block", "taluka", "tehsil", "mandal", "city", "village", "police_station", "panchayat"];
  var OFFICE_CASCADE = ["state", "district", "block", "circle"];
  function isDropdownType(f) {
    return !!f && (f.type === "dropdown" || f.type === "select" || f.type === "mat-select" || f.type === "ng-dropdown");
  }
  function pickCascadeParent(seen, keys) {
    for (var i = 0; i < keys.length; i++) {
      var p = seen[keys[i]];
      if (isDropdownType(p)) return p;
    }
    return null;
  }
  function linkDependsOn(formFields) {
    var seenAddr = {};
    var seenOff = {};
    for (var i = 0; i < formFields.length; i++) {
      var f = formFields[i];
      var key = f.canonicalKey;
      var isDrop = isDropdownType(f);
      if (f.section === "office") {
        if (key && OFFICE_CASCADE.indexOf(key) >= 0 && isDrop) seenOff[key] = f;
      } else if (key && ADDRESS_CASCADE.indexOf(key) >= 0 && isDrop) {
        seenAddr[key] = f;
      }
      if (!isDrop) continue;
      var addrIdx = f.section === "office" ? -1 : ADDRESS_CASCADE.indexOf(key);
      var offIdx = f.section === "office" ? OFFICE_CASCADE.indexOf(key) : -1;
      var cascadeChild = addrIdx > 0 || offIdx > 0;
      var emptyOpts = f.optionsDynamic || f.options === "dynamic" || !f.options || Array.isArray(f.options) && f.options.length === 0;
      if (!cascadeChild && !emptyOpts) continue;
      f.optionsDynamic = true;
      if (!f.options || Array.isArray(f.options) && f.options.length === 0) f.options = [];
      var parent = null;
      if (key === "panchayat") {
        parent = pickCascadeParent(seenAddr, ["block", "sub_division", "district"]);
      } else if (key === "police_station") {
        parent = pickCascadeParent(seenAddr, ["district", "block", "sub_division"]);
      } else {
        var chain = f.section === "office" ? OFFICE_CASCADE : ADDRESS_CASCADE;
        var seen = f.section === "office" ? seenOff : seenAddr;
        var idx = key ? chain.indexOf(key) : -1;
        if (idx > 0) {
          var prev = [];
          for (var p = idx - 1; p >= 0; p--) prev.push(chain[p]);
          parent = pickCascadeParent(seen, prev);
        }
      }
      if (parent) {
        f.dependsOn = catalogKeyOf(parent) || parent.canonicalKey || parent.selector || parent.id || null;
        f.rules = Object.assign({}, f.rules || {}, { waitForOptions: true });
      }
    }
  }
  function findDomDependsOn(f, formFields) {
    var el = f && f._el;
    if (!el) return null;
    var raw = attrOf(el, "data-parent") || attrOf(el, "data-depends") || attrOf(el, "data-depends-on") || attrOf(el, "data-cascade-parent");
    if (raw) {
      for (var i = 0; i < formFields.length; i++) {
        var p = formFields[i];
        if (p === f || !isDropdownType(p)) continue;
        if (p.id === raw || p.name === raw || p.selector === raw || p.canonicalKey === raw || p.catalogKey === raw) return p;
      }
    }
    var myId = el.id ? String(el.id) : "";
    var myName = el.name ? String(el.name) : "";
    for (var j = 0; j < formFields.length; j++) {
      var parent = formFields[j];
      if (parent === f || !parent._el || !isDropdownType(parent)) continue;
      var oc = [
        attrOf(parent._el, "onchange"),
        attrOf(parent._el, "ng-change"),
        attrOf(parent._el, "data-target")
      ].join(" ");
      if (myId && oc.indexOf(myId) >= 0) return parent;
      if (myName && oc.indexOf(myName) >= 0) return parent;
    }
    return null;
  }
  function markAjaxDropdowns(formFields) {
    if (!formFields || !formFields.length) return formFields;
    for (var i = 0; i < formFields.length; i++) {
      var f = formFields[i];
      if (!isDropdownType(f)) continue;
      var ajax = !!(f.optionsDynamic || f.type === "ng-dropdown" || f.type === "mat-select" || looksAjaxSelect(f._el));
      var domParent = findDomDependsOn(f, formFields);
      if (domParent) {
        ajax = true;
        if (!f.dependsOn) {
          f.dependsOn = catalogKeyOf(domParent) || domParent.canonicalKey || domParent.selector || domParent.id || null;
          f.rules = Object.assign({}, f.rules || {}, { waitForOptions: true });
        }
      }
      if (ajax) {
        f.optionsDynamic = true;
        if (!f.options || Array.isArray(f.options) && f.options.length === 0) f.options = [];
      }
    }
    return formFields;
  }
  function resolveRadioGroupLabel(el, isGoodLabel) {
    var OPTION_ONLY = /^(yes|no|y|n|true|false|on|off)$/i;
    function usable(raw) {
      var t = String(raw || "").replace(/\s+/g, " ").trim();
      if (!t || t.length > 80) return "";
      if (OPTION_ONLY.test(t)) return "";
      if (!isGoodLabel(t)) return "";
      return t;
    }
    const fieldset = el.closest && el.closest("fieldset");
    const legend = fieldset && fieldset.querySelector("legend");
    var tLeg = usable(legend && legend.textContent);
    if (tLeg && !/country of nationality|^nationality$|^country$/i.test(tLeg)) return tLeg;
    const container = el.closest && el.closest('.form-group,.form-field,[class*="form-row"],tr,div');
    if (container) {
      const lbl = container.querySelector("label,.label,.field-label,td:first-child");
      var tCont = usable(lbl && !(lbl.querySelector && lbl.querySelector("input")) && lbl.textContent);
      if (tCont) return tCont;
    }
    var node = el;
    for (var hop = 0; hop < 4 && node; hop++) {
      var prev = node.previousElementSibling;
      while (prev) {
        if (!(prev.querySelector && prev.querySelector("input,select,textarea"))) {
          var tPrev = usable(prev.textContent);
          if (tPrev) return tPrev;
        }
        prev = prev.previousElementSibling;
      }
      node = node.parentElement;
    }
    if (el && el.name && /changed/i.test(String(el.name))) return "Changed Name";
    return "";
  }
  function resolveCheckboxGroupLabel(el, isGoodLabel) {
    const container = el.closest('.form-group,.form-field,[class*="form-row"],tr,div,fieldset');
    if (container) {
      const legend = container.querySelector("legend");
      const lbl = legend || container.querySelector("label:not(:has(input)),.label,.field-label");
      if (lbl && isGoodLabel(lbl.textContent.trim())) return lbl.textContent.trim();
    }
    return "";
  }
  function scan(doc, helpers) {
    var isInSkipContext = helpers.isInSkipContext;
    var getLabel = helpers.getLabel;
    var isGoodLabel = helpers.isGoodLabel;
    function blocked(el) {
      if (isInSkipContext(el) && !isPageSearch(el)) return true;
      var tag = String(el.tagName || "").toLowerCase();
      var kind = String(el.type || "").toLowerCase();
      var rawLabel = (getLabel(el) || nearbyText(el) || el.id || "").trim();
      var present = typeof helpers.isVisuallyPresent !== "function" || helpers.isVisuallyPresent(el);
      if (isSystemNoise(rawLabel) && !present) return true;
      if (kind === "file" && isNumericLabel(rawLabel) && !present) return true;
      if (!present) {
        if (tag === "select" && !isSystemNoise(rawLabel)) return false;
        if (kind === "file" && /photo|photograph|पासपोर्ट/i.test(rawLabel)) return false;
        if (localBodyShowWhen(rawLabel)) return false;
        if (kind === "checkbox" || kind === "radio") {
          var lab = null;
          if (el.id && el.ownerDocument && el.ownerDocument.querySelector) {
            lab = el.ownerDocument.querySelector('label[for="' + el.id + '"]');
          }
          if (!lab && el.closest) lab = el.closest("label");
          if (lab && helpers.isVisuallyPresent(lab)) return false;
        }
        return true;
      }
      return false;
    }
    var formFields = [];
    var labelList = [];
    var radioGroups = {};
    var checkboxGroups = {};
    var idx = 0;
    var inputs = doc.querySelectorAll(INPUT_SELECTOR);
    inputs.forEach(function(el) {
      var t = el.type;
      var maskedId = t === "password" && isMaskedIdBox(el, getLabel(el));
      if (t === "hidden" || t === "button" || t === "password" && !maskedId || t === "image" || t === "reset") return;
      if (blocked(el)) return;
      if (isContentEditable(el)) {
        if (el.parentElement && isContentEditable(el.parentElement)) return;
        var ceLabel = getLabel(el);
        if (!ceLabel && helpers.humanizeAttr) ceLabel = helpers.humanizeAttr(el.id || el.className || "") || "";
        if (!ceLabel) ceLabel = el.id ? String(el.id) : "Editor";
        var ceSelector = makeSelector(el, doc);
        if (!ceSelector && el.id) ceSelector = el.id.match(/^\d/) ? '[id="' + el.id + '"]' : "#" + el.id;
        if (!ceSelector) ceSelector = '[contenteditable="true"]';
        formFields.push(decorateField({
          selector: ceSelector,
          id: el.id || "",
          name: el.name || "",
          value: String(el.innerText || el.textContent || "").replace(/\s+/g, " ").trim().slice(0, 200),
          placeholder: "",
          label: ceLabel,
          type: "contenteditable",
          index: idx,
          options: null,
          _el: el
        }, el, doc));
        idx++;
        return;
      }
      var meta = ((el.id || "") + " " + (el.name || "") + " " + (el.className || "")).toLowerCase();
      var pageSearch = isPageSearch(el);
      if (SKIP_META_HARD_RE.test(meta)) return;
      if (isCarouselChrome(el, getLabel(el) || attrOf(el, "aria-label") || "")) return;
      if (SKIP_META_SOFT_RE.test(meta) && !pageSearch && !HUMAN_GATE_RE.test(meta) && !isJourneyMeta(meta, getLabel(el) || el.placeholder || "")) return;
      if (t === "radio" && el.closest && el.closest("mat-radio-button")) return;
      if (t === "checkbox" && el.closest && el.closest("mat-checkbox")) return;
      if (isMaterializeSelectBox(el)) return;
      if (t === "radio" && el.name) {
        if (!radioGroups[el.name]) {
          radioGroups[el.name] = {
            options: [],
            selectors: [],
            details: [],
            groupLabel: resolveRadioGroupLabel(el, isGoodLabel),
            index: idx,
            firstEl: el
          };
        }
        var radioLbl = getLabel(el) || el.value || "";
        var radioSplit = splitHiEn(radioLbl);
        radioGroups[el.name].options.push(radioLbl);
        radioGroups[el.name].details.push({
          value: el.value != null ? String(el.value) : radioLbl,
          labelHi: radioSplit.labelHi,
          labelEn: radioSplit.labelEn,
          text: radioLbl
        });
        radioGroups[el.name].selectors.push(makeRadioSelector(el));
        idx++;
        return;
      }
      if (t === "checkbox") {
        var lbl = getLabel(el) || el.value || "";
        var agreeBlob = [lbl, el.id, el.name].filter(Boolean).join(" ");
        if (AGREEMENT_RE.test(agreeBlob)) {
          var sel = makeSelector(el, doc) || (el.name ? '[name="' + el.name + '"]' : null) || "form-field-" + idx;
          formFields.push(decorateField({
            selector: sel,
            id: el.id,
            name: el.name || "",
            value: el.value,
            placeholder: "",
            label: lbl,
            type: "checkbox-agreement",
            index: idx,
            options: null,
            _el: el
          }, el, doc));
          idx++;
          return;
        }
        if (el.name) {
          if (!checkboxGroups[el.name]) {
            checkboxGroups[el.name] = {
              options: [],
              selectors: [],
              groupLabel: resolveCheckboxGroupLabel(el, isGoodLabel),
              index: idx,
              firstEl: el
            };
          }
          checkboxGroups[el.name].options.push(lbl);
          checkboxGroups[el.name].selectors.push(makeRadioSelector(el));
          idx++;
          return;
        }
      }
      var label = getLabel(el);
      if (!label || isNumericLabel(label)) {
        var nearby = nearbyText(el);
        if (nearby) label = nearby;
      }
      label = pickCloserLabel(el, label);
      if (!label && helpers.humanizeAttr) {
        label = helpers.humanizeAttr(el.name || el.id || "") || "";
      } else if (!label && typeof window !== "undefined" && window.ccDomUtils && window.ccDomUtils.humanizeAttr) {
        label = window.ccDomUtils.humanizeAttr(el.name || el.id || "") || "";
      }
      if (isSystemNoise(label) && typeof helpers.isVisuallyPresent === "function" && !helpers.isVisuallyPresent(el)) return;
      if (el.type === "file" && isNumericLabel(label) && typeof helpers.isVisuallyPresent === "function" && !helpers.isVisuallyPresent(el)) return;
      var selector = makeSelector(el, doc);
      if (!selector && pageSearch) selector = uniqueSearchSelector(el, doc);
      if (!selector && pageSearch) return;
      if (!selector && t === "range") selector = uniqueRangeSelector(el, doc);
      if (!selector) selector = "form-field-" + idx;
      if (el.tagName === "SELECT") {
        var collected = collectSelectOptions(el);
        if (label) labelList.push(label.toLowerCase().replace(/[^a-z0-9]/g, "").slice(0, 15));
        formFields.push(decorateField({
          selector,
          id: el.id,
          name: el.name,
          value: el.value,
          placeholder: el.placeholder || "",
          label,
          type: "dropdown",
          index: idx,
          options: collected.dynamic ? [] : collected.labels,
          optionDetails: collected.details,
          optionsDynamic: collected.dynamic,
          _el: el
        }, el, doc));
        idx++;
        return;
      }
      if (t === "submit") {
        formFields.push(decorateField({
          selector,
          id: el.id,
          name: el.name,
          value: el.value || "",
          placeholder: "",
          label: label || el.value || "Submit",
          type: "submit",
          index: idx,
          options: null,
          _el: el
        }, el, doc));
        idx++;
        return;
      }
      var vueSelect = !pageSearch && el.closest ? el.closest(".v-select, .v-autocomplete, .v-combobox") : null;
      if (vueSelect) {
        var vueId = vueSelect.id || attrOf(vueSelect, "data-cc-id");
        if (!vueId) {
          vueId = "vuetify-select-" + idx;
          if (vueSelect.setAttribute) vueSelect.setAttribute("data-cc-id", vueId);
        }
        var vueSelector = vueSelect.id ? String(vueSelect.id).match(/^\d/) ? '[id="' + vueSelect.id + '"]' : "#" + vueSelect.id : '[data-cc-id="' + vueId + '"]';
        var vueLabel = getLabel(vueSelect) || label || nearbyText(vueSelect) || "";
        if (!isGoodLabel(vueLabel)) vueLabel = label || "Select";
        if (vueLabel) labelList.push(vueLabel.toLowerCase().replace(/[^a-z0-9]/g, "").slice(0, 15));
        formFields.push(decorateField({
          selector: vueSelector,
          id: vueId,
          name: el.name || "",
          value: el.value || "",
          placeholder: el.placeholder || "",
          label: vueLabel,
          type: "ng-dropdown",
          index: idx,
          options: [],
          optionsDynamic: true,
          _el: vueSelect
        }, vueSelect, doc));
        idx++;
        return;
      }
      var type = pageSearch ? "search" : t === "range" ? "slider" : maskedId ? "text" : el.type || "text";
      if (label) labelList.push(label.toLowerCase().replace(/[^a-z0-9]/g, "").slice(0, 15));
      formFields.push(decorateField({
        selector,
        id: el.id,
        name: el.name,
        value: maskedId ? "" : el.value,
        placeholder: el.placeholder || "",
        label,
        type,
        index: idx,
        options: null,
        _el: el,
        masked: maskedId || void 0
      }, el, doc));
      idx++;
    });
    for (var rname in radioGroups) {
      var rg = radioGroups[rname];
      var groupLabel = rg.groupLabel || "";
      if (!groupLabel || /^(yes|no)(\s*\/\s*(yes|no))?$/i.test(groupLabel.trim())) {
        var fromName = rname.replace(/[_-]+/g, " ").replace(/([a-z])([A-Z])/g, "$1 $2").trim();
        if (fromName && !/^(yes|no)$/i.test(fromName)) groupLabel = fromName.replace(/\b\w/g, function(m) {
          return String(m).toUpperCase();
        });
        else groupLabel = groupLabel || rg.options.join(" / ");
      }
      if (!groupLabel) groupLabel = rg.options.join(" / ");
      if (groupLabel) labelList.push(groupLabel.toLowerCase().replace(/[^a-z0-9]/g, "").slice(0, 15));
      formFields.push(decorateField({
        selector: '[name="' + rname + '"]',
        id: "",
        name: rname,
        value: "",
        placeholder: "",
        label: groupLabel,
        type: "radio-group",
        index: rg.index,
        options: rg.options,
        optionDetails: rg.details,
        optionSelectors: rg.selectors,
        _el: rg.firstEl
      }, rg.firstEl, doc));
    }
    for (var cname in checkboxGroups) {
      var cg = checkboxGroups[cname];
      var cgLabel = cg.groupLabel || cg.options.join(" / ");
      if (cgLabel) labelList.push(cgLabel.toLowerCase().replace(/[^a-z0-9]/g, "").slice(0, 15));
      formFields.push(decorateField({
        selector: '[name="' + cname + '"]',
        id: "",
        name: cname,
        value: "",
        placeholder: "",
        label: cgLabel,
        type: "checkbox-group",
        index: cg.index,
        options: cg.options,
        optionSelectors: cg.selectors,
        _el: cg.firstEl
      }, cg.firstEl, doc));
    }
    assignSections(formFields);
    linkDependsOn(formFields);
    markAjaxDropdowns(formFields);
    formFields = formFields.filter(function(f) {
      var el = f._el;
      var present = !el || typeof helpers.isVisuallyPresent !== "function" || helpers.isVisuallyPresent(el);
      if (!present) f.hidden = true;
      if (f.showWhen && f.hidden) f.fillMode = f.fillMode || "fill";
      if (f.hidden && !f.showWhen && !f.optionsDynamic && f.fillMode !== "auto") f.fillMode = "skip";
      if (isSystemNoise(f.label) && f.hidden) return false;
      if (f.type === "file" && isNumericLabel(f.label) && (f.hidden || !present)) return false;
      return true;
    });
    return { formFields, labelList };
  }
  root2.CcScanStandardFields = {
    scan,
    linkDependsOn,
    markAjaxDropdowns,
    decorateField,
    guessCanonicalKey,
    nearestHeading
  };
})(typeof globalThis !== "undefined" ? globalThis : this);
if (typeof module !== "undefined") module.exports = root.CcScanStandardFields;

/* ==== scan-mat-widgets.ts ==== */
(function(root2) {
  "use strict";
  function makeSelector(el, fallbackId) {
    if (el.id) return el.id.match(/^\d/) ? '[id="' + el.id + '"]' : "#" + el.id;
    return '[data-cc-id="' + fallbackId + '"]';
  }
  function isAlreadyCaptured(el, existingFields) {
    var sel = el.id ? el.id.match(/^\d/) ? '[id="' + el.id + '"]' : "#" + el.id : el.name ? '[name="' + el.name + '"]' : null;
    if (!sel) return false;
    return existingFields.some(function(f) {
      return f.selector === sel;
    });
  }
  function scan(doc, existingFields, helpers, startIdx) {
    var isInSkipContext = helpers.isInSkipContext;
    function blocked(el) {
      if (isInSkipContext(el)) return true;
      if (typeof helpers.isVisuallyPresent === "function" && !helpers.isVisuallyPresent(el)) return true;
      return false;
    }
    var getLabel = helpers.getLabel;
    var isGoodLabel = helpers.isGoodLabel;
    var idx = typeof startIdx === "number" ? startIdx : 1e4;
    var formFields = [];
    var labelList = [];
    function matFieldLabel(el) {
      var label = getLabel(el) || el.getAttribute("aria-label") || "";
      if (isGoodLabel(label)) return label.trim();
      var field = el.closest && el.closest("mat-form-field, mat-radio-group");
      if (field) {
        var ml = field.querySelector("mat-label, .mat-mdc-floating-label, .mat-form-field-label, label, legend");
        if (ml) {
          var t = (ml.textContent || "").replace(/\s+/g, " ").trim();
          if (isGoodLabel(t)) return t;
        }
        var al = field.getAttribute("aria-label");
        if (al && isGoodLabel(al)) return al.trim();
      }
      var fcn = el.getAttribute("formcontrolname") || "";
      if (helpers.humanizeAttr) {
        var h = helpers.humanizeAttr(fcn || el.name || el.id || "");
        if (isGoodLabel(h)) return h;
      } else if (typeof window !== "undefined" && window.ccDomUtils && window.ccDomUtils.humanizeAttr) {
        var h2 = window.ccDomUtils.humanizeAttr(fcn || el.name || el.id || "");
        if (isGoodLabel(h2)) return h2;
      }
      return "";
    }
    doc.querySelectorAll("mat-select,mat-form-field select").forEach(function(el) {
      if (blocked(el)) return;
      if (el.tagName === "SELECT" && isAlreadyCaptured(el, existingFields)) return;
      var label = matFieldLabel(el);
      if (!isGoodLabel(label)) return;
      var id = el.id || "mat-select-" + idx;
      if (!el.id) el.setAttribute("data-cc-id", id);
      var type = el.tagName === "SELECT" ? "select" : "mat-select";
      labelList.push(label.toLowerCase().replace(/[^a-z0-9]/g, "").slice(0, 15));
      formFields.push({
        selector: makeSelector(el, id),
        id,
        name: el.getAttribute("formcontrolname") || el.name || "",
        value: "",
        placeholder: "",
        label,
        type,
        index: idx++,
        _el: el,
        options: [],
        optionsDynamic: true
      });
    });
    doc.querySelectorAll("mat-checkbox").forEach(function(el) {
      if (blocked(el)) return;
      var label = matFieldLabel(el) || el.textContent.trim().slice(0, 40);
      if (!isGoodLabel(label)) return;
      var id = el.id || "mat-cb-" + idx;
      if (!el.id) el.setAttribute("data-cc-id", id);
      formFields.push({
        selector: makeSelector(el, id),
        id,
        name: "",
        value: "",
        placeholder: "",
        label,
        type: "mat-checkbox",
        index: idx++,
        _el: el
      });
    });
    doc.querySelectorAll("mat-radio-button").forEach(function(el) {
      if (blocked(el)) return;
      var optionText = el.textContent.trim().slice(0, 40);
      if (!isGoodLabel(optionText)) return;
      var group = el.closest("mat-radio-group");
      var name = el.getAttribute("name") || group && group.getAttribute("formcontrolname") || "";
      var groupLabel = "";
      if (group) {
        groupLabel = matFieldLabel(group) || group.getAttribute("aria-label") || "";
        if (!isGoodLabel(groupLabel)) {
          var node = group.parentElement;
          var hops = 0;
          while (node && hops < 4 && !isGoodLabel(groupLabel)) {
            var cand = node.querySelector(":scope > label, :scope > mat-label, :scope > legend, :scope > .label, :scope > .field-label");
            if (cand) {
              var ct = (cand.textContent || "").replace(/\s+/g, " ").trim();
              if (isGoodLabel(ct) && ct.toLowerCase() !== optionText.toLowerCase()) groupLabel = ct;
            }
            node = node.parentElement;
            hops++;
          }
        }
      }
      var label = isGoodLabel(groupLabel) ? groupLabel : optionText;
      var id = el.id || "mat-rb-" + idx;
      if (!el.id) el.setAttribute("data-cc-id", id);
      formFields.push({
        selector: makeSelector(el, id),
        id,
        name,
        value: optionText,
        placeholder: "",
        label,
        type: "mat-radio",
        index: idx++,
        _el: el,
        optionLabel: optionText
      });
    });
    return { formFields, labelList };
  }
  root2.CcScanMatWidgets = { scan };
})(typeof globalThis !== "undefined" ? globalThis : this);
if (typeof module !== "undefined") module.exports = root.CcScanMatWidgets;

/* ==== scan-ng-dropdowns.ts ==== */
(function(root2) {
  "use strict";
  var NG_TRIGGER_SEL = ".value-area, .select-type, .ng-value-container, .ng-select-container, .v-field__input, .v-select__selection, .v-field, .ui-selectmenu-button";
  var NG_CONTAINER_SEL = 'ng-select, ng-dropdown, .ng-select, .ng-dropdown, .v-select, .v-autocomplete, .v-combobox, .ui-selectmenu-button, [class*="custom-dropdown"], [class*="select-control"], [class*="-container"][class*="css-"]';
  function isAlreadyCaptured(el, existingFields, allowCapturedDescendant) {
    return existingFields.some(function(f) {
      try {
        if (f._el === el) return true;
        if (el.matches && el.matches(f.selector)) return true;
        if (el.closest && el.closest(f.selector)) return true;
        if (allowCapturedDescendant !== false && el.querySelector && el.querySelector(f.selector)) return true;
        return false;
      } catch (e) {
        return false;
      }
    });
  }
  function resolveLabel(el, getLabel) {
    var label = (getLabel(el) || el.getAttribute("aria-label") || "").trim();
    if (!label) {
      var childLabel = el.querySelector && el.querySelector(':scope > .label, :scope > label, :scope > .field-label, :scope > [class*="label"]');
      if (childLabel) label = childLabel.textContent.trim();
    }
    if (!label) {
      var all = el.querySelectorAll && el.querySelectorAll('.label, .field-label, [class*="label"]');
      if (all) {
        var dl = Array.from(all).find(function(n) {
          return !(n.closest && n.closest(".value-area, .options-list, .ng-dropdown-panel, .dropdown-options, .v-overlay__content, .ui-selectmenu-menu"));
        });
        if (dl) label = dl.textContent.trim();
      }
    }
    return (label || "").replace(/\s+/g, " ").trim();
  }
  function scan(doc, existingFields, helpers, startIdx) {
    var isInSkipContext = helpers.isInSkipContext;
    function blocked(el) {
      if (isInSkipContext(el)) return true;
      if (typeof helpers.isVisuallyPresent === "function" && !helpers.isVisuallyPresent(el)) return true;
      return false;
    }
    var getLabel = helpers.getLabel;
    var isGoodLabel = helpers.isGoodLabel;
    var idx = typeof startIdx === "number" ? startIdx : 1e4;
    var formFields = [];
    var labelList = [];
    var JOURNEY_RE = /\b(from|to|source|destination|origin|depart|arriv|journey|travel|station|boarding|city|date)\b/i;
    doc.querySelectorAll('[role="combobox"],[role="listbox"]').forEach(function(el) {
      if (el.tagName === "INPUT" || el.tagName === "SELECT" || blocked(el)) return;
      var s2 = el.closest && el.closest(".select2-container");
      var s2Select = s2 && s2.previousElementSibling;
      if (s2Select && String(s2Select.tagName || "").toUpperCase() === "SELECT") return;
      if (isAlreadyCaptured(el, existingFields.concat(formFields))) return;
      var meta = ((el.id || "") + " " + (el.className || "")).toLowerCase();
      var label = getLabel(el) || el.getAttribute("aria-label") || "";
      if (/search|query|filter/i.test(meta) && !JOURNEY_RE.test(meta + " " + label)) return;
      if (!isGoodLabel(label) && !JOURNEY_RE.test(meta + " " + label)) return;
      if (!isGoodLabel(label) && JOURNEY_RE.test(meta)) label = label || meta.replace(/[_-]+/g, " ").trim().slice(0, 40);
      if (!isGoodLabel(label)) return;
      var tagLower = String(el.tagName || "").toLowerCase();
      var isNg = tagLower === "ng-select" || el.classList && (el.classList.contains("ng-select") || el.classList.contains("ng-dropdown"));
      var isVue = !!(el.closest && el.closest(".v-select, .v-autocomplete, .v-combobox")) || /v-select|v-autocomplete|v-combobox/.test(meta);
      var isJqueryUi = !!(el.closest && el.closest(".ui-selectmenu-button, .ui-selectmenu-menu")) || /ui-selectmenu/.test(meta);
      var type = isNg || isVue || isJqueryUi ? "ng-dropdown" : "mat-select";
      var id = el.id || (isVue ? "vuetify-combobox-" : isJqueryUi ? "jqueryui-selectmenu-" : "combobox-") + idx;
      if (!el.id) el.setAttribute("data-cc-id", id);
      labelList.push(label.toLowerCase().replace(/[^a-z0-9]/g, "").slice(0, 15));
      formFields.push({
        selector: el.id ? el.id.match(/^\d/) ? '[id="' + el.id + '"]' : "#" + el.id : '[data-cc-id="' + id + '"]',
        id,
        name: el.getAttribute("formcontrolname") || el.getAttribute("name") || "",
        value: "",
        placeholder: "",
        label,
        type,
        index: idx++,
        _el: el,
        options: [],
        optionsDynamic: true
      });
    });
    var candidates = /* @__PURE__ */ new Set();
    doc.querySelectorAll(NG_CONTAINER_SEL).forEach(function(el) {
      candidates.add(el);
    });
    doc.querySelectorAll(NG_TRIGGER_SEL).forEach(function(trigger) {
      var container = trigger.closest && trigger.closest('mat-form-field, .form-field, .form-group, [class*="dropdown"], [class*="select"]');
      if (!container) container = trigger.parentElement;
      if (container && container !== doc.body) candidates.add(container);
    });
    candidates.forEach(function(el) {
      if (blocked(el)) return;
      var isVuetify = !!(el.matches && el.matches(".v-select, .v-autocomplete, .v-combobox"));
      if (isAlreadyCaptured(el, existingFields.concat(formFields), isVuetify ? false : true)) return;
      var label = resolveLabel(el, getLabel);
      if (!isGoodLabel(label)) return;
      var ddId = "ng-dd-" + idx;
      el.setAttribute("data-cc-id", ddId);
      labelList.push(label.toLowerCase().replace(/[^a-z0-9]/g, "").slice(0, 15));
      formFields.push({
        selector: '[data-cc-id="' + ddId + '"]',
        id: ddId,
        name: el.getAttribute("formcontrolname") || el.getAttribute("name") || "",
        value: "",
        placeholder: "",
        label,
        type: "ng-dropdown",
        index: idx++,
        _el: el,
        options: [],
        optionsDynamic: true
      });
    });
    return { formFields, labelList };
  }
  root2.CcScanNgDropdowns = { scan };
})(typeof globalThis !== "undefined" ? globalThis : this);
if (typeof module !== "undefined") module.exports = root.CcScanNgDropdowns;

/* ==== scan-custom-choice.ts ==== */
(function(root) {
  "use strict";
  var QUERY = [
    '[role="checkbox"]',
    '[role="radio"]',
    ".rct-checkbox",
    ".rct-title",
    "label.custom-control-label",
    "label.form-check-label"
  ].join(",");
  function already(el, existing) {
    if (!el || !existing) return false;
    for (var i = 0; i < existing.length; i++) {
      var f = existing[i];
      if (f && f._el === el) return true;
      try {
        if (f && f.selector && el.matches && el.matches(f.selector)) return true;
      } catch (e) {
      }
    }
    return false;
  }
  function selectorFor(el, idx, doc) {
    if (el.id && /^[A-Za-z][\w:-]*$/.test(el.id)) {
      var byId = "#" + el.id;
      if (doc.querySelectorAll && doc.querySelectorAll(byId).length === 1) return byId;
    }
    var htmlFor = el.getAttribute && el.getAttribute("for");
    if (htmlFor) return 'label[for="' + htmlFor + '"]';
    var cls = String(el.className || "").trim().split(/\s+/).filter(function(c) {
      return c && /^[A-Za-z][\w-]*$/.test(c);
    });
    if (cls.length && el.tagName) {
      var sel = String(el.tagName).toLowerCase() + "." + cls[0];
      if (doc.querySelectorAll && doc.querySelectorAll(sel).length === 1) return sel;
    }
    return "cc-choice-" + idx;
  }
  function kindOf(el) {
    var role = el.getAttribute && el.getAttribute("role");
    if (role === "radio") return "radio";
    if (role === "checkbox") return "checkbox";
    var cls = String(el.className || "");
    if (/custom-control-label/.test(cls)) {
      var box = el.parentElement && el.parentElement.querySelector && el.parentElement.querySelector("input");
      var t = box && String(box.type || "").toLowerCase();
      if (t === "radio") return "radio";
      return "checkbox";
    }
    if (/rct-checkbox|rct-title/.test(cls) || el.getAttribute && el.getAttribute("for")) return "checkbox";
    return "checkbox";
  }
  function scan(doc, existingFields, helpers, startIdx) {
    var isInSkipContext = helpers.isInSkipContext;
    var getLabel = helpers.getLabel;
    var idx = typeof startIdx === "number" ? startIdx : 2e4;
    var formFields = [];
    var labelList = [];
    var seen = {};
    if (!doc || typeof doc.querySelectorAll !== "function") return { formFields, labelList };
    var nodes = doc.querySelectorAll(QUERY);
    for (var i = 0; i < nodes.length; i++) {
      var el = nodes[i];
      if (isInSkipContext && isInSkipContext(el)) continue;
      if (typeof helpers.isVisuallyPresent === "function" && !helpers.isVisuallyPresent(el)) continue;
      var host = el;
      if (el.classList && el.classList.contains("rct-checkbox") && el.closest) {
        host = el.closest("label") || el;
      }
      if (el.classList && el.classList.contains("rct-title") && el.closest) {
        host = el.closest("label") || el;
      }
      if (already(host, existingFields) || already(host, formFields)) continue;
      var label = "";
      if (host.classList && host.classList.contains("rct-title")) label = String(host.textContent || "").replace(/\s+/g, " ").trim();
      else if (el.classList && el.classList.contains("rct-title")) label = String(el.textContent || "").replace(/\s+/g, " ").trim();
      else label = getLabel && getLabel(host) || host.getAttribute && host.getAttribute("aria-label") || String(host.textContent || "").replace(/\s+/g, " ").trim();
      label = String(label || "").replace(/\s+/g, " ").trim().slice(0, 80);
      if (!label || label.length < 2) continue;
      var key = label.toLowerCase();
      if (seen[key]) continue;
      seen[key] = true;
      var type = kindOf(host);
      var selector = selectorFor(host, idx, doc);
      if (label) labelList.push(key.replace(/[^a-z0-9]/g, "").slice(0, 15));
      formFields.push({
        selector,
        id: host.id || "",
        name: host.getAttribute && host.getAttribute("for") || "",
        value: "",
        placeholder: "",
        label,
        type,
        index: idx,
        options: null,
        _el: host
      });
      idx += 1;
    }
    return { formFields, labelList };
  }
  root.CcScanCustomChoice = { scan };
})(typeof globalThis !== "undefined" ? globalThis : this);
if (typeof module !== "undefined") module.exports = (typeof globalThis !== "undefined" ? globalThis : this).CcScanCustomChoice;

/* ==== sort-fields-visual.ts ==== */
(function(root2) {
  "use strict";
  var ROW_BAND = 8;
  function visualPos(field) {
    if (field && field.hidden) {
      return { row: 1e9, left: 1e9 };
    }
    var el = field && field._el;
    if (!el || typeof el.getBoundingClientRect !== "function") {
      return { row: 1e9, left: 1e9 };
    }
    var r = el.getBoundingClientRect();
    var top = r.top + (typeof window !== "undefined" && window.pageYOffset || 0);
    var left = r.left + (typeof window !== "undefined" && window.pageXOffset || 0);
    if (!(r.width > 0) || !(r.height > 0)) {
      return { row: 1e9, left: 1e9 };
    }
    return { row: Math.round(top / ROW_BAND), left: Math.round(left) };
  }
  function sort(formFields) {
    formFields.forEach(function(f) {
      f._pos = visualPos(f);
    });
    formFields.sort(function(a, b) {
      return a._pos.row - b._pos.row || a._pos.left - b._pos.left;
    });
    formFields.forEach(function(f, i) {
      f.index = i;
      delete f._pos;
    });
    return formFields;
  }
  root2.CcSortFieldsVisual = { sort, ROW_BAND };
})(typeof globalThis !== "undefined" ? globalThis : this);
if (typeof module !== "undefined") module.exports = root.CcSortFieldsVisual;

/* ==== fingerprint-form.ts ==== */
(function(root2) {
  "use strict";
  function djb2(str) {
    var hash = 0;
    for (var i = 0; i < str.length; i++) {
      hash = (hash << 5) - hash + str.charCodeAt(i);
      hash |= 0;
    }
    return Math.abs(hash).toString(36);
  }
  function fingerprint(formFields, labelList, opts) {
    opts = opts || {};
    var hostname = opts.hostname || "";
    var title = opts.title || "";
    var ccModels = opts.ccModels || null;
    var labelSig = labelList.slice().sort().slice(0, 10).join("|");
    var formKey = djb2(hostname + "::" + title + "::" + labelSig);
    var semanticLabels = formFields.map(function(f) {
      return (f.label || "").toLowerCase().replace(/[^a-z\s]/g, "").trim();
    }).filter(function(l) {
      return l.length > 2;
    }).sort().slice(0, 15);
    var semRaw = hostname + "|" + semanticLabels.join("|");
    var semanticFormKey = "s_" + djb2(semRaw);
    var idSig = formFields.map(function(f) {
      return String(f.id || f.name || "").trim();
    }).filter(Boolean).sort().join(",");
    var structuralFingerprint = djb2((opts.serviceId || "") + "|" + idSig);
    var pageModel = null;
    if (ccModels && typeof ccModels.createPageModel === "function") {
      pageModel = ccModels.createPageModel(
        { formFields, formKey, semanticFormKey },
        { url: opts.url || "", hostname, title }
      );
    }
    formFields.forEach(function(f) {
      delete f._el;
    });
    return {
      formKey,
      semanticFormKey,
      pageModel,
      structuralFingerprint
    };
  }
  root2.CcFingerprintForm = { fingerprint, _djb2: djb2 };
})(typeof globalThis !== "undefined" ? globalThis : this);
if (typeof module !== "undefined") module.exports = root.CcFingerprintForm;

/* ==== correction-observer.ts ==== */
(function(root2) {
  "use strict";
  var SKIP_LABELS_RE = /captcha|otp|token|verification|code|password|confirm|repeat|retype/i;
  var SKIP_TYPES = ["select", "checkbox", "radio", "hidden", "submit", "button"];
  var SEMANTIC_ALIASES = {
    "full name": "name",
    "candidate name": "name",
    "applicant name": "name",
    "date of birth": "dob",
    "fathers name": "father_name",
    "mothers name": "mother_name",
    "aadhaar no": "aadhaar_number",
    "mobile no": "mobile",
    "email id": "email",
    "pin code": "pincode",
    "permanent address": "address"
  };
  function resolveEl(selector, doc) {
    if (selector.startsWith("form-field-")) {
      var i = parseInt(selector.split("-")[2]);
      var all = doc.querySelectorAll("input,select,textarea");
      return all[i] || null;
    }
    return doc.querySelector(selector);
  }
  function makeSelectorFromEl(el) {
    if (el.id) return el.id.match(/^\d/) ? '[id="' + el.id + '"]' : "#" + el.id;
    return '[name="' + el.name + '"]';
  }
  function getLabelForEl(el, doc) {
    if (el.id) {
      var l = doc.querySelector('label[for="' + el.id + '"]');
      if (l) return l.textContent.trim();
    }
    var td = el.closest && el.closest("td");
    if (td && td.previousElementSibling) return td.previousElementSibling.textContent.trim();
    return el.placeholder || "";
  }
  function isValidValue(semanticKey, val) {
    if (semanticKey === "dob") return /^\d{2}\/\d{2}\/\d{4}$/.test(val);
    if (semanticKey === "pincode") return /^\d{6}$/.test(val);
    if (semanticKey === "mobile") return /^\d{10}$/.test(val);
    if (semanticKey === "aadhaar_number") return /^\d{12}$/.test(val);
    if (["name", "father_name", "mother_name"].includes(semanticKey)) return /^[a-zA-Z\s.]{2,60}$/.test(val);
    return val.length >= 2 && val.length <= 200;
  }
  function inject(mapping, filledBySource, profile, backendUrl, formKey, doc) {
    doc = doc || (typeof document !== "undefined" ? document : null);
    if (!doc) return;
    var corrections = [];
    var enrichments = [];
    for (var selector in mapping) {
      try {
        var entry = mapping[selector];
        var originalValue = entry.value;
        var info = filledBySource[selector];
        if (!info) continue;
        var el = resolveEl(selector, doc);
        if (!el) continue;
        (function(el2, originalValue2, info2) {
          el2.addEventListener("change", function() {
            var newVal = el2.value;
            if (newVal === originalValue2) return;
            var correctedKey = null;
            for (var k in profile) {
              if (profile[k] === newVal) {
                correctedKey = k;
                break;
              }
            }
            if (!correctedKey) {
              if (typeof console !== "undefined") console.debug("[CC] correction: no profileKey for value", newVal);
              return;
            }
            var already = corrections.some(function(c) {
              return c.semanticKey === info2.semanticKey && c.newKey === correctedKey;
            });
            if (already) return;
            corrections.push({ semanticKey: info2.semanticKey, oldKey: info2.profileKey, newKey: correctedKey });
            try {
              sessionStorage.setItem("_cc_corrections", JSON.stringify(corrections));
            } catch (e) {
            }
            if (!backendUrl || !formKey) return;
            clearTimeout(el2._ccTimer);
            el2._ccTimer = setTimeout(function() {
              var pending = [];
              try {
                pending = JSON.parse(sessionStorage.getItem("_cc_corrections") || "[]");
              } catch (e) {
              }
              var updates = {};
              pending.forEach(function(c) {
                if (c.newKey) updates[c.semanticKey] = { profileKey: c.newKey, delta: { fills: 0, corrections: 1 } };
              });
              if (!Object.keys(updates).length) return;
              fetch(backendUrl + "/mappings/" + formKey, {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({ updates, formKey })
              }).then(function() {
                try {
                  sessionStorage.removeItem("_cc_corrections");
                } catch (e) {
                }
              }).catch(function(e) {
                if (typeof console !== "undefined") console.warn("[CC] correction save failed", e);
              });
            }, 1500);
          });
        })(el, originalValue, info);
      } catch (e) {
      }
    }
    doc.querySelectorAll("input,textarea").forEach(function(el2) {
      if (SKIP_TYPES.indexOf(el2.type) !== -1) return;
      var sel = makeSelectorFromEl(el2);
      if (mapping[sel]) return;
      var label = getLabelForEl(el2, doc);
      if (!label || SKIP_LABELS_RE.test(label)) return;
      var normalized = label.toLowerCase().replace(/[^a-z0-9\s]/g, "").replace(/\s+/g, " ").trim();
      var semanticKey = SEMANTIC_ALIASES[normalized] || normalized;
      el2.addEventListener("blur", function() {
        var val = el2.value.trim();
        if (!val || val.length < 2) return;
        if (!isValidValue(semanticKey, val)) return;
        if (profile[semanticKey]) return;
        enrichments.push({ semanticKey, value: val, label });
        try {
          sessionStorage.setItem("_cc_enrichments", JSON.stringify(enrichments));
        } catch (e) {
        }
      });
    });
  }
  root2.CcCorrectionObserver = {
    inject,
    _isValidValue: isValidValue,
    _SEMANTIC_ALIASES: SEMANTIC_ALIASES
  };
})(typeof globalThis !== "undefined" ? globalThis : this);
if (typeof module !== "undefined") module.exports = root.CcCorrectionObserver;

/* ==== extract-form-fields.ts ==== */
function extractFormFieldsWithFingerprint() {
  var _a;
  var _fc = globalThis.CcFormContext || {};
  var _ssf = globalThis.CcScanStandardFields || {};
  var _smw = globalThis.CcScanMatWidgets || {};
  var _sng = globalThis.CcScanNgDropdowns || {};
  var _scw = globalThis.CcScanCustomChoice || {};
  var _sfv = globalThis.CcSortFieldsVisual || {};
  var _fp = globalThis.CcFingerprintForm || {};
  var ccDomUtils = window.ccDomUtils || {};
  var doc = document;
  var helpers = {
    isInSkipContext: function(el) {
      return _fc.isInSkipContext ? _fc.isInSkipContext(el) : !!(el.closest && el.closest('nav,header,footer,[role="navigation"],[role="banner"]'));
    },
    humanizeAttr: function(raw) {
      return ccDomUtils.humanizeAttr ? ccDomUtils.humanizeAttr(raw) : "";
    },
    getLabel: function(el) {
      if (ccDomUtils.getLabel) return ccDomUtils.getLabel(el) || "";
      var ph = (el.placeholder || "").trim();
      if (ph) return ph;
      if (ccDomUtils.humanizeAttr) {
        return ccDomUtils.humanizeAttr(el.name || el.id || el.getAttribute && el.getAttribute("formcontrolname") || "") || "";
      }
      return "";
    },
    isGoodLabel: function(s) {
      return _fc.isGoodLabel ? _fc.isGoodLabel(s, ccDomUtils) : !!(s && s.trim().length >= 2 && /[a-zA-Z0-9]/.test(s));
    },
    isVisuallyPresent: function(el) {
      if (!_fc.isVisuallyPresent) return true;
      var view = el && el.ownerDocument && el.ownerDocument.defaultView || void 0;
      return _fc.isVisuallyPresent(el, view);
    }
  };
  var docs = _fc.sameOriginDocs ? _fc.sameOriginDocs(doc) : [doc];
  if (_fc.hasFormContext && !_fc.hasFormContext(doc, ccDomUtils)) {
    return { formFields: [], formKey: "" };
  }
  var formFields = [];
  var labelList = [];
  for (var d = 0; d < docs.length; d++) {
    var one = docs[d];
    if (_ssf.scan) {
      var std = _ssf.scan(one, helpers);
      formFields = formFields.concat(std.formFields);
      labelList = labelList.concat(std.labelList);
    }
    if (_smw.scan) {
      var mat = _smw.scan(one, formFields, helpers, 1e4 + formFields.length);
      formFields = formFields.concat(mat.formFields);
      labelList = labelList.concat(mat.labelList);
    }
    if (_sng.scan) {
      var ng = _sng.scan(one, formFields, helpers, 1e4 + formFields.length);
      formFields = formFields.concat(ng.formFields);
      labelList = labelList.concat(ng.labelList);
    }
    if (_scw.scan) {
      var custom = _scw.scan(one, formFields, helpers, 2e4 + formFields.length);
      formFields = formFields.concat(custom.formFields);
      labelList = labelList.concat(custom.labelList);
    }
  }
  if (_ssf.decorateField) {
    formFields.forEach(function(f) {
      if (!f || f.locators || !f._el) return;
      var owner = f._el.ownerDocument || (typeof document !== "undefined" ? document : null);
      _ssf.decorateField(f, f._el, owner);
    });
  }
  if (_ssf.linkDependsOn) _ssf.linkDependsOn(formFields);
  if (_ssf.markAjaxDropdowns) _ssf.markAjaxDropdowns(formFields);
  if (_sfv.sort) _sfv.sort(formFields);
  var snapshotId = "snap." + Date.now().toString(36);
  formFields.forEach(function(f, i) {
    f.visible = true;
    f.visualLabel = f.label || "";
    f.fieldId = snapshotId + "." + i;
    f.snapshotId = snapshotId;
  });
  var hostname = location.hostname;
  var title = (((_a = document.querySelector("h1,h2,legend,.form-title,.page-title")) == null ? void 0 : _a.textContent) || document.title || "").trim().slice(0, 50);
  var serviceId = "";
  try {
    var params = new URL(location.href).searchParams;
    serviceId = params.get("serviceId") || params.get("serviceid") || params.get("service_id") || "";
  } catch (e) {
  }
  if (!serviceId) {
    var sidEl = document.querySelector('input[name="serviceId"],input[id="serviceId"],input[name="serviceid"]');
    if (sidEl && sidEl.value) serviceId = String(sidEl.value);
  }
  var result = { formKey: "", semanticFormKey: "", pageModel: null, structuralFingerprint: "" };
  if (_fp.fingerprint) {
    result = _fp.fingerprint(formFields, labelList, {
      hostname,
      title,
      url: location.href,
      serviceId,
      ccModels: typeof window !== "undefined" && window.ccModels || null
    });
  }
  return {
    formFields,
    formKey: result.formKey,
    semanticFormKey: result.semanticFormKey,
    pageModel: result.pageModel,
    snapshotId,
    meta: {
      title,
      hostname,
      url: location.href,
      serviceId: serviceId || "",
      structuralFingerprint: result.structuralFingerprint || ""
    }
  };
}
function injectCorrectionObserver(mapping, filledBySource, profile, backendUrl, formKey) {
  var _co = globalThis.CcCorrectionObserver || {};
  if (_co.inject) {
    _co.inject(mapping, filledBySource, profile, backendUrl, formKey, document);
  }
}
