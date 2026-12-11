// ── shared/dom-utils.ts ────────────────────────────────────────────────────
// Single source of truth for DOM utility functions used across the extension.
// Exposes: window.ccDomUtils = { getLabel, isVisible, isGoodLabel, humanizeAttr }
// ────────────────────────────────────────────────────────────────────────────

;(function () {
  'use strict';

  /**
   * Check if an element is visible in the viewport.
   * Combines all checks from across the codebase:
   * - getBoundingClientRect dimensions
   * - getComputedStyle display/visibility/opacity
   * - offsetParent (detects display:none ancestors)
   */
  function isVisible(el: any) {
    if (!el) return false;
    // offsetParent is null for hidden elements (display:none, or <html>/<body>)
    // but also for position:fixed — so we can't rely on it alone
    var rect = el.getBoundingClientRect();
    if (rect.width === 0 && rect.height === 0) return false;
    var style = getComputedStyle(el);
    if (style.display === 'none') return false;
    if (style.visibility === 'hidden') return false;
    if (parseFloat(style.opacity) === 0) return false;
    return true;
  }

  /**
   * Determine if a label text is "good" (meaningful, not just whitespace or generic).
   */
  function isGoodLabel(text: any) {
    if (!text) return false;
    var t = text.replace(/[*:\s]/g, '');
    if (t.length < 2) return false;
    // Reject obvious placeholder-only text (when option text gets captured as label)
    var lower = text.toLowerCase().trim();
    if (/^(please\s+select|select(\s+(an?|one))?|--\s*select|choose|select\.{2,}|enter|type|input|field)$/i.test(lower)) return false;
    if (/^[\d\s\-_.*/]+$/.test(text)) return false;
    // Reject if mostly years/numbers separated by whitespace (option list of years got captured)
    var nonDigits = text.replace(/[\d\s\n\r,]/g, '').trim();
    if (text.length > 30 && nonDigits.length < text.length * 0.3) return false;
    // Reject if too long (>250 chars likely a paragraph or option list dump)
    if (text.length > 250) return false;
    // Reject if has too many newlines (option list captured)
    if ((text.match(/\n/g) || []).length > 3) return false;
    return true;
  }

  function cleanLabelText(text: any) {
    return String(text || '')
      .replace(/\u00a0/g, ' ')
      .replace(/\s+/g, ' ')
      .replace(/[*：:]+$/g, '')
      .trim();
  }

  /**
   * Turn technical name/id attributes into a readable label.
   * Examples: fatherName → Father Name, father_name → Father Name, txtDOB → DOB
   * Returns '' for opaque framework ids (mat-input-3, uuids, etc.).
   */
  function humanizeAttr(raw: any) {
    if (!raw || typeof raw !== 'string') return '';
    var s = raw.trim();
    if (!s) return '';
    // Reject opaque framework / generated ids early
    if (/^(mat-|cdk-|ng-|mdc-|react-|ember\d|form-field-|ctl\d)/i.test(s)) return '';
    if (/^[0-9a-f]{8,}(-[0-9a-f]{4,})+$/i.test(s)) return ''; // uuid-ish
    if (/^(id|input|select|field|ctrl|control)\d+$/i.test(s)) return '';
    // Strip common control prefixes used on Indian gov portals
    s = s.replace(/^(txt|ddl|cmb|cbo|chk|opt|btn|fld|inp|lbl|hdn|uc|UserControl_?)/i, '');
    if (!s || s.length < 2 || s.length > 60) return '';
    // snake / kebab / camel → words
    s = s
      .replace(/[_\-.]+/g, ' ')
      .replace(/([a-z\d])([A-Z])/g, '$1 $2')
      .replace(/([A-Z]+)([A-Z][a-z])/g, '$1 $2')
      .replace(/\s+/g, ' ')
      .trim();
    if (!/[a-zA-Z]{2,}/.test(s)) return '';
    // Avoid returning pure technical remnants
    if (/^(name|value|type|class|style)$/i.test(s)) return '';
    return s.replace(/\b([a-z])/g, function (m) { return m.toUpperCase(); });
  }

  var SECTION_HEADING_RE = /country of nationality|^nationality$|^country$/i;

  function widgetHintBlob(el: any) {
    if (!el) return '';
    return [
      el.placeholder,
      el.id,
      el.name,
      el.getAttribute && el.getAttribute('placeholder'),
      el.getAttribute && el.getAttribute('aria-label'),
      el.getAttribute && el.getAttribute('name'),
    ].filter(Boolean).join(' ');
  }

  function legendMismatchesWidget(el: any, legend: any) {
    if (!SECTION_HEADING_RE.test(String(legend || ''))) return false;
    var hint = widgetHintBlob(el);
    return /date|birth|dob|dd\s*[\/\-.]\s*mm|father|pita|mother|mata|email|mobile|phone|fullname|full.?name/i.test(hint);
  }

  function preferWidgetLabel(el: any, current: any) {
    var cur = cleanLabelText(current);
    if (!el) return cur;
    var hint = widgetHintBlob(el);
    var ph = cleanLabelText(el.placeholder || (el.getAttribute && el.getAttribute('placeholder')) || '');
    var blob = hint + ' ' + ph + ' ' + cur;
    var heading = !cur || SECTION_HEADING_RE.test(cur);
    var weakHumanized = /^date birth$/i.test(cur);
    if (/date|birth|dob|dd\s*[\/\-.]\s*mm/i.test(blob)) {
      if (!heading && !weakHumanized && /date of birth|birth date|\bdob\b/i.test(cur)) return cur;
      if (/re[\s_-]*type|confirm|verify|^datebirth$/i.test(blob) || /^dateBirth$/i.test(String(el.id || ''))) {
        return 'Re-type Date Of Birth';
      }
      if (heading || weakHumanized) return 'Date Of Birth';
    }
    if (heading && /father|pita/i.test(hint + ' ' + ph)) {
      if (/re[\s_-]*type|confirm|verify/i.test(hint + ' ' + ph)) return "Re-type Father's Name";
      return "Father's Name";
    }
    if (heading && /mother|mata/i.test(hint + ' ' + ph)) {
      if (/re[\s_-]*type|confirm|verify/i.test(hint + ' ' + ph)) return "Re-type Mother's Name";
      return "Mother's Name";
    }
    return cur;
  }

  function textFromLabelEl(lbl: any) {
    if (!lbl) return '';
    // Prefer clone-without-controls so checkbox/radio wrapper labels work
    try {
      if (lbl.querySelector && lbl.querySelector('input,select,textarea,button')) {
        var clone = lbl.cloneNode(true);
        clone.querySelectorAll('input,select,textarea,button').forEach(function (e: any) { e.remove(); });
        return cleanLabelText(clone.textContent);
      }
    } catch (e) {}
    return cleanLabelText(lbl.textContent);
  }

  var CONTROL_SEL_LBL = 'input:not([type="hidden"]),select,textarea';

  function countControls(node: any) {
    try { return node.querySelectorAll(CONTROL_SEL_LBL).length; } catch (e) { return 0; }
  }

  // The last label-like element before el inside container, when no other control sits between
  // them and it is not explicitly for another control. null when there is none.
  function closestLabelBefore(container: any, el: any, labelSel: any) {
    if (!container || !el || typeof el.compareDocumentPosition !== 'function') return null;
    var labels: any[] = [];
    var controls: any[] = [];
    try {
      labels = Array.prototype.slice.call(container.querySelectorAll(labelSel));
      controls = Array.prototype.slice.call(container.querySelectorAll(CONTROL_SEL_LBL));
    } catch (e) { return null; }
    var best: any = null;
    for (var i = 0; i < labels.length; i++) {
      var l = labels[i];
      if (l === el || (l.contains && l.contains(el))) continue;
      if (!(l.compareDocumentPosition(el) & 4)) continue; // el must follow the label
      var forId = l.getAttribute && l.getAttribute('for');
      if (forId && forId !== el.id) continue;
      if (l.querySelector && l.querySelector(CONTROL_SEL_LBL)) continue;
      best = l;
    }
    if (!best) return null;
    for (var j = 0; j < controls.length; j++) {
      var c = controls[j];
      if (c === el) continue;
      // another control after the label and before el: the label is that control's
      if ((best.compareDocumentPosition(c) & 4) && (c.compareDocumentPosition(el) & 4)) return null;
    }
    return best;
  }

  /**
   * Resolve the human-readable label for a form element.
   *
   * Priority:
   *   1. <label for="id">
   *   2. aria-label / aria-labelledby (supports multi-id)
   *   3. Wrapping <label>
   *   4. Fieldset <legend>
   *   5. Preceding <th>/<td> in a table row
   *   6. Container label (.form-group, mat-form-field, etc.)
   *   7. Parent hierarchy label (up to 5 hops)
   *   8. Preceding sibling element
   *   9. data-* / title attributes
   *  10. Placeholder
   *  11. Humanized name / id (last resort — never leave blank when possible)
   */
  function getLabel(el: any) {
    if (!el) return '';

    // 1. Explicit <label for="id">
    if (el.id) {
      try {
        var lbl = document.querySelector('label[for="' + CSS.escape(el.id) + '"]');
        var t1 = textFromLabelEl(lbl);
        if (isGoodLabel(t1)) return t1;
      } catch (e) {}
    }

    // 2. aria-label / aria-labelledby (space-separated id list supported)
    var ariaLabel = el.getAttribute('aria-label');
    if (ariaLabel && isGoodLabel(cleanLabelText(ariaLabel))) return cleanLabelText(ariaLabel);
    var labelledBy = el.getAttribute('aria-labelledby');
    if (labelledBy) {
      var parts = String(labelledBy).trim().split(/\s+/).filter(Boolean);
      var joined = parts.map(function (id: any) {
        var lEl = document.getElementById(id);
        return lEl ? cleanLabelText(lEl.textContent) : '';
      }).filter(Boolean).join(' ');
      if (isGoodLabel(joined)) return joined;
    }

    // 3. Wrapping <label>
    var wrappingLabel = el.closest && el.closest('label');
    if (wrappingLabel) {
      var tWrap = textFromLabelEl(wrappingLabel);
      if (isGoodLabel(tWrap)) return tWrap;
    }

    // 4. Fieldset legend (applies to inputs inside fieldsets, not only radios).
    // Skip section headings that do not describe this widget (RRB Country Of Nationality).
    var fieldset = el.closest && el.closest('fieldset');
    if (fieldset) {
      var legend = fieldset.querySelector(':scope > legend, legend');
      var tLeg = cleanLabelText(legend && legend.textContent);
      if (isGoodLabel(tLeg) && tLeg.length < 120 && !legendMismatchesWidget(el, tLeg)) return tLeg;
    }

    // 5. Preceding <th>/<td> in a table row
    var cell = el.closest && el.closest('td,th');
    if (cell) {
      var prevCell = cell.previousElementSibling;
      while (prevCell) {
        if (/^(TD|TH)$/i.test(prevCell.tagName)) {
          var tCell = cleanLabelText(prevCell.textContent);
          if (isGoodLabel(tCell)) return tCell.slice(0, 80);
        }
        prevCell = prevCell.previousElementSibling;
      }
    }

    // 6. Container label (.form-group, mat-form-field, bootstrap, ionic, etc.)
    var container = el.closest && el.closest([
      '.form-group', '.form-field', '.field-wrapper', '.input-group', '.form-floating',
      '.mb-3', '.mb-2', '.row',
      'mat-form-field', 'mat-radio-group',
      '[class*="form-row"]', '[class*="field-row"]', '[class*="FormField"]',
      'ion-item', 'ion-input',
      'dt', 'dd',
    ].join(','));
    if (container) {
      var cLblSel = [
        'label', 'mat-label', '.mat-mdc-floating-label', '.mat-form-field-label',
        '.label', '.field-label', '.control-label', '.form-label',
        'legend', '[class*="label"]',
      ].join(',');
      var cLbl = container.querySelector(cLblSel);
      // A container holding several controls (PAN Protean: one div.row with 16) is not this
      // field's label box: its first label belongs to another control (live test F32). Use the
      // closest label before this control with no other control in between, or fall through.
      if (countControls(container) > 1) cLbl = closestLabelBefore(container, el, cLblSel);
      var tCont = textFromLabelEl(cLbl);
      // Avoid grabbing the whole option list from a label-like class inside dropdowns
      if (isGoodLabel(tCont) && tCont.length < 120 && !legendMismatchesWidget(el, tCont)) return preferWidgetLabel(el, tCont);
    }

    // 7. Parent hierarchy label (up to 5 hops)
    var p = el.parentElement;
    var hop = 0;
    while (p && hop < 5) {
      var pLbl = p.querySelector([
        ':scope > label',
        ':scope > .label',
        ':scope > .field-label',
        ':scope > .control-label',
        ':scope > .form-label',
        ':scope > mat-label',
        ':scope > .mat-mdc-floating-label',
        ':scope > legend',
        ':scope > span.label',
        ':scope > div.label',
      ].join(', '));
      if (pLbl && pLbl !== el) {
        var tHop = textFromLabelEl(pLbl);
        if (isGoodLabel(tHop) && tHop.length < 120 && !legendMismatchesWidget(el, tHop)) return preferWidgetLabel(el, tHop);
      }
      p = p.parentElement;
      hop++;
    }

    // 8. Preceding sibling element
    var prev = el.previousElementSibling;
    if (prev && ['LABEL', 'SPAN', 'DIV', 'P', 'STRONG', 'B', 'LEGEND'].includes(prev.tagName)) {
      var pt = cleanLabelText(prev.textContent);
      if (isGoodLabel(pt) && pt.length < 80 && !legendMismatchesWidget(el, pt) && !(prev.querySelector && prev.querySelector('input,select,textarea'))) {
        return preferWidgetLabel(el, pt);
      }
    }

    // 9. Explicit data / title attributes used by custom widgets
    var dataCandidates = [
      el.getAttribute('data-label'),
      el.getAttribute('data-field-label'),
      el.getAttribute('data-displayname'),
      el.getAttribute('data-display-name'),
      el.getAttribute('data-name'),
      el.getAttribute('title'),
    ];
    for (var di = 0; di < dataCandidates.length; di++) {
      var dt = cleanLabelText(dataCandidates[di]);
      if (isGoodLabel(dt) && dt.length < 80) return dt;
    }

    // 10. Placeholder as soft fallback
    if (el.placeholder && isGoodLabel(el.placeholder) && el.placeholder.length < 60) {
      return preferWidgetLabel(el, cleanLabelText(el.placeholder));
    }

    // 11. Humanize name / id — last resort so sessions never show blank / raw node ids
    var fromName = humanizeAttr(el.getAttribute('name') || el.name || '');
    if (isGoodLabel(fromName)) return preferWidgetLabel(el, fromName);
    var fromId = humanizeAttr(el.id || '');
    if (isGoodLabel(fromId)) return preferWidgetLabel(el, fromId);
    var fromFcn = humanizeAttr(el.getAttribute('formcontrolname') || '');
    if (isGoodLabel(fromFcn)) return preferWidgetLabel(el, fromFcn);

    return preferWidgetLabel(el, '');
  }

  // Expose globally
  window.ccDomUtils = {
    getLabel: getLabel,
    isVisible: isVisible,
    isGoodLabel: isGoodLabel,
    humanizeAttr: humanizeAttr,
  };
})();
