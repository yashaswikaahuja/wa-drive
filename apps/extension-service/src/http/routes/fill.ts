import { Router } from 'express';
import { authMiddleware } from '../auth.js';
import { generateFillPlan, handleObservation, validateSnapshot, deriveScope } from '@cybercontrol/svc-fill-planner';
import { mapUnknownFields } from '@cybercontrol/svc-ai-mapper';
import { traceHttp } from '../../trace.js';
import { persistExecutionEvidence, mergeExecutionMode } from '@cybercontrol/svc-session';
import { classifyFormBehavior, isHardEvidenceType } from '@cybercontrol/svc-runtime';

const router = Router();

// ── POST /api/fill-plan ─────────────────────────────────────────────────
// Extension sends PageSnapshot + profile → server returns ActionPlan.
// Architecture: Extension = Eyes + Hands, Server = Brain + Memory + Knowledge.
router.post('/fill-plan', authMiddleware, traceHttp('fill-plan'), async ( req: any, res: any) => {
  const startTime = Date.now();
  try {
    const { snapshot, profileId, profile } = req.body;

    if (!snapshot) {
      return res.status(400).json({ error: 'snapshot is required' });
    }
    if (!profile || Object.keys(profile).length === 0) {
      return res.status(400).json({ error: 'profile is required and must not be empty' });
    }

    // Validate snapshot structure before planning
    const validation = validateSnapshot(snapshot);
    if (!validation.valid) {
      return res.status(422).json({
        error: 'Invalid snapshot',
        details: validation.errors,
      });
    }

    const scope = deriveScope(snapshot);

    const confirmedCandidates = Array.isArray(req.body.confirmed_candidates) ? req.body.confirmed_candidates : [];
    const inboundCandidates = Array.isArray(req.body.candidate_mappings) ? req.body.candidate_mappings : [];

    // Generate the fill plan using server-side intelligence
    let planResult = await generateFillPlan({
      snapshot,
      workspace_id: req.user.workspaceId,
      phone: null,
      person_key: null,
      profile_overrides: profile,
      profile_id: profileId || null,
      candidate_mappings: inboundCandidates,
      confirmed_candidates: confirmedCandidates,
    });

    // ── Cold-start semantic mapping ─────────────────────────────────
    // If the planner found no mappings (all fields unmapped), invoke AI
    // semantic mapper to learn new field→profileKey associations.
    const unmappedCount = planResult.diagnostics?.unmapped_count || 0;

    if (unmappedCount > 0) {
      // Extract only planner-confirmed unresolved nodes for AI mapping.
      const nodes = snapshot.nodes || {};
      const unmappedNodeIds = new Set(planResult.diagnostics?.unmapped_node_ids || []);
      const unmappedFields = Object.values(nodes).filter((node: any) => unmappedNodeIds.has(node.node_id));

      if (unmappedFields.length > 0) {
        const pageContext = {
          page_title: snapshot.page?.title || '',
          page_url: snapshot.page?.origin || '',
          form_heading: snapshot.page?.route_key || '',
          portal_id: scope.portal_id,
          form_key: scope.form_key,
          language: snapshot.page?.language || 'en',
        };

        const mapResult = await mapUnknownFields({
          fields: unmappedFields,
          pageContext,
          scope: { ...scope, organization_id: req.user.workspaceId },
          requesterId: req.user.userId,
        });

        // Same-request hand-off: pass every mapper candidate. Planner accepts
        // auto_accept (policy permitting) and returns needs_confirmation items.
        if (mapResult.ok && mapResult.mappings.length > 0) {
          planResult = await generateFillPlan({
            snapshot,
            workspace_id: req.user.workspaceId,
            phone: null,
            person_key: null,
            profile_overrides: profile,
            profile_id: profileId || null,
            candidate_mappings: mapResult.mappings,
            confirmed_candidates: confirmedCandidates,
          });
          planResult.diagnostics = {
            ...planResult.diagnostics,
            semantic_mapping: {
              strategy: mapResult.strategy,
              mapped: mapResult.mappings.length,
              excluded: mapResult.excluded.length,
              auto_accept: mapResult.mappings.filter((m: any) => m.disposition === 'auto_accept').length,
              needs_confirmation: mapResult.mappings.filter((m: any) => m.disposition === 'needs_confirmation').length,
            },
          };
        } else {
          // Attach why semantic mapping didn't produce results
          planResult.diagnostics = {
            ...planResult.diagnostics,
            semantic_mapping: {
              strategy: mapResult.strategy,
              mapped: 0,
              excluded: mapResult.excluded?.length || 0,
              note: mapResult.strategy === 'no_ai_key' 
                ? 'No AI key configured — cannot map unknown fields'
                : mapResult.strategy === 'rate_limited'
                ? 'AI rate limited — retry later'
                : 'AI mapping produced no results',
            },
          };
        }
      }
    }

    if (!planResult.success) {
      return res.status(200).json({
        plan: null,
        classification: null,
        session: null,
        confirmation_required: planResult.confirmation_required || [],
        diagnostics: planResult.diagnostics,
      });
    }

    // ── Phase 4.3: Behavior classification ──────────────────────────
    // Classify static/dynamic after plan generation using snapshot topology,
    // any dom_evidence passed by the extension, and prior server knowledge.
    let classification = null;
    try {
      const domEvidence = Array.isArray(req.body.dom_evidence) ? req.body.dom_evidence : [];

      // Read prior behavior knowledge from durable store (written on observation)
      const behaviorKey = `${scope.portal_id || ''}:${scope.form_key || ''}`;
      let priorKnowledge = null;
      try {
        const { loadDoc, KEYS } = await import('../../db/store.js');
        const allMappings = await loadDoc(KEYS.MAPPINGS);
        const formEntry = allMappings[behaviorKey] || allMappings[scope.form_key] || {};
        if (formEntry._behavior) {
          priorKnowledge = {
            behavior: formEntry._behavior.behavior || (formEntry._behavior.classification === 'DYNAMIC' ? 'dynamic' : null),
            hard_evidence_count: formEntry._behavior.hard_evidence_count || 0,
            dynamic_incidents: formEntry._behavior.hard_evidence_count || 0,
            last_dynamic_at: formEntry._behavior.last_dynamic_at || null,
          };
        }
      } catch (e) {
        console.warn('[fill-plan] prior behavior load failed:', e.message);
      }

      classification = classifyFormBehavior({
        snapshot,
        domEvidence,
        priorKnowledge,
        planSteps: planResult.plan?.steps || [],
      });

      console.log(
        `[fill-plan] classification: ${classification.system_classification} ` +
        `(effective=${classification.effective_execution_mode}, ` +
        `confidence=${classification.confidence.toFixed(2)}, ` +
        `reasons=[${classification.reason_codes.join(',')}])`
      );
    } catch (classErr) {
      console.error('[fill-plan] classification error (fail-closed → UNKNOWN/dynamic):', classErr.message);
      classification = {
        system_classification: 'UNKNOWN',
        effective_execution_mode: 'dynamic',
        confidence: 0,
        reason_codes: ['classification_error'],
        evidence_summary: { hard_signals: 0, soft_signals: 0, cascade_edges: 0 },
      };
    }

    // ── Phase 4.4: Operator execution mode merge ──────────────────────
    // Operator preference (AUTO/STATIC/DYNAMIC) merged with system classification.
    // Authority: hard evidence > server policy > operator > classification.
    const operatorPreference = req.body.operator_execution_preference || 'AUTO';
    const modeResult = mergeExecutionMode({
      operatorPreference,
      systemClassification: classification.system_classification,
    });
    // Override the effective_execution_mode from classifier with merged result
    classification.effective_execution_mode = modeResult.effective_execution_mode;
    classification.operator_preference = modeResult.preference_applied;
    classification.preference_demotion = modeResult.demotion;
    classification.mode_reason = modeResult.reason;

    // ── Phase 4.3: Plan clamping for dynamic/unknown mode ───────────
    // When effective mode is dynamic, only return the first step to prevent
    // unsafe multi-step blind batch execution. Extension must re-perceive
    // and re-plan after each step in dynamic mode.
    let planClamped = false;
    const plan = planResult.plan;
    if (classification && classification.effective_execution_mode === 'dynamic' && plan?.steps?.length > 1) {
      const originalCount = plan.steps.length;
      plan.steps = [plan.steps[0]];
      planClamped = true;
      if (!planResult.diagnostics) planResult.diagnostics = {};
      planResult.diagnostics.plan_clamped = true;
      planResult.diagnostics.plan_clamp_reason = classification.system_classification === 'UNKNOWN'
        ? 'plan_clamped_unknown' : 'plan_clamped_dynamic';
      planResult.diagnostics.original_step_count = originalCount;
    }

    return res.json({
      plan,
      classification,
      plan_clamped: planClamped,
      session: { id: planResult.session_id },
      confirmation_required: planResult.confirmation_required || [],
      diagnostics: planResult.diagnostics,
    });
  } catch (err) {
    console.error('[fill-plan] error:', err.message);
    return res.status(500).json({ error: err.message });
  }
});

