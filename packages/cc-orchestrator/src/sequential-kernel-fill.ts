/**
 * sequential-kernel-fill — Sequential kernel fill path
 *
 * The default (legacy-best) fill path:
 *   1. Inject SEQUENTIAL_KERNEL_SCRIPTS into tab
 *   2. Extract form fields + derive profile
 *   3. Plan via WSS (30s timeout), HTTPS fallback
 *   4. Execute in page: apply WSS mapping + local fuzzyMatch residual
 *   5. Save session via WSS, HTTPS fallback
 *
 * Depends on: CcScriptManifests, CcFlattenProfile
 *
 * Public API (on (globalThis as any).CcSequentialKernelFill):
 *   run(ctx) => Promise<result>
 *
 * ctx: { tabId, profile, backendUrl, accessToken, runtimeVersion, onProgress }
 *
 * See docs/sequential-kernel-fill.md for full documentation.
 */
(function (root: any) {
  'use strict';

  async function run(ctx: any) {
    var tabId          = ctx.tabId;
    var profile        = ctx.profile;
    var backendUrl     = ctx.backendUrl;
    var accessToken    = ctx.accessToken;
    var runtimeVersion = ctx.runtimeVersion;
    var onProgress     = ctx.onProgress;

    var progress = function (t, p) { if (typeof onProgress === 'function') onProgress(t, p); };
    var errors = (typeof globalThis !== 'undefined' && (globalThis as any).CcRuntimeErrors) || null;
    var opMsg = function (code, detail) {
      return errors && errors.operatorMessageFor
        ? errors.operatorMessageFor(code, detail)
        : (detail || code || 'Something went wrong');
    };

    if (!tabId) {
      return { ok: false, filled: 0, failed: 0, skipped: 0, records: [], observationError: null, operatorMessage: opMsg('gateway_error', 'No active tab'), error: 'no_tab' };
    }

    // #466 D5: Fill runs on the server pipeline: the server reads the whole form, the AI plans
    // every box with the full form as context, the server fills and checks each box through this
    // extension, and reports what it filled and what the operator must answer. The older in-page
    // plan below stays as the fallback when the pipeline cannot run (old server, network error,
    // or chrome.storage.local.ccFillEngine === 'legacy').
    // The service worker (MCP `fill`, OTP continuation) keeps the in-page fill: it runs inside a
    // browser task, and the pipeline's own browser tasks would wait behind it.
    var inWorker = typeof ctx.requestFillPlan === 'function' || typeof ctx.postFillSession === 'function';
    if (!ctx.continueFrom && !inWorker && profile && profile.id && backendUrl && accessToken) {
      var engine = 'pipeline';
      try {
        var stored0: any = chrome.storage && chrome.storage.local ? await chrome.storage.local.get(['ccFillEngine']) : {};
        if (stored0 && stored0.ccFillEngine === 'legacy') engine = 'legacy';
      } catch (eEngine) { /* default */ }
      if (engine === 'pipeline') {
        var piped = await runServerPipeline();
        if (piped) return piped;
        progress('Server pipeline unavailable, using the in-page fill...', 22);
      }
    }

    async function saveSession(sessionPayload: any) {
      try {
        if (typeof ctx.postFillSession === 'function') {
          var direct = await ctx.postFillSession(sessionPayload);
          if (direct && direct.type !== 'error') return direct.id || null;
        } else {
          var resp: any = await new Promise(function (resolve: (v?: any) => void) {
            chrome.runtime.sendMessage(Object.assign({ type: 'WSS_FILL_SESSION' }, sessionPayload), function (r) {
              if (chrome.runtime.lastError) resolve({ ok: false });
              else resolve(r || { ok: false });
            });
          });
          if (resp && resp.ok) return resp.id || null;
        }
      } catch (eWss) { /* try HTTPS */ }
      try {
        var sRes0 = await fetch(backendUrl + '/sessions', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + accessToken },
          body: JSON.stringify(sessionPayload),
        });
        if (sRes0.ok) { var b0 = await sRes0.json().catch(function () { return {}; }); return b0.id || null; }
      } catch (eHttps) { /* soft */ }
      return null;
    }

    /** Run the server pipeline; null means "could not run, use the in-page fill". */
    function stillRunning() {
      return {
        ok: false, filled: 0, failed: 0, skipped: 0, records: [], observationError: null,
        operatorMessage: 'The server did not answer in time and may still be filling this page. Wait a moment, check the form, then press Fill again.',
        error: 'pipeline_no_answer', path: 'pipeline', transport: 'pipeline',
      };
    }

    async function runServerPipeline() {
      progress('Reading the whole form and planning every box...', 30);
      // The server drives this tab through the extension's socket: make sure it is up.
      try {
        await new Promise(function (resolve: (v?: any) => void) {
          chrome.runtime.sendMessage({ type: 'ENSURE_WSS' }, function () { resolve(); });
          setTimeout(resolve, 1500);
        });
      } catch (eWss0) { /* the server reports it if the socket is down */ }
      var out: any = null;
      try {
        var pRes = await fetch(String(backendUrl).replace(/\/+$/, '') + '/browser-task/pipeline/run', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + accessToken },
          body: JSON.stringify({ profileId: String(profile.id), tabId: tabId }),
        });
        if (pRes.status === 404 || pRes.status === 500 || pRes.status === 503) return null;
        // 502 / 504: the proxy gave up waiting while the server may still be filling this tab.
        // Starting the in-page fill now would fill the same boxes twice (#466 S39).
        if (pRes.status >= 500) return stillRunning();
        out = await pRes.json().catch(function () { return null; });
      } catch (eNet) {
        // The answer was lost after the request went out: the server run may still be going.
        return stillRunning();
      }
      if (!out || out.ok !== true) {
        // A page with nothing to fill is an answer, not an outage.
        if (out && out.error === 'no_fields') {
          return { ok: false, filled: 0, failed: 0, skipped: 0, records: [], observationError: null, operatorMessage: 'No form boxes found on this page.', error: 'no_fields', path: 'pipeline', transport: 'pipeline' };
        }
        return null;
      }
      var rows = Array.isArray(out.fields) ? out.fields : [];
      var records = rows.map(function (row: any) {
        var asked = row.result === 'asked';
        return {
          selector: row.selector || '',
          label: row.label || '',
          section: row.section || null,
          result: asked ? 'skipped' : (row.result || 'skipped'),
          failReason: asked ? 'needs_operator' : (row.result === 'filled' ? '' : (row.reason || '')),
          reviewReason: row.reason || '',
          needsReview: asked || row.review === true,
          profileKey: row.profileKey || null,
          relation: row.relation || null,
          matchBy: 'pipeline-' + (row.source || 'ai'),
          // Masked by the server ("T***", "XXXXXX0001"); the session store keeps only its shape.
          plannedValue: row.value || '',
        };
      });
      var filledN = Number(out.filled) || 0;
      var failedN = Number(out.failed) || 0;
      var askedN = Number(out.asked) || 0;
      var skippedN = records.filter(function (r: any) { return r.result === 'skipped'; }).length;
      var hostname = '';
      try { hostname = new URL(out.url).hostname; } catch (eUrl) { hostname = ''; }
      var sessionId = await saveSession({
        hostname: hostname, url: out.url || '', semanticFormKey: out.formKey || '', formKey: out.formKey || '',
        runtimeVersion: runtimeVersion || '', totalFilled: filledN, totalFailed: failedN, totalSkipped: skippedN, records: records,
      });
      var questions = Array.isArray(out.questions) ? out.questions : [];
      var ctxStats = out.context || null;
      var msg = 'Filled ' + filledN + (failedN ? ', ' + failedN + ' did not take' : '') + (askedN ? ', ' + askedN + ' need you' : '')
        + (ctxStats ? ' (AI read ' + ctxStats.boxesOnPage + ' boxes)' : '');
      progress('Fill done (server pipeline): ' + filledN + ' filled', 100);
      return {
        ok: failedN === 0,
        filled: filledN,
        failed: failedN,
        skipped: skippedN,
        records: records,
        questions: questions,
        context: ctxStats,
        model: out.model || null,
        observationError: null,
        operatorMessage: msg,
        sessionId: sessionId,
        hostname: hostname,
        waitingHuman: [],
        waitingHumanArmed: false,
        pausedMidFill: false,
        path: 'pipeline',
        transport: 'pipeline',
      };
    }

    var manifests = (root.CcScriptManifests) || {};
    var SCRIPTS = manifests.SEQUENTIAL_KERNEL_SCRIPTS || [];

    var _fp = root.CcFlattenProfile || {};
    var flat = _fp.flattenProfile ? _fp.flattenProfile(profile) : (profile && (profile.data || profile)) || {};
    // Roadmap 2.2: the server decides which stored values are doubtful. Send it only the
    // confidence/needsReview flags of each stored value (confidence null when unknown), never
    // the values. Every stored key is listed so the server knows which aliases have their own value.
    var profileMeta: any = {};
    try {
      var rawData = (profile && (profile.data || profile)) || {};
      for (var mk0 in rawData) {
        var mv = rawData[mk0];
        if (mv == null) continue;
        if (typeof mv !== 'object') {
          if (String(mv).trim() !== '') profileMeta[mk0] = { confidence: null, needsReview: false };
          continue;
        }
        if (!('value' in mv)) continue;
        if (mv.value == null || String(mv.value).trim() === '') continue;
        profileMeta[mk0] = { confidence: typeof mv.confidence === 'number' ? mv.confidence : null, needsReview: mv.needsReview === true };
      }
    } catch (metaErr) { profileMeta = {}; }

    // ── Stage 1: Inject + Extract ──────────────────────────────────────────────
    progress('Loading sequential fill kernel...', 25);
    await chrome.scripting.executeScript({ target: { tabId }, files: SCRIPTS.slice() });

    // Roadmap 2.3: any fill on this tab ends an earlier OTP/CAPTCHA pause, so an old watcher cannot
    // later rewrite what this fill (or the operator) has set. A continuation's state is already gone.
    if (!ctx.continueFrom) {
      try {
        if (chrome.storage && chrome.storage.session) await chrome.storage.session.remove('ccHumanPause:' + tabId);
        await chrome.scripting.executeScript({
          target: { tabId },
          func: function () { var w: any = window; if (w.__ccHumanWatch && typeof w.__ccHumanWatch.stop === 'function') w.__ccHumanWatch.stop(); },
        });
      } catch (disarmErr) { /* page not scriptable: nothing armed there */ }
    }

    progress('Extracting fields...', 35);
    var extractResults = await chrome.scripting.executeScript({
      target: { tabId },
      args: [flat],
      func: function (prof) {
        if (typeof extractFormFieldsWithFingerprint !== 'function') return { ok: false, error: 'extractor_not_loaded' };
        if (typeof ccDeriveProfile === 'function') {
          try { var d = ccDeriveProfile(prof); if (d && typeof d === 'object') Object.assign(prof, d); } catch (e) {}
        }
        var extracted = extractFormFieldsWithFingerprint();
        var formFields = extracted.formFields, formKey = extracted.formKey, semanticFormKey = extracted.semanticFormKey;
        if (!formFields.length) return { ok: false, error: 'no fields detected' };
        var snapshotId = extracted.snapshotId || (formFields[0] && formFields[0].snapshotId) || '';
        var fields = formFields.map(function (f: any) {
          return {
            selector: f.selector, id: f.id || '', name: f.name || '', label: f.label || '',
            visualLabel: f.visualLabel || f.label || '', fieldId: f.fieldId || '',
            snapshotId: f.snapshotId || snapshotId, type: f.type || 'text',
            options: f.options || null, optionSelectors: f.optionSelectors || null, placeholder: f.placeholder || '',
            locators: f.locators || null, lastLocator: f.lastLocator || null,
            index: f.index,
            canonicalKey: f.canonicalKey || null, catalogKey: f.catalogKey || null,
            section: f.section || null, dependsOn: f.dependsOn || null,
            fillMode: f.fillMode || null, humanGate: f.humanGate || null,
            rules: f.rules || null, needsReview: !!f.needsReview,
            optionsDynamic: !!f.optionsDynamic, optionDetails: f.optionDetails || null,
            constantValue: f.constantValue || null,
            transliterate: !!f.transliterate, hidden: !!f.hidden,
            showWhen: f.showWhen || null, relationHint: f.relationHint || null,
            // Page structure (roadmap 2B.1): no values, structure only.
            disabled: !!f.disabled, heading: f.heading || '', domIndex: f.domIndex == null ? null : f.domIndex,
          };
        });
        // Roadmap 2B.1: the page's buttons (Next, Verify, Submit...) with enabled, intent and heading,
        // so the server can plan section by section. Structure only; nothing is pressed here.
        var buttons: any[] = [];
        try {
          var clickApi = (globalThis as any).CcClickControl;
          var listed = clickApi && typeof clickApi.list === 'function' ? clickApi.list(document) : [];
          for (var bi = 0; bi < listed.length && buttons.length < 60; bi++) {
            var bt = listed[bi];
            if (!bt || bt.type !== 'button' || !bt.intent) continue;
            buttons.push({
              selector: bt.selector, label: String(bt.label || '').slice(0, 80), intent: bt.intent,
              enabled: bt.enabled !== false, humanOnly: !!bt.humanOnly, heading: bt.heading || '',
            });
          }
        } catch (btnErr) { buttons = []; }
        return { ok: true, fields: fields, buttons: buttons, profile: prof, formKey: formKey, semanticFormKey: semanticFormKey || formKey, hostname: location.hostname, url: location.href, snapshotId: snapshotId, meta: extracted.meta || null };
      },
    });

    var extracted = extractResults && extractResults[0] && extractResults[0].result;
    if (!extracted || !extracted.ok) {
      return { ok: false, filled: 0, failed: 1, skipped: 0, records: [], observationError: null, operatorMessage: opMsg('gateway_error', (extracted && extracted.error) || 'Extract failed'), error: (extracted && extracted.error) || 'extract_failed' };
    }

    // Roadmap 2.3: a continuation after OTP/CAPTCHA plans only controls that were not on the page
    // before (docs/decisions/fill-human-pause.md). Fields already filled are never written again.
    var continueFrom = ctx.continueFrom && Array.isArray(ctx.continueFrom.seenSelectors) ? ctx.continueFrom : null;
    var priorSeen: any = {};
    var allPageFields = extracted.fields.slice();
    if (continueFrom) {
      for (var ps = 0; ps < continueFrom.seenSelectors.length; ps++) priorSeen[String(continueFrom.seenSelectors[ps])] = true;
      extracted.fields = extracted.fields.filter(function (f: any) { return f && f.selector && !priorSeen[f.selector]; });
      // Only controls that are still empty and editable: the portal (or the operator) may have set
      // the rest after the code, and a continuation never overwrites a value.
      if (extracted.fields.length) {
        try {
          var emptyRes = await chrome.scripting.executeScript({
            target: { tabId },
            args: [extracted.fields.map(function (f: any) { return { selector: f.selector, optionSelectors: f.optionSelectors || null }; })],
            func: function (list: any[]) {
              var resolveEl = function (sel: any) {
                try {
                  var rr = (globalThis as any).CcResolveCcSelector;
                  var el = rr && typeof rr.resolveCcSelector === 'function' ? rr.resolveCcSelector(sel) : null;
                  return el || document.querySelector(sel);
                } catch (e) { return null; }
              };
              var hasValue = function (el: any) {
                if (!el) return false;
                if (el.readOnly || el.disabled) return true;
                var t = String(el.type || '').toLowerCase();
                if (t === 'radio' || t === 'checkbox') return !!el.checked;
                if (el.tagName === 'SELECT') return el.selectedIndex > 0 && String(el.value || '').trim() !== '';
                return String(el.value || '').trim() !== '';
              };
              return list.filter(function (it: any) {
                var els = [resolveEl(it.selector)].concat((it.optionSelectors || []).map(resolveEl));
                return !els.some(hasValue);
              }).map(function (it: any) { return it.selector; });
            },
          });
          var stillEmpty: any = {};
          (((emptyRes && emptyRes[0] && emptyRes[0].result) || []) as any[]).forEach(function (sel: any) { stillEmpty[sel] = true; });
          extracted.fields = extracted.fields.filter(function (f: any) { return stillEmpty[f.selector]; });
        } catch (emptyErr) { extracted.fields = []; }
      }
      if (!extracted.fields.length) {
        return { ok: true, filled: 0, failed: 0, skipped: 0, records: [], observationError: null, operatorMessage: 'Nothing new to fill after the code', path: 'sequential-kernel', transport: 'none', waitingHuman: [], waitingHumanArmed: false };
      }
    }

    function requestWssPlan(fields, snapshotId) {
      var payload = {
        formKey: extracted.semanticFormKey || extracted.formKey,
        semanticFormKey: extracted.semanticFormKey || extracted.formKey,
        hostname: extracted.hostname,
        fields: fields,
        buttons: extracted.buttons || [],
        profile: extracted.profile,
        profileId: (profile && profile.id) || null,
        profileMeta: profileMeta,
        snapshotId: snapshotId || extracted.snapshotId || '',
      };
      // In the service worker a runtime message never reaches its own listeners: plan directly.
      if (typeof ctx.requestFillPlan === 'function') {
        return Promise.resolve(ctx.requestFillPlan(payload)).then(function (resp: any) {
          if (!resp || resp.type === 'error') return { ok: false, error: (resp && (resp.message || resp.code)) || 'wss_plan_failed' };
          return { ok: true, plan: resp };
        }, function (e: any) { return { ok: false, error: (e && e.message) || 'wss_plan_failed' }; });
      }
      return new Promise(function (resolve: (v?: any) => void) {
        var timer = setTimeout(function () { resolve({ ok: false, error: 'wss_plan_timeout' }); }, 30000);
        chrome.runtime.sendMessage(
          Object.assign({ type: 'WSS_FILL_REQUEST' }, payload),
          function (resp) {
            clearTimeout(timer);
            if (chrome.runtime.lastError) resolve({ ok: false, error: chrome.runtime.lastError.message });
            else resolve(resp || { ok: false, error: 'no_response' });
          }
        );
      });
    }

    // ── Stage 2: WSS Plan (HTTPS fallback) ────────────────────────────────────
    progress('Planning over WSS...', 50);
    var transport = 'wss';
    var wssPlan = null;
    try {
      var planResp = await requestWssPlan(extracted.fields, extracted.snapshotId);
      if (planResp && planResp.ok && planResp.plan) {
        wssPlan = planResp.plan; transport = 'wss';
      } else {
        throw new Error((planResp && planResp.error) || 'wss_plan_failed');
      }
    } catch (e) {
      console.warn('[CC] WSS fill plan failed, HTTPS fallback:', e.message);
      transport = 'https-fallback';
      progress('WSS unavailable — HTTPS fallback...', 52);
      try {
        var headers = { Authorization: 'Bearer ' + accessToken };
        var pk = extracted.semanticFormKey || extracted.formKey;
        var saved = {};
        var mr = await fetch(backendUrl + '/mappings/' + encodeURIComponent(pk), { headers: headers });
        if (mr.ok) saved = await mr.json();
        // Only rows a person set are reused; fill-written proposals are not (#466 S7 S8).
        try {
          var trustedOnly = {};
          for (var tk in saved) {
            var tv = saved[tk];
            if (tk.charAt(0) === '_' || (tv && (tv.source === 'manual' || tv.source === 'confirmed'))) trustedOnly[tk] = tv;
          }
          saved = trustedOnly;
        } catch (eTrust) { saved = {}; }
        var adapters = {};
        try {
          var ar = await fetch(backendUrl + '/adapters/' + encodeURIComponent(extracted.hostname), { headers: headers });
          if (ar.ok) adapters = await ar.json();
        } catch (e2) {}
        wssPlan = { mapping: {}, filledBySource: {}, adapters: adapters, savedMappings: saved, transport: 'https-fallback' };
      } catch (e3) {
        return { ok: false, filled: 0, failed: 1, skipped: 0, records: [], observationError: null, operatorMessage: opMsg('gateway_error', 'Plan failed: ' + (e3.message || e.message)), error: 'plan_failed' };
      }
    }

    // Keep WSS hot for fill debug events
    try {
      await new Promise(function (resolve: (v?: any) => void) {
        chrome.runtime.sendMessage({ type: 'ENSURE_WSS' }, function () { resolve(); });
        setTimeout(resolve, 1500);
      });
    } catch (e) {}

    // ── Stage 2a: Materialize taught relations (#302) ─────────────────────────
    // profileKey alone never covers a field. Only a successful relation→value does.
    var relApi = root.CcMappingRelation || {};
    try {
      if (!wssPlan.mapping) wssPlan.mapping = {};
      if (!wssPlan.filledBySource) wssPlan.filledBySource = {};
      if (typeof relApi.materializeSavedRelations === 'function') {
        relApi.materializeSavedRelations(
          extracted.fields,
          extracted.profile,
          wssPlan.savedMappings || {},
          wssPlan.mapping,
          wssPlan.filledBySource,
          'client-saved-relation'
        );
      }
    } catch (relErr) {
      console.warn('[CC] saved-relation materialize skipped:', relErr && relErr.message ? relErr.message : relErr);
    }

    // ── Stage 2b: AI cold-start for NEW forms / websites ───────────────────
    // Known form (exact formKey has taught maps) → maps + fuzzy only, no AI.
    // New website / new formKey → AI for fields not already covered by a taught key.
    // #302 still applies: planned value requires a successful relation, never a raw dump.
    try {
      var planned = wssPlan.mapping || {};
      var covered = {};
      Object.keys(planned).forEach(function (sel: any) { covered[sel] = true; });
      var savedMaps = wssPlan.savedMappings || {};
      var exactTaughtCount = typeof wssPlan.exactTaughtCount === 'number' ? wssPlan.exactTaughtCount : 0;
      var preferMapsOnly = wssPlan.preferMapsOnly === true
        || (wssPlan.mappingSource === 'exact' && exactTaughtCount > 0);
      function labelKeys(label: any) {
        var raw = String(label || '').toLowerCase().trim();
        if (!raw) return [];
        var gsk = raw.replace(/[^a-z0-9\s]/g, '').replace(/\s+/g, ' ').trim();
        var spaced = raw.replace(/[^a-z0-9]/g, ' ').replace(/\s+/g, ' ').trim();
        var out = [];
        if (gsk) out.push(gsk);
        if (spaced && spaced !== gsk) out.push(spaced);
        return out;
      }
      function hasTaughtMapping(f: any) {
        if (f && f.canonicalKey && savedMaps[f.canonicalKey] && savedMaps[f.canonicalKey].profileKey) return true;
        var keys = labelKeys(f && f.label).concat(labelKeys(f && f.name));
        for (var i = 0; i < keys.length; i++) {
          var entry = savedMaps[keys[i]];
          if (entry && entry.profileKey) return true;
        }
        return false;
      }

      // Exact formKey already trained → never call AI. Residuals → fuzzy/skip.
      if (preferMapsOnly) {
        var residual = extracted.fields.filter(function (f: any) { return !covered[f.selector]; }).length;
        console.log('[CC] prefer taught mappings: exact form trained (', exactTaughtCount || 'n', 'keys); skipping AI (', residual, 'residual → fuzzy/skip)');
        progress('Using taught mappings…', 58);
      } else {
      // New website / new form (or only soft label-overlap) → AI for unknowns.
      var aiCandidates = extracted.fields.filter(function (f: any) {
        if (covered[f.selector]) return false;
        if (hasTaughtMapping(f)) return false; // reused taught label still wins
        return true;
      });
      var taughtSkipped = extracted.fields.filter(function (f: any) {
        return !covered[f.selector] && hasTaughtMapping(f);
      }).length;
      if (taughtSkipped > 0) {
        console.log('[CC] prefer taught mappings: skipping AI for', taughtSkipped, 'already-mapped field(s)');
      }
      if (aiCandidates.length > 0 && backendUrl && accessToken) {
        progress('AI mapping ' + aiCandidates.length + ' unknown fields...', 58);
        var aiRes = await fetch(backendUrl + '/semantic-map', {
          method: 'POST',
          headers: {
            'Authorization': 'Bearer ' + accessToken,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({
            fields: aiCandidates,
            hostname: extracted.hostname,
            formKey: extracted.semanticFormKey || extracted.formKey,
            pageContext: {
              page_url: extracted.url || '',
              page_title: '',
              portal_id: extracted.hostname,
              form_key: extracted.semanticFormKey || extracted.formKey,
            },
          }),
        });
        if (aiRes.ok) {
          var aiData = await aiRes.json();
          var aiMaps = (aiData && aiData.mappings) || [];
          var flatProf = extracted.profile || {};
          if (!wssPlan.mapping) wssPlan.mapping = {};
          if (!wssPlan.filledBySource) wssPlan.filledBySource = {};
          var travelRe = /\b(from|to|destination|origin|boarding|departure|arrival|journey|train|flight|airport|pnr|berth|quota|station)\b/i;
          var policeRe = /police[_\s-]?station|\bthana\b/i;
          var identityKeys = {
            dob: 1, date_of_birth: 1, dob__day: 1, dob__month: 1, dob__year: 1,
            name: 1, first_name: 1, last_name: 1, middle_name: 1, full_name: 1,
            father_name: 1, mother_name: 1, aadhaar: 1, aadhaar_number: 1, aadhar: 1,
            pan: 1, pan_number: 1, gender: 1, sex: 1, email: 1, phone: 1, mobile: 1, mobile_number: 1,
          };
          for (var ai = 0; ai < aiMaps.length; ai++) {
            var am = aiMaps[ai];
            if (!am || !am.selector || !am.profile_key) continue;
            if (am.disposition === 'reject') continue;
            if (wssPlan.mapping[am.selector]) continue;
            var fieldMeta = aiCandidates.find(function (f: any) { return f.selector === am.selector; }) || {};
            // #308: never write identity atoms into From/To/station/journey fields.
            var travelBlob = [fieldMeta.label, fieldMeta.name, fieldMeta.id, fieldMeta.placeholder].filter(Boolean).join(' ');
            if (travelRe.test(travelBlob) && !policeRe.test(travelBlob) && identityKeys[String(am.profile_key)]) continue;
            // #302: never raw-dump a compound atom onto a part-looking field.
            // Prefer explicit AI projection keys (dob__day) or induce identity only when safe.
            var aiKey = am.profile_key;
            var aiRelation: any = { kind: 'identity' };
            var pval = null;
            if (aiKey === 'dob__day' || aiKey === 'dob__month' || aiKey === 'dob__year') {
              aiRelation = { kind: 'date_part', part: aiKey.split('__')[1] };
              aiKey = 'dob';
              pval = typeof relApi.applyRelation === 'function'
                ? relApi.applyRelation(aiRelation, flatProf, aiKey, fieldMeta)
                : null;
            } else if (typeof relApi.looksLikePartField === 'function' && typeof relApi.isCompoundAtom === 'function'
              && relApi.looksLikePartField(fieldMeta) && relApi.isCompoundAtom(aiKey)) {
              // Try label-based date_part when AI returned compound dob for a day/month/year widget.
              var lbl = String(fieldMeta.label || '').trim();
              var guessed = null;
              if (/^(dob|date_of_birth)$/i.test(aiKey)) {
                if (/^dd$|^day$/i.test(lbl) || /dob_?day|birth_?day/i.test(lbl)) guessed = { kind: 'date_part', part: 'day' };
                else if (/^mm$|^month$/i.test(lbl) || /dob_?month|birth_?month/i.test(lbl)) guessed = { kind: 'date_part', part: 'month' };
                else if (/^yyyy$|^year$/i.test(lbl) || /dob_?year|birth_?year/i.test(lbl)) guessed = { kind: 'date_part', part: 'year' };
              }
              if (guessed && typeof relApi.applyRelation === 'function') {
                aiRelation = guessed;
                pval = relApi.applyRelation(guessed, flatProf, aiKey === 'date_of_birth' ? 'dob' : aiKey, fieldMeta);
                if (aiKey === 'date_of_birth') aiKey = 'dob';
              } else {
                // Leave for fuzzyMatch / applySplitDob — do not raw-dump
                continue;
              }
            } else {
              pval = flatProf[aiKey];
              if (pval != null && typeof pval === 'object' && 'value' in pval) pval = pval.value;
              if (pval == null || String(pval).trim() === '') continue;
              if (typeof relApi.applyRelation === 'function') {
                var shaped = relApi.applyRelation(aiRelation, flatProf, aiKey, fieldMeta);
                if (shaped == null) continue;
                pval = shaped;
              }
            }
            if (pval == null || String(pval).trim() === '') continue;
            wssPlan.mapping[am.selector] = {
              value: pval,
              type: fieldMeta.type || 'text',
              label: fieldMeta.label || '',
              visualLabel: fieldMeta.visualLabel || fieldMeta.label || '',
              fieldId: fieldMeta.fieldId || '',
              snapshotId: fieldMeta.snapshotId || extracted.snapshotId || '',
              profileKey: aiKey,
              relation: aiRelation,
            };
            wssPlan.filledBySource[am.selector] = {
              label: fieldMeta.label || '',
              visualLabel: fieldMeta.visualLabel || fieldMeta.label || '',
              fieldId: fieldMeta.fieldId || '',
              profileKey: aiKey,
              relation: aiRelation,
              source: 'server-ai',
            };
          }
          console.log('[CC] semantic-map strategy=', aiData.strategy, 'applied=', Object.keys(wssPlan.filledBySource).filter(function (k: any) { return wssPlan.filledBySource[k].source === 'server-ai'; }).length);
        } else {
          console.warn('[CC] semantic-map HTTP', aiRes.status);
        }
      }
      } // end else: cold-start AI only when form has zero taught maps
    } catch (aiErr) {
      console.warn('[CC] semantic-map skipped:', aiErr && aiErr.message ? aiErr.message : aiErr);
    }

    // Runs in the page. replanOnly skips fuzzyMatch so a second pass writes only the new plan.
    async function executeFill(prof, fields, wssMapping, wssFbs, adapters, profileId, fillTransport, replanOnly) {
      if (typeof fillFormFieldsSequential !== 'function') return { ok: false, error: 'sequential_kernel_not_loaded' };
      try { window._ccProfileId = profileId; } catch (e) {}
      var mapping = Object.assign({}, wssMapping || {});
      var fbs = Object.assign({}, wssFbs || {});
      function choiceCovered(f: any) {
        if (mapping[f.selector]) return true;
        if (f.optionSelectors) { for (var i = 0; i < f.optionSelectors.length; i++) { if (mapping[f.optionSelectors[i]]) return true; } }
        return false;
      }
      // #302: taught relations are materialized on the SW before executeScript.
      // Residual unmapped fields fall through to fuzzyMatch / skip — never raw-dump saved keys here.
      function isFullDateish(f: any) {
        if (!f) return false;
        var lab = String(f.label || '').trim();
        var ck = String(f.canonicalKey || '');
        var ph = String(f.placeholder || '');
        var blob = lab + ' ' + ph + ' ' + (f.id || '') + ' ' + (f.name || '');
        if ((ck === 'dob' || ck === 'date_of_birth') && !/^dd$|^day$|^mm$|^month$|^yyyy$|^year$/i.test(lab)) return true;
        if (/\bdd[\s_\-\/.]*mm[\s_\-\/.]*(?:yyyy|yyy)\b/i.test(lab + ' ' + ph)) return true;
        if (/date of birth|\bbirth date\b/i.test(lab) && !/^dd$|^day$/i.test(lab)) return true;
        if (/dateBirth|effectiveDate|jquerryEffectiveDate/i.test(blob)) return true;
        return false;
      }
      // Mirrors the extractor/server rule (live test F22): a box that mentions date of birth but
      // cannot hold one never takes the DOB.
      var notDobBoxK = function (f: any) {
        if (!f) return false;
        var l0 = String(f.label || '');
        var p0 = String(f.placeholder || '');
        var t0 = String(f.type || '').toLowerCase();
        if (/proof|document|certificate|possess/i.test(l0)) return true;
        if (t0 === 'radio-group' || t0 === 'checkbox' || t0 === 'checkbox-group' || t0 === 'checkbox-agreement' || t0 === 'mat-radio') return true;
        return /^\s*mm\s*[\/\-.]\s*yyyy\s*$/i.test(p0) || /^\s*mm\s*[\/\-.]\s*yyyy\s*$/i.test(l0);
      };
      var isDobKey = function (pk: any) {
        pk = String(pk || '').toLowerCase();
        return pk === 'dob' || pk === 'date_of_birth' || pk.indexOf('dob__') === 0;
      };
      if (!replanOnly) {
        for (var si = 0; si < (fields || []).length; si++) {
          var sf = fields[si];
          if (!sf || !sf.selector || !mapping[sf.selector]) continue;
          var sent = mapping[sf.selector];
          var planned = String((sent && sent.value) || '');
          var splitDay = sent && sent.matchBy === 'split-dob' && /^\d{1,2}$/.test(planned);
          if (isFullDateish(sf) && (splitDay || /^\d{1,2}$/.test(planned))) {
            delete mapping[sf.selector];
            delete fbs[sf.selector];
          }
        }
        // Live label wins over a sticky WSS/saved profileKey (BPSC Mobile Number → dob).
        function profileKeyAgrees(f: any, pk: any) {
          pk = String(pk || '').toLowerCase();
          if (!pk || !f) return !pk ? false : true;
          var lab = String(f.label || '').toLowerCase();
          var typ = String(f.type || '').toLowerCase();
          var blob = [f.label, f.id, f.name, f.placeholder, f.type, f.canonicalKey].filter(Boolean).join(' ').toLowerCase();
          if (f.humanGate === 'otp' || f.humanGate === 'captcha') return false;
          if (/otp/i.test(blob) && !/slide[-_]?dot/i.test(blob)) return false;
          if (pk === 'dob' || pk === 'date_of_birth' || pk.indexOf('dob__') === 0) {
            if (notDobBoxK(f)) return false;
            if (/(mobile|phone|sampark)/i.test(lab) && !/otp/i.test(lab)) return false;
            if (typ === 'tel') return false;
            if (/e-?mail/i.test(lab) || /\bgender\b|\bsex\b/i.test(lab)) return false;
          }
          if ((pk === 'mobile' || pk === 'phone' || pk === 'mobile_number') && /otp/i.test(blob) && !/slide[-_]?dot/i.test(blob)) return false;
          return true;
        }
        for (var ci = 0; ci < (fields || []).length; ci++) {
          var cf = fields[ci];
          if (!cf || !cf.selector || !mapping[cf.selector]) continue;
          var cpk = mapping[cf.selector].profileKey || (fbs[cf.selector] && fbs[cf.selector].profileKey);
          if (!profileKeyAgrees(cf, cpk)) {
            delete mapping[cf.selector];
            delete fbs[cf.selector];
          }
        }
      }
      var unmapped = replanOnly ? [] : fields.filter(function (f: any) { return !choiceCovered(f); });
      if (unmapped.length > 0 && typeof fuzzyMatch === 'function') {
        var fz = fuzzyMatch(unmapped, prof);
        var bySelF: any = {};
        for (var ui = 0; ui < unmapped.length; ui++) if (unmapped[ui] && unmapped[ui].selector) bySelF[unmapped[ui].selector] = unmapped[ui];
        for (var sel in (fz || {})) {
          if (mapping[sel]) continue;
          if (fz[sel] && isDobKey(fz[sel].profileKey) && notDobBoxK(bySelF[sel])) continue;
          mapping[sel] = fz[sel];
          fbs[sel] = { label: (fz[sel] && fz[sel].label) || '', source: 'label-primary', profileKey: (fz[sel] && fz[sel].profileKey) || null };
        }
      }
      for (var fi = 0; fi < (fields || []).length; fi++) {
        var bf = fields[fi];
        if (!bf || !bf.selector || !mapping[bf.selector]) continue;
        var bent = mapping[bf.selector];
        if (!bent.visualLabel) bent.visualLabel = bf.visualLabel || bf.label || bent.label || '';
        if (!bent.fieldId) bent.fieldId = bf.fieldId || '';
        if (!bent.snapshotId) bent.snapshotId = bf.snapshotId || '';
        if (fbs[bf.selector]) {
          if (!fbs[bf.selector].visualLabel) fbs[bf.selector].visualLabel = bent.visualLabel;
          if (!fbs[bf.selector].fieldId) fbs[bf.selector].fieldId = bent.fieldId;
        }
      }
      // Two different fields can share a selector (ECI Form 6: two District selects are both
      // #districtCd; the DOB box and a declaration date are both [name="date"]). A disabled or
      // skipped twin must not delete the plan of the fillable one. Code boxes always win: a
      // selector shared with an OTP/CAPTCHA/upload/submit control is never typed into.
      var fillableSel: any = {};
      for (var fi = 0; fi < (fields || []).length; fi++) {
        var ff = fields[fi];
        if (!ff || !ff.selector) continue;
        var fg = ff.humanGate;
        if (ff.fillMode !== 'skip' && fg !== 'captcha' && fg !== 'otp' && fg !== 'upload' && fg !== 'submit') fillableSel[ff.selector] = true;
      }
      for (var di = 0; di < (fields || []).length; di++) {
        var df = fields[di];
        if (!df || !df.selector) continue;
        var gate = df.humanGate;
        var isGate = gate === 'captcha' || gate === 'otp' || gate === 'upload' || gate === 'submit';
        if (isGate || (df.fillMode === 'skip' && !fillableSel[df.selector])) {
          delete mapping[df.selector];
          if (df.optionSelectors) {
            for (var oi = 0; oi < df.optionSelectors.length; oi++) delete mapping[df.optionSelectors[oi]];
          }
        }
      }
      // One number split over several boxes (e-Shram e-KYC: Aadhaar as 4 + 4 + 4, live test F19).
      // When boxes are planned the same digits and their max lengths add up to its length, each
      // box gets its own part in page order. A digit value longer than its box is never written:
      // the setter ignores maxlength, so the box would hold the whole number and look filled.
      var partNorm = function (v: any) { return String(v == null ? '' : v).replace(/[\s-]/g, ''); };
      var partMax = function (f: any) {
        var m = f && f.rules && Number(f.rules.maxLength);
        return isFinite(m) && m > 0 ? m : 0;
      };
      var partText = function (f: any) {
        var t = String((f && f.type) || 'text').toLowerCase();
        return t === 'text' || t === 'tel' || t === 'number' || t === 'password' || t === '';
      };
      var partGroups: any = {};
      for (var pi = 0; pi < (fields || []).length; pi++) {
        var pf = fields[pi];
        if (!pf || !pf.selector || !mapping[pf.selector] || !partText(pf) || !partMax(pf)) continue;
        var pv = partNorm(mapping[pf.selector].value);
        if (!/^\d{4,}$/.test(pv)) continue;
        (partGroups[pv] = partGroups[pv] || []).push(pf);
      }
      for (var pkv in partGroups) {
        var parts = partGroups[pkv];
        if (parts.length < 2) continue;
        var total = 0;
        for (var pj = 0; pj < parts.length; pj++) total += partMax(parts[pj]);
        if (total !== pkv.length) continue;
        parts.sort(function (a: any, b: any) {
          var ai = a.domIndex != null ? a.domIndex : a.index;
          var bi = b.domIndex != null ? b.domIndex : b.index;
          return (ai || 0) - (bi || 0);
        });
        var at = 0;
        for (var pk2 = 0; pk2 < parts.length; pk2++) {
          var len = partMax(parts[pk2]);
          mapping[parts[pk2].selector].value = pkv.slice(at, at + len);
          mapping[parts[pk2].selector].matchBy = 'split-parts';
          at += len;
        }
      }
      var tooLong: any[] = [];
      for (var oi2 = 0; oi2 < (fields || []).length; oi2++) {
        var of2 = fields[oi2];
        if (!of2 || !of2.selector || !mapping[of2.selector] || !partText(of2)) continue;
        var omax = partMax(of2);
        var ov = partNorm(mapping[of2.selector].value);
        if (!omax || !/^\d+$/.test(ov) || ov.length <= omax) continue;
        tooLong.push({ selector: of2.selector, label: of2.label || '', type: of2.type || 'text', profileKey: mapping[of2.selector].profileKey || null, maxLength: omax });
        delete mapping[of2.selector];
        delete fbs[of2.selector];
      }
      // Roadmap 2.3: pause the fill when a new, empty OTP/CAPTCHA box appears mid-fill. Boxes on
      // screen before the fill started (a CAPTCHA at the end of the form) do not pause it.
      try {
        var w0: any = window;
        w0.__ccFillPausedAt = null;
        w0.__ccFillPausedGates = null;
        var pTextBox = function (el: any) {
          if (!el) return false;
          if (el.tagName === 'TEXTAREA') return true;
          if (el.tagName !== 'INPUT') return false;
          var t = String(el.type || 'text').toLowerCase();
          return t === 'text' || t === 'tel' || t === 'number' || t === 'password' || t === 'search';
        };
        var pVisible = function (el: any) {
          if (!el || !el.isConnected || !el.getClientRects().length) return false;
          var cs = getComputedStyle(el);
          return cs.visibility !== 'hidden' && cs.display !== 'none' && !el.disabled;
        };
        var pKey = function (el: any) { return el.id ? '#' + el.id : (el.name ? '@' + el.name : ''); };
        var gateKeys: any = {};
        (fields || []).forEach(function (gf: any) {
          if (!gf || (gf.humanGate !== 'otp' && gf.humanGate !== 'captcha')) return;
          try { var ge = document.querySelector(gf.selector); if (ge) gateKeys[pKey(ge) || gf.selector] = gf.humanGate; } catch (e) { /* bad selector */ }
        });
        var gateKind = function (el: any) {
          var k0 = pKey(el);
          if (k0 && gateKeys[k0]) return gateKeys[k0];
          var lab = '';
          try { lab = el.labels && el.labels[0] ? String(el.labels[0].textContent || '') : ''; } catch (e) { lab = ''; }
          var blob = [el.id, el.name, el.placeholder, el.getAttribute && el.getAttribute('aria-label'), lab].filter(Boolean).join(' ');
          if (/captcha/i.test(blob)) return 'captcha';
          if (/\botp\b|one[\s-]?time/i.test(blob) || /otp/i.test(String(el.id || '') + ' ' + String(el.name || ''))) return 'otp';
          return '';
        };
        var startSeen = new WeakSet();
        var startKeys: any = {};
        Array.prototype.slice.call(document.querySelectorAll('input, textarea')).forEach(function (el: any) {
          if (pVisible(el)) { startSeen.add(el); var sk = pKey(el); if (sk) startKeys[sk] = true; }
        });
        w0.__ccFillPauseCheck = function () {
          var found: any[] = [];
          Array.prototype.slice.call(document.querySelectorAll('input, textarea')).forEach(function (el: any) {
            if (!pTextBox(el) || !pVisible(el) || String(el.value || '').trim()) return;
            var kk = pKey(el);
            if (startSeen.has(el) || (kk && startKeys[kk])) return;
            var g = gateKind(el);
            if (!g) return;
            var sel = el.id ? '#' + CSS.escape(el.id) : (el.name ? el.tagName.toLowerCase() + '[name="' + CSS.escape(el.name) + '"]' : '');
            if (!sel) return;
            var lab2 = '';
            try { lab2 = el.labels && el.labels[0] ? String(el.labels[0].textContent || '').trim() : ''; } catch (e) { lab2 = ''; }
            found.push({ selector: sel, label: (lab2 || el.placeholder || '').slice(0, 80), gate: g });
          });
          if (found.length) w0.__ccFillPausedGates = found.slice(0, 5);
          return found.length > 0;
        };
      } catch (pauseSetupErr) { /* fill runs without a pause check */ }
      var filledCount = await fillFormFieldsSequential(mapping, fbs, adapters || {}, fields);
      var pausedAt = null, pausedGates = null;
      try {
        var w1: any = window;
        pausedAt = w1.__ccFillPausedAt || null;
        pausedGates = w1.__ccFillPausedGates || null;
        w1.__ccFillPauseCheck = null;
      } catch (e) { /* none */ }
      var records = [];
      try { var raw = document.body.getAttribute('data-cc-records'); if (raw) records = JSON.parse(raw); } catch (e) {}
      if (!records.length && Array.isArray(window.__ccFillRecords)) records = window.__ccFillRecords;
      for (var tl = 0; tl < tooLong.length; tl++) {
        records.push({ selector: tooLong[tl].selector, label: tooLong[tl].label, type: tooLong[tl].type, profileKey: tooLong[tl].profileKey, result: 'skipped', failReason: 'too_long', maxLength: tooLong[tl].maxLength, strategy: 'length-guard' });
      }
      var failed  = records.filter(function (rec: any) { return (rec.result === 'failed' || rec.result === 'error') || (rec.failReason && rec.result !== 'skipped' && rec.result !== 'waiting_human' && rec.result !== 'filled'); }).length;
      var skipped = records.filter(function (rec: any) { return rec.result === 'skipped' || rec.result === 'waiting_human'; }).length;
      var filled  = records.filter(function (rec: any) { return rec.result === 'filled'; }).length || filledCount || 0;
      records = records.map(function (rec: any) { return Object.assign({}, rec, { hostname: rec.hostname || location.hostname, plannedValue: rec.plannedValue != null ? rec.plannedValue : rec.value, actualValue: rec.actualValue != null ? rec.actualValue : rec.actual, transport: fillTransport }); });
      return { ok: true, filled: filled, failed: failed, skipped: skipped, fields: Object.keys(mapping).length, records: records, hostname: location.hostname, url: location.href, _mapping: mapping, _fbs: fbs, _fields: fields, paused: !!pausedAt, pausedGates: pausedGates };
    }

    // ── Stage 3: Execute in page ───────────────────────────────────────────────
    progress('Filling form (sequential)...', 70);
    var execResults = await chrome.scripting.executeScript({
      target: { tabId },
      args: [extracted.profile, extracted.fields, wssPlan.mapping || {}, wssPlan.filledBySource || {}, wssPlan.adapters || {}, (profile && profile.id) || null, transport, false],
      func: executeFill,
    });

    var r = (execResults && execResults[0] && execResults[0].result) || { ok: false, error: 'no_result' };
    if (!r.ok) {
      return { ok: false, filled: 0, failed: 1, skipped: 0, records: [], observationError: null, operatorMessage: opMsg('gateway_error', r.error || 'Sequential fill failed'), error: r.error || 'sequential_failed' };
    }

    // fieldId changes every snapshot (snap.<time>.<index>). A control already
    // planned is recognized by its selector. A new selector was not on screen
    // the first time. A drifted selector is planned once more, and a second
    // drift stays skipped. Skip this when WSS already failed: another fill_request
    // would wait out the same 30s timeout.
    var reviewKeysFromReplan: any[] = [];
    // Paused at an OTP/CAPTCHA: no re-plan now, the continuation fills the rest after the code.
    if (transport === 'wss' && !r.paused) {
      var firstRecords = r.records || [];
      var driftSelectors: any = {};
      for (var di = 0; di < firstRecords.length; di++) {
        var drec = firstRecords[di];
        if (drec && drec.failReason === 'label_drift' && drec.selector) driftSelectors[drec.selector] = true;
      }
      var seenSelectors: any = Object.assign({}, priorSeen);
      var firstFields = extracted.fields || [];
      for (var si = 0; si < firstFields.length; si++) {
        if (firstFields[si] && firstFields[si].selector) seenSelectors[firstFields[si].selector] = true;
      }
      try {
        var reextract = await chrome.scripting.executeScript({
          target: { tabId },
          func: function () {
            if (typeof extractFormFieldsWithFingerprint !== 'function') return { ok: false, error: 'extractor_not_loaded' };
            var extracted2 = extractFormFieldsWithFingerprint();
            var formFields = (extracted2 && extracted2.formFields) || [];
            var visible = formFields.filter(function (f: any) { return f && f.visible === true; });
            var snapshotId = (extracted2 && extracted2.snapshotId) || (visible[0] && visible[0].snapshotId) || '';
            var fields = visible.map(function (f: any) {
              return {
                selector: f.selector, id: f.id || '', name: f.name || '', label: f.label || '',
                visualLabel: f.visualLabel || f.label || '', fieldId: f.fieldId || '',
                snapshotId: f.snapshotId || snapshotId, type: f.type || 'text',
                options: f.options || null, optionSelectors: f.optionSelectors || null, placeholder: f.placeholder || '',
                // Keep the gate: executeFill strips OTP/CAPTCHA/upload/submit fields by humanGate.
                humanGate: f.humanGate || null, fillMode: f.fillMode || null, canonicalKey: f.canonicalKey || null,
              };
            });
            return { ok: true, fields: fields, snapshotId: snapshotId };
          },
        });
        var secondSnap = reextract && reextract[0] && reextract[0].result;
        var candidates = [];
        if (secondSnap && secondSnap.ok && secondSnap.fields) {
          for (var ci = 0; ci < secondSnap.fields.length; ci++) {
            var cf = secondSnap.fields[ci];
            if (!cf || !cf.selector) continue;
            if (driftSelectors[cf.selector] || !seenSelectors[cf.selector]) candidates.push(cf);
          }
        }
        if (candidates.length) {
          progress('Re-planning changed fields...', 78);
          var replanResp = await requestWssPlan(candidates, secondSnap.snapshotId);
          if (replanResp && replanResp.ok && replanResp.plan) {
            reviewKeysFromReplan = replanResp.plan.reviewKeys || [];
            var replanExec = await chrome.scripting.executeScript({
              target: { tabId },
              args: [extracted.profile, candidates, replanResp.plan.mapping || {}, replanResp.plan.filledBySource || {}, replanResp.plan.adapters || {}, (profile && profile.id) || null, 'wss', true],
              func: executeFill,
            });
            var second = replanExec && replanExec[0] && replanExec[0].result;
            if (second && second.ok) {
              var secondSelectors: any = {};
              var secondRecords = second.records || [];
              for (var ri = 0; ri < secondRecords.length; ri++) {
                if (secondRecords[ri] && secondRecords[ri].selector) secondSelectors[secondRecords[ri].selector] = true;
              }
              var secondMap = second._mapping || {};
              for (var mk in secondMap) {
                if (Object.prototype.hasOwnProperty.call(secondMap, mk)) secondSelectors[mk] = true;
              }
              var kept = firstRecords.filter(function (rec: any) { return rec && !secondSelectors[rec.selector]; });
              r.records = kept.concat(secondRecords);
              r.filled = r.records.filter(function (rec: any) { return rec && rec.result === 'filled'; }).length;
              r.failed = r.records.filter(function (rec: any) { return rec && ((rec.result === 'failed' || rec.result === 'error') || (rec.failReason && rec.result !== 'skipped' && rec.result !== 'waiting_human' && rec.result !== 'filled')); }).length;
              r.skipped = r.records.filter(function (rec: any) { return rec && (rec.result === 'skipped' || rec.result === 'waiting_human'); }).length;
              r._mapping = Object.assign({}, r._mapping || {}, second._mapping || {});
              r._fbs = Object.assign({}, r._fbs || {}, second._fbs || {});
              var fieldBySel: any = {};
              var mergedFields = [];
              var fieldLists = [candidates, r._fields || []];
              for (var li = 0; li < fieldLists.length; li++) {
                for (var mfi = 0; mfi < fieldLists[li].length; mfi++) {
                  var mf = fieldLists[li][mfi];
                  if (!mf || !mf.selector || fieldBySel[mf.selector]) continue;
                  fieldBySel[mf.selector] = true;
                  mergedFields.push(mf);
                }
              }
              r._fields = mergedFields;
            }
          } else {
            console.warn('[CC] re-plan failed:', (replanResp && replanResp.error) || 'no_plan');
          }
        }
      } catch (replanErr: any) {
        console.warn('[CC] re-plan skipped:', replanErr && replanErr.message ? replanErr.message : replanErr);
      }
    }

    // ── Stage 3a: Mark fields to check (roadmap 2.2) ─────────────────────────
    // Additive record fields only: result/failReason stay as the page reported them.
    try {
      var reviewKeySet: any = {};
      var planKeys = [].concat((wssPlan && wssPlan.reviewKeys) || [], reviewKeysFromReplan || []);
      for (var rk = 0; rk < planKeys.length; rk++) reviewKeySet[String(planKeys[rk])] = true;
      var revMap = r._mapping || {};
      var revFbs = r._fbs || {};
      var revFieldBySel: any = {};
      (r._fields || []).forEach(function (rf: any) { if (rf && rf.selector) revFieldBySel[rf.selector] = rf; });
      var reviewReasonFor = function (sel: any) {
        var m = revMap[sel] || {};
        var s = revFbs[sel] || {};
        if (m.reviewReason) return m.reviewReason;
        if (s.reviewReason) return s.reviewReason;
        var rpk = String(m.profileKey || s.profileKey || '');
        if (rpk && (reviewKeySet[rpk] || reviewKeySet[rpk.split('__')[0]])) return 'profile_flagged';
        if (s.source === 'server-ai') return 'ai_match';
        if (s.source === 'label-primary' && rpk) {
          var rfield = revFieldBySel[sel];
          // The extractor named this field the same key: not a guess.
          if (!rfield || rfield.canonicalKey !== rpk) return 'guessed_match';
        }
        return null;
      };
      r.records = (r.records || []).map(function (rec: any) {
        if (!rec || rec.result !== 'filled' || !rec.selector) return rec;
        var why = reviewReasonFor(rec.selector);
        return why ? Object.assign({}, rec, { needsReview: true, reviewReason: why }) : rec;
      });
    } catch (revErr: any) {
      console.warn('[CC] review marks skipped:', revErr && revErr.message ? revErr.message : revErr);
    }

    // ── Stage 3c: OTP / CAPTCHA pause (roadmap 2.3) ───────────────────────────
    // The fill never types a code. Empty, visible OTP/CAPTCHA boxes are reported as waiting_human,
    // and a one-shot page watcher asks the service worker to continue once the operator has
    // entered the code and new controls appeared. docs/decisions/fill-human-pause.md
    var waitingHuman: any[] = [];
    var waitingHumanArmed = false;
    try {
      var gateFields = allPageFields.filter(function (gf: any) { return gf && gf.selector && (gf.humanGate === 'otp' || gf.humanGate === 'captcha'); })
        .map(function (gf: any) { return { selector: gf.selector, label: gf.visualLabel || gf.label || '', gate: gf.humanGate }; });
      // Boxes that appeared mid-fill (the fill paused there) may not be in the first extraction.
      var gateSel: any = {};
      gateFields.forEach(function (g0: any) { gateSel[g0.selector] = true; });
      (r.pausedGates || []).forEach(function (pg: any) { if (pg && pg.selector && !gateSel[pg.selector]) { gateSel[pg.selector] = true; gateFields.push(pg); } });
      var depth = continueFrom ? (Number(continueFrom.depth) || 0) : 0;
      var canArm = !!(profile && profile.id) && depth < 3 && !!(chrome.storage && chrome.storage.session);
      if (gateFields.length) {
        var pauseToken = '';
        if (canArm) {
          var rnd = new Uint8Array(18);
          crypto.getRandomValues(rnd);
          pauseToken = Array.prototype.map.call(rnd, function (b: number) { return ('0' + b.toString(16)).slice(-2); }).join('');
        }
        var pauseKey = 'ccHumanPause:' + tabId;
        var seenCandidates: any = {};
        if (r.paused) {
          // Paused mid-fill: only what was filled is done; the continuation fills the rest.
          (r.records || []).forEach(function (rec: any) { if (rec && rec.selector && rec.result === 'filled') seenCandidates[rec.selector] = true; });
        } else {
          allPageFields.forEach(function (sf: any) { if (sf && sf.selector) seenCandidates[sf.selector] = true; });
          (r._fields || []).forEach(function (sf: any) { if (sf && sf.selector) seenCandidates[sf.selector] = true; });
        }
        // One page function, called twice: first to read the waiting boxes and the usable controls,
        // then (after the state is stored) with the token to arm the watcher.
        var gateFn = function (gates: any[], token: string, candidates: string[]) {
            var w: any = window;
            var resolveEl = function (sel: any) {
              try {
                var rr = (globalThis as any).CcResolveCcSelector;
                var el = rr && typeof rr.resolveCcSelector === 'function' ? rr.resolveCcSelector(sel) : null;
                return el || document.querySelector(sel);
              } catch (e) { return null; }
            };
            var visible = function (el: any) {
              if (!el || !el.isConnected || !el.getClientRects().length) return false;
              var cs = getComputedStyle(el);
              return cs.visibility !== 'hidden' && cs.display !== 'none';
            };
            var textBox = function (el: any) {
              if (!el) return false;
              if (el.tagName === 'TEXTAREA') return true;
              if (el.tagName !== 'INPUT') return false;
              var t = String(el.type || 'text').toLowerCase();
              return t === 'text' || t === 'tel' || t === 'number' || t === 'password' || t === 'search';
            };
            // Only code boxes count: "Send OTP" / "Verify" buttons carry the gate too.
            var pending = gates.filter(function (g: any) { var el = resolveEl(g.selector); return textBox(el) && visible(el) && !String(el.value || '').trim(); });
            if (token && w.__ccHumanWatch && typeof w.__ccHumanWatch.stop === 'function') w.__ccHumanWatch.stop();
            // A control counts as handled only if the operator could use it now: hidden or disabled
            // ones (shown or enabled after Verify) stay new for the continuation.
            var usable = function (el: any) { return visible(el) && !el.disabled; };
            var seen = (candidates || []).filter(function (sel: any) { return usable(resolveEl(sel)); });
            if (!pending.length || !token) return { pending: pending, seen: seen };
            var gateEls = pending.map(function (g: any) { return resolveEl(g.selector); });
            // Fillable controls only: a Verify/Submit input appearing is not "new fields".
            var controls = function () {
              return Array.prototype.slice.call(document.querySelectorAll('input:not([type="hidden"]):not([type="submit"]):not([type="button"]):not([type="reset"]):not([type="image"]), select, textarea')).filter(usable);
            };
            // Identity and id/name: a control the page re-renders under the same id is not new.
            var keyOf = function (el: any) { return el.id ? '#' + el.id : (el.name ? '@' + el.name : ''); };
            var before = new WeakSet();
            var beforeKeys: any = {};
            controls().forEach(function (el: any) { before.add(el); var k = keyOf(el); if (k) beforeKeys[k] = true; });
            var done = false, quiet: any = null, limit: any = null, mo: any = null;
            // A box counts once the operator typed into it (a removed box with no code typed does not).
            var hadValue = gateEls.map(function () { return false; });
            var noteValues = function () { gateEls.forEach(function (el: any, gi: number) { if (el.isConnected && String(el.value || '').trim()) hadValue[gi] = true; }); };
            // Every pending code box must be filled: a second challenge may gate the rest.
            var gateDone = function () { noteValues(); return hadValue.every(Boolean); };
            // An OTP dialog that closes after Validate adds no fields: a filled box that is now hidden
            // or gone also counts as passed.
            var gatesClosed = function () { return gateEls.every(function (el: any) { return !visible(el); }); };
            var newControls = function () { return controls().some(function (el: any) { var k = keyOf(el); return !before.has(el) && !(k && beforeKeys[k]); }); };
            var stop = function () {
              done = true;
              if (mo) mo.disconnect();
              clearTimeout(quiet); clearTimeout(limit);
              gateEls.forEach(function (el: any) { el.removeEventListener('input', check); });
              if (w.__ccHumanWatch && w.__ccHumanWatch.token === token) w.__ccHumanWatch = null;
            };
            var fire = function () {
              stop();
              try { chrome.runtime.sendMessage({ type: 'CC_HUMAN_GATE_DONE', token: token }); } catch (e) { /* extension reloaded */ }
            };
            // Wait for 1.5 s without page changes once the code is in and new controls are shown.
            function check() {
              if (done) return;
              clearTimeout(quiet);
              if (!gateDone() || !(newControls() || gatesClosed())) return;
              quiet = setTimeout(function () { if (!done && gateDone() && (newControls() || gatesClosed())) fire(); }, 1500);
            }
            mo = new MutationObserver(check);
            mo.observe(document.documentElement, { childList: true, subtree: true, attributes: true, attributeFilter: ['style', 'class', 'hidden', 'disabled'] });
            gateEls.forEach(function (el: any) { el.addEventListener('input', check); });
            limit = setTimeout(stop, 20 * 60 * 1000);
            w.__ccHumanWatch = { stop: stop, token: token };
            return { pending: pending, seen: seen, armed: true };
        };
        var candidateList = Object.keys(seenCandidates).slice(0, 1500);
        // Paused mid-fill: wait only on the boxes that caused the pause (the OTP overlay). A CAPTCHA
        // that was on the page from the start belongs to the final submit and must not hold the rest
        // back; it is still reported as waiting_human below.
        var watchGates = r.paused && r.pausedGates && r.pausedGates.length ? r.pausedGates : gateFields;
        var gateRes = await chrome.scripting.executeScript({ target: { tabId }, args: [gateFields, '', candidateList], func: gateFn });
        var gateOut = (gateRes && gateRes[0] && gateRes[0].result) || {};
        waitingHuman = (gateOut.pending || []).slice(0, 10);
        if (canArm && waitingHuman.length) {
          try {
            var seenAll: any = Object.assign({}, priorSeen);
            (gateOut.seen || []).forEach(function (sel: any) { seenAll[String(sel)] = true; });
            var pauseState: any = {};
            pauseState[pauseKey] = { token: pauseToken, profileId: String(profile.id), seenSelectors: Object.keys(seenAll).slice(0, 1500), depth: depth, createdAt: Date.now(), pageUrl: String(extracted.url || '').split('#')[0] };
            // State first, watcher second: the watcher must never fire without state to match.
            await chrome.storage.session.set(pauseState);
            var armRes = await chrome.scripting.executeScript({ target: { tabId }, args: [watchGates, pauseToken, candidateList], func: gateFn });
            waitingHumanArmed = !!(armRes && armRes[0] && armRes[0].result && armRes[0].result.armed);
            if (!waitingHumanArmed) await chrome.storage.session.remove(pauseKey);
          } catch (armErr: any) {
            waitingHumanArmed = false;
            try { await chrome.storage.session.remove(pauseKey); } catch (e2) { /* gone */ }
            console.warn('[CC] human pause not armed:', armErr && armErr.message ? armErr.message : armErr);
          }
        }
        var haveRecord: any = {};
        (r.records || []).forEach(function (rec: any) { if (rec && rec.selector) haveRecord[rec.selector] = true; });
        waitingHuman.forEach(function (g: any) {
          if (haveRecord[g.selector]) return;
          r.records = (r.records || []).concat([{ selector: g.selector, label: g.label, result: 'waiting_human', failReason: g.gate, humanGate: g.gate, hostname: r.hostname || extracted.hostname, transport: transport }]);
          r.skipped = (r.skipped || 0) + 1;
        });
      }
    } catch (gateErr: any) {
      console.warn('[CC] human pause skipped:', gateErr && gateErr.message ? gateErr.message : gateErr);
    }

    // ── Stage 3b: Sync mappings to backend ───────────────────────────────────
    // #302: learn profileKey + relation from successful fills (evidence → relation).
    // Do not persist literal actualValue long-term — only the reusable relationship.
    try {
      var pk = extracted.semanticFormKey || extracted.formKey;
      var syncMapping = r._mapping || {};
      var syncFbs     = r._fbs     || {};
      var syncFields  = r._fields  || [];
      var syncRecords = r.records  || [];
      var syncProfile = extracted.profile || {};
      var updates = {};
      var gsk2 = function (l) { return (l || '').toLowerCase().replace(/[^a-z0-9\s]/g, '').replace(/\s+/g, ' ').trim(); };
      function mappingProfileKey(field: any) {
        var info = syncFbs[field.selector];
        var mapEntry = syncMapping[field.selector];
        if (info && info.profileKey) return info.profileKey;
        if (mapEntry && mapEntry.profileKey) return mapEntry.profileKey;
        var sels = field.optionSelectors || [];
        for (var si = 0; si < sels.length; si++) {
          var optInfo = syncFbs[sels[si]];
          var optMap = syncMapping[sels[si]];
          if (optInfo && optInfo.profileKey) return optInfo.profileKey;
          if (optMap && optMap.profileKey) return optMap.profileKey;
        }
        if (field.relationHint === 'per_application' || field.canonicalKey === 'purpose' || field.canonicalKey === 'apply_to_office') return null;
        if (field.canonicalKey) return field.canonicalKey;
        return null;
      }
      for (var i = 0; i < syncFields.length; i++) {
        var f = syncFields[i];
        // Namespaced catalog key (address.district vs office.district); never overwrite on collision.
        var sk = f.catalogKey || (f.section && f.canonicalKey ? f.section + '.' + f.canonicalKey : '') || f.canonicalKey || gsk2(f.label);
        if (!sk || sk.length < 2) sk = gsk2(f.name);
        if (!sk || sk.length < 2) sk = gsk2(f.id);
        if (!sk || sk.length < 2) continue;
        if (updates[sk]) {
          var extra = gsk2(f.id) || gsk2(f.selector) || String(i);
          if (extra) sk = sk + '.' + extra;
        }
        if (updates[sk]) continue;
        var info = syncFbs[f.selector];
        var mapEntry = syncMapping[f.selector];
        var profileKey = mappingProfileKey(f);
        if (profileKey && typeof relApi.profileKeyAgreesWithField === 'function' && !relApi.profileKeyAgreesWithField(f, profileKey)) {
          profileKey = (f.canonicalKey && relApi.profileKeyAgreesWithField(f, f.canonicalKey)) ? f.canonicalKey : null;
        }
        var filledRec = syncRecords.find(function (rec: any) { return rec.selector === f.selector && rec.result === 'filled'; });
        var wasFilled = !!filledRec;
        var evidence = null;
        if (filledRec) {
          evidence = filledRec.actualValue != null ? filledRec.actualValue : (filledRec.actual != null ? filledRec.actual : filledRec.plannedValue != null ? filledRec.plannedValue : filledRec.value);
        } else if (mapEntry && mapEntry.value != null) {
          evidence = mapEntry.value;
        }
        var relation = (info && info.relation) || (mapEntry && mapEntry.relation) || null;
        if (f.relationHint === 'per_application' || f.canonicalKey === 'purpose' || f.canonicalKey === 'apply_to_office') {
          relation = { kind: 'per_application' };
        } else if ((!relation || !relation.kind || relation.kind === 'unknown') && profileKey && typeof relApi.induceRelation === 'function') {
          var induced = relApi.induceRelation(syncProfile, profileKey, evidence, f);
          if (induced && induced.kind && induced.kind !== 'unknown') relation = induced;
          else if (!relation || !relation.kind) relation = induced || { kind: 'unknown' };
        }
        if (!relation || !relation.kind) {
          relation = { kind: 'unknown' };
        }
        // Always seed catalog row (even with null profileKey) so Admin Mappings lists every seen field.
        updates[sk] = {
          profileKey: profileKey,
          relation: relation,
          label: f.label || f.name || f.id || sk,
          type: f.type,
          order: typeof f.index === 'number' ? f.index : i,
          options: f.optionsDynamic ? 'dynamic' : (f.optionDetails || f.options || null),
          locators: f.locators || null,
          lastLocator: f.lastLocator || null,
          canonicalKey: f.canonicalKey || null,
          catalogKey: f.catalogKey || sk,
          section: f.section || null,
          dependsOn: f.dependsOn || null,
          fillMode: f.fillMode || null,
          humanGate: f.humanGate || null,
          rules: f.rules || null,
          needsReview: !profileKey || !!f.needsReview,
          constantValue: f.constantValue || null,
          selector: f.selector || null,
          transliterate: !!f.transliterate,
          hidden: !!f.hidden,
          showWhen: f.showWhen || null,
          delta: { fills: wasFilled ? 1 : 0, corrections: 0 },
        };
      }
      if (Object.keys(updates).length > 0 && backendUrl && accessToken && pk) {
        await fetch(backendUrl + '/mappings/' + encodeURIComponent(pk), {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'Authorization': 'Bearer ' + accessToken },
          body: JSON.stringify({ updates: updates, meta: { hostname: r.hostname || extracted.hostname, title: (extracted.meta && extracted.meta.title) || '', serviceId: (extracted.meta && extracted.meta.serviceId) || '', structuralFingerprint: (extracted.meta && extracted.meta.structuralFingerprint) || '', lastSeen: new Date().toISOString().slice(0, 10), syncVersion: 3 } }),
        });
      }
    } catch (e) { console.warn('[CC] mapping sync failed:', e.message); }

    // ── Stage 4: Save session ─────────────────────────────────────────────────
    progress('Saving session over WSS...', 92);
    var sessionId = null;
    var sessionPayload = {
      hostname: r.hostname || extracted.hostname,
      url: r.url || extracted.url,
      semanticFormKey: extracted.semanticFormKey || extracted.formKey,
      formKey: extracted.formKey,
      runtimeVersion: runtimeVersion || '',
      totalFilled: r.filled || 0,
      totalFailed: r.failed || 0,
      totalSkipped: r.skipped || 0,
      records: r.records || [],
    };
    try {
      var sessResp: any;
      if (typeof ctx.postFillSession === 'function') {
        // Service worker: save directly over the socket (a self-message would not arrive).
        var direct = await ctx.postFillSession(sessionPayload);
        sessResp = direct && direct.type !== 'error' ? { ok: true, id: direct.id } : { ok: false, error: (direct && (direct.message || direct.code)) || 'wss_session_failed' };
      } else {
        sessResp = await new Promise(function (resolve: (v?: any) => void) {
          chrome.runtime.sendMessage(Object.assign({ type: 'WSS_FILL_SESSION' }, sessionPayload), function (resp) {
            if (chrome.runtime.lastError) resolve({ ok: false, error: chrome.runtime.lastError.message });
            else resolve(resp || { ok: false });
          });
        });
      }
      if (sessResp && sessResp.ok) {
        sessionId = sessResp.id || null;
      } else {
        throw new Error((sessResp && sessResp.error) || 'wss_session_failed');
      }
    } catch (e) {
      console.warn('[CC] WSS session failed, HTTPS fallback:', e.message);
      try {
        var sRes = await fetch(backendUrl + '/sessions', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + accessToken },
          body: JSON.stringify(sessionPayload),
        });
        if (sRes.ok) { var body = await sRes.json().catch(function () { return {}; }); sessionId = body.id || null; }
        transport = 'https-fallback';
      } catch (e2) { /* soft */ }
    }

    progress('Fill done (' + transport + '): ' + (r.filled || 0) + ' filled', 100);
    return {
      ok: (r.failed || 0) === 0,
      filled: r.filled || 0,
      failed: r.failed || 0,
      skipped: r.skipped || 0,
      records: r.records || [],
      observationError: null,
      operatorMessage: 'Fill complete: ' + (r.filled || 0) + ' ok, ' + (r.failed || 0) + ' failed, ' + (r.skipped || 0) + ' skipped (' + transport + ')',
      sessionId: sessionId,
      hostname: r.hostname || extracted.hostname || '',
      // Roadmap 2.3: OTP/CAPTCHA boxes the operator must fill; the fill continues after them.
      waitingHuman: waitingHuman,
      waitingHumanArmed: waitingHumanArmed,
      // The fill stopped before the remaining fields because a code box appeared mid-fill.
      pausedMidFill: !!r.paused,
      path: 'sequential-kernel',
      transport: transport,
    };
  }

  root.CcSequentialKernelFill = { run: run };

})(typeof globalThis !== 'undefined' ? globalThis : this);

if (typeof module !== 'undefined') module.exports = root.CcSequentialKernelFill;