// ── POST /api/fill-observation ──────────────────────────────────────────
// Extension reports an ExecutionObservation v3. The fill-session identifier
// is transport metadata (query param), not part of the public observation IR.
router.post('/fill-observation', authMiddleware, async ( req: any, res: any) => {
  try {
    const body = req.body || {};
    const isV3 = body.kind === 'execution_observation';
    const planId = isV3 ? body.plan_id : body.planId;
    if (!planId) {
      return res.status(400).json({ error: 'planId or plan_id is required' });
    }

    const now = new Date().toISOString();
    const observation = isV3 ? body : {
      kind: 'execution_observation',
      schema_version: '3.0.0',
      observation_id: `obs:legacy${Date.now().toString(36)}`,
      plan_id: planId,
      correlation_id: body.correlation_id || `corr:legacy${Date.now().toString(36)}`,
      document_id: body.document_id || 'doc:legacy',
      observed_at: now,
      outcome: body.outcome === 'completed' ? 'completed' : (body.outcome || 'partial'),
      rejection_reason: null,
      resulting_revision: body.resulting_revision ?? 0,
      resulting_snapshot_id: body.snapshot_id || null,
      steps: (body.steps || []).map(step => ({
        step_id: step.step_id,
        status: step.status,
        failure_code: step.failure_code || null,
        postcondition_met: step.postcondition_met ?? null,
        observed_value_state: step.observed_value_state || null,
        duration_ms: step.duration_ms ?? null,
      })),
      diagnostics: body.diagnostics || [],
    };

    const required = ['observation_id', 'correlation_id', 'document_id', 'observed_at', 'outcome', 'steps', 'resulting_revision', 'diagnostics'];
    const missing = required.filter(key => observation[key] == null);
    if (observation.schema_version !== '3.0.0' || missing.length > 0 || !Array.isArray(observation.steps)) {
      return res.status(422).json({ error: 'Invalid ExecutionObservation v3', details: missing });
    }

    const sessionId = (req.query.sessionId as any) || body.sessionId || null;
    const internalObservation = {
      ...observation,
      // Phase 4.2: pass through DOM evidence for server classification (M4.3)
      dom_evidence: Array.isArray(body.dom_evidence) ? body.dom_evidence : [],
      step_results: observation.steps.map(step => ({
        step_id: step.step_id,
        status: step.status === 'succeeded' ? 'completed' : step.status,
        error_code: step.failure_code || null,
      })),
    };
    const result = handleObservation(sessionId, internalObservation);

    let evidence = {
      persisted: false,
      persistentSessionId: null,
      learning: { attempted: 0, succeeded: 0, failed: 0 },
      mappingObservations: { persisted: false, count: 0, reason: 'not_acknowledged' },
    };
    if (sessionId && result.acknowledged) {
      evidence = await persistExecutionEvidence({
        sessionId,
        observation,
        workspaceId: req.user.workspaceId,
        userId: req.user.userId,
        runtimeVersion: String((req.query.runtimeVersion as any) || 'unknown').slice(0, 20),
      });
    }

    // Phase 4.3: If hard DOM evidence is present, persist dynamic behavior
    // as prior knowledge so next fill-plan classifies DYNAMIC immediately.
    const domEv = internalObservation.dom_evidence || [];
    const hardCount = domEv.filter(e => isHardEvidenceType(e.type)).length;
    let behaviorUpdated = false;
    if (hardCount > 0) {
      try {
        const { mutateDoc, KEYS } = await import('../../db/store.js');
        // Use stable form scope key: portal_id:form_key from correlation context
        const portalId = (req.query.portal_id as any) || '';
        const formKey = (req.query.form_key as any) || (req.query.correlation_id as any) || (req.query.plan_id as any) || '';
        const behaviorKey = portalId ? `${portalId}:${formKey}` : formKey;
        if (behaviorKey) {
          await mutateDoc(KEYS.MAPPINGS, (all) => {
            const form = all[behaviorKey] || {};
            if (!form._behavior) form._behavior = {};
            form._behavior.behavior = 'dynamic'; // classifier-native field
            form._behavior.classification = 'DYNAMIC';
            form._behavior.hard_evidence_count = (form._behavior.hard_evidence_count || 0) + hardCount;
            form._behavior.last_dynamic_at = new Date().toISOString();
            all[behaviorKey] = form;
            return all;
          });
          behaviorUpdated = true;
        }
      } catch (e) {
        console.warn('[fill-observation] behavior prior update failed:', e.message);
      }
    }

    return res.json({
      acknowledged: result.acknowledged,
      session_status: result.session_status,
      persisted: evidence.persisted,
      persistent_session_id: evidence.persistentSessionId,
      learning: evidence.learning,
      mapping_observations: evidence.mappingObservations,
      behavior_updated: behaviorUpdated,
    });
  } catch (err) {
    console.error('[fill-observation] error:', err.message);
    return res.status(500).json({ error: err.message });
  }
});

// ── POST /api/semantic-map ──────────────────────────────────────────────
// Lightweight cold-start for AUTO/sequential fill: map unmapped extracted
// fields → profile keys via OpenRouter (server-side only). Mistral is OCR-only.
// Prefer taught form_mappings: never re-AI fields that already have profileKey.
router.post('/semantic-map', authMiddleware, traceHttp('semantic-map'), async ( req: any, res: any) => {
  const startTime = Date.now();
  try {
    const { fields, pageContext, hostname, formKey } = req.body || {};
    if (!Array.isArray(fields) || fields.length === 0) {
      return res.status(400).json({ error: 'fields array is required' });
    }

    const scope = {
      portal_id: pageContext?.portal_id || hostname || '',
      form_key: pageContext?.form_key || formKey || '',
      organization_id: req.user.workspaceId,
      country: pageContext?.country || null,
    };

    // Exact formKey trained → skip AI entirely (maps + fuzzy only).
    // New website / new formKey → AI for fields without a taught profileKey.
    let unknownFields = fields;
    let taughtSkipped = 0;
    let formTaughtCount = 0;
    let exactTaughtCount = 0;
    try {
      const { loadDoc, KEYS } = await import('../../db/store.js');
      const { trustedMappings, sameHost } = await import('../../mapping-trust.js');
      // Only rows a person set (manual / confirmed) count as taught; sync-written guesses never
      // switch the AI off (#466 S7 S8 S11). Taught fields are skipped one by one, never the form.
      const allMappings = trustedMappings(await loadDoc(KEYS.MAPPINGS));
      const formKeyResolved = scope.form_key || '';
      let saved = (formKeyResolved && allMappings[formKeyResolved]) || {};
      const countTaught = (entry) =>
        Object.entries(entry || {}).filter(([k, v]: [string, any]) => !k.startsWith('_') && v?.profileKey).length;
      exactTaughtCount = countTaught(saved);
      formTaughtCount = exactTaughtCount;

      // Soft reuse: confirmed labels from the same website, for field-level skip only (#466 S21).
      const host = hostname || scope.portal_id || '';
      if (host) {
        for (const entry of Object.values(allMappings || {})) {
          if (!entry || typeof entry !== 'object') continue;
          if (!sameHost(entry, host)) continue;
          for (const [lk, lv] of Object.entries(entry) as any) {
            if (lk.startsWith('_') || !lv?.profileKey) continue;
            if (!saved[lk]) saved = { ...saved, [lk]: lv };
          }
        }
        formTaughtCount = countTaught(saved);
      }

      const labelKeys = (label) => {
        const raw = String(label || '').toLowerCase().trim();
        if (!raw) return [];
        const stripped = raw.replace(/[^a-z0-9\s]/g, '').replace(/\s+/g, ' ').trim();
        const spaced = raw.replace(/[^a-z0-9]/g, ' ').replace(/\s+/g, ' ').trim();
        return [stripped, spaced].filter(Boolean).filter((v, i, a) => a.indexOf(v) === i);
      };
      unknownFields = fields.filter((f) => {
        const keys = [...labelKeys(f?.label), ...labelKeys(f?.name)];
        const taught = keys.some((k) => saved[k]?.profileKey);
        if (taught) {
          taughtSkipped++;
          return false;
        }
        return true;
      });
    } catch (e) {
      console.warn('[semantic-map] taught-map filter skipped:', e.message);
    }

    if (unknownFields.length === 0) {
      return res.json({
        ok: true,
        strategy: 'taught-only',
        mappings: [],
        excluded: [],
        diagnostics: {
          taught_skipped: taughtSkipped,
          taught_form_keys: formTaughtCount,
          exact_taught: exactTaughtCount,
          latencyMs: Date.now() - startTime,
          note: 'All candidate fields already have taught mappings — AI skipped',
        },
      });
    }

    const pseudoNodes = unknownFields.map((f, idx) => sequentialFieldToPseudoNode(f, idx));
    const mapResult = await mapUnknownFields({
      fields: pseudoNodes,
      pageContext: {
        page_title: pageContext?.page_title || '',
        page_url: pageContext?.page_url || '',
        form_heading: pageContext?.form_heading || '',
        portal_id: scope.portal_id,
        form_key: scope.form_key,
        language: pageContext?.language || 'en',
      },
      scope,
      requesterId: req.user.userId,
    });

    const byId = new Map(pseudoNodes.map((n) => [n.node_id, n]));
    const mappings = (mapResult.mappings || [])
      .filter((m) => m.profile_key && m.disposition !== 'reject')
      .map((m) => {
        const node = byId.get(m.node_id);
        return {
          selector: node?.observed?.selector || m.node_id,
          node_id: m.node_id,
          profile_key: m.profile_key,
          semantic_key: m.semantic_key || null,
          confidence: m.confidence,
          disposition: m.disposition,
          source: 'server-ai',
        };
      });

    // Success is logged too, so the diagnostics workflow can tell the AI ran (#466 S32). No values.
    console.log(`[semantic-map] form=${scope.form_key || '-'} host=${scope.portal_id || '-'} ok=${!!mapResult.ok} strategy=${mapResult.strategy || '-'} sent=${pseudoNodes.length} of=${fields.length} taughtSkipped=${taughtSkipped} mapped=${mappings.length} excluded=${(mapResult.excluded || []).length} ms=${Date.now() - startTime}`);
    return res.json({
      ok: mapResult.ok,
      strategy: mapResult.strategy,
      mappings,
      excluded: mapResult.excluded || [],
      diagnostics: {
        ...(mapResult.diagnostics || {}),
        taught_skipped: taughtSkipped,
        latencyMs: Date.now() - startTime,
      },
    });
  } catch (err) {
    console.error('[semantic-map] error:', err.message);
    return res.status(500).json({ error: err.message, strategy: 'error' });
  }
});

/**
 * Adapt sequential-kernel extracted fields into pseudo PageSnapshot nodes
 * so mapUnknownFields / classifyField treat them as fillable.
 */
function sequentialFieldToPseudoNode( field: any, idx: any) {
  const type = String(field.type || 'text').toLowerCase();
  let affordances = ['type_text'];
  if (/select|dropdown/.test(type)) affordances = ['select_one'];
  else if (/radio/.test(type)) affordances = ['select_one', 'toggle'];
  else if (/checkbox/.test(type)) affordances = ['toggle', 'select_many'];
  else if (/file|upload/.test(type)) affordances = ['upload'];
  else if (/textarea/.test(type)) affordances = ['type_text'];

  const selector = field.selector || field.id || field.name || `field_${idx}`;
  const label = field.label || field.placeholder || field.name || '';
  return {
    node_id: selector,
    kind: 'input',
    label,
    field_label: label, // knowledge-store draft validation expects field_label
    semantic_label: field.label || '',
    field_type: type,
    options: field.options || null,
    affordances,
    state: {
      visible: field.visible !== false,
      hidden: field.hidden === true,
      enabled: true,
      readonly: false,
    },
    widget: {
      input_type: type,
      widget_class: type,
    },
    observed: {
      selector,
      label: field.label || '',
      name: field.name || '',
      dom_id: field.id || '',
      accessible_name: field.label || '',
    },
  };
}

export default router;
