/**
 * Real dependencies for the pipeline: the workspace's extension socket, its profile, its AI key
 * and the plan store.
 */
import { callAIForWorkspace, getKeyForWorkspace } from '@cybercontrol/svc-ai-mapper';
import { executeBrowserTask } from '../http/routes/browser-task.js';
import { readWorkspaceProfile } from '../http/routes/profiles.js';
import { loadPlan, savePlan } from './plan-store.js';
import { loadDoc, mutateDoc, KEYS } from '../db/store.js';
import { mergeFieldSync } from '../mapping-sync.js';
import { mappingOptionsToStore } from '@cybercontrol/svc-mapping-core/persist-options';
import { runPipeline, type PipelineDeps } from './run.js';
import type { AiCall } from './planner.js';

/** Vision model for screenshot planning; unset means text-only planning. */
function visionModel() {
  return String(process.env.PIPELINE_VISION_MODEL || '').trim();
}

function aiFor(workspaceId: string): AiCall {
  return async ({ system, user, image, maxTokens }) => {
    // Output budget sized to the batch by the planner (#466 S2), 4096 when not given.
    const budget = Math.max(512, Math.min(8000, Number(maxTokens) || 4096));
    const model = visionModel();
    if (!image || !model) {
      const r = await callAIForWorkspace(workspaceId, { systemPrompt: system, userPrompt: user, maxTokens: budget, temperature: 0 });
      return r ? { ok: r.ok, content: r.content, error: r.error, model: r.model } : { ok: false, content: null, error: 'no_ai_key' };
    }
    const keys: any = await getKeyForWorkspace(workspaceId);
    if (!keys || !keys.apiKey) return { ok: false, content: null, error: 'no_ai_key' };
    try {
      const res = await fetch(keys.endpoint || 'https://openrouter.ai/api/v1/chat/completions', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${keys.apiKey}` },
        body: JSON.stringify({
          model,
          temperature: 0,
          max_tokens: budget,
          response_format: { type: 'json_object' },
          messages: [
            { role: 'system', content: system },
            { role: 'user', content: [{ type: 'text', text: user }, { type: 'image_url', image_url: { url: image } }] },
          ],
        }),
      });
      if (!res.ok) return { ok: false, content: null, error: `ai_http_${res.status}`, model };
      const data: any = await res.json();
      return { ok: true, content: (data.choices && data.choices[0] && data.choices[0].message && data.choices[0].message.content) || '', model };
    } catch (e: any) {
      return { ok: false, content: null, error: (e && e.message) || 'ai_failed', model };
    }
  };
}

export function pipelineDeps(workspaceId: string, profileId: string): PipelineDeps {
  return {
    task: (body) => executeBrowserTask(workspaceId, body),
    profile: async () => {
      const p = await readWorkspaceProfile(workspaceId, profileId);
      return p ? { fields: p.fields || {} } : null;
    },
    ai: aiFor(workspaceId),
    vision: !!visionModel(),
    loadPlan: (formKey) => loadPlan(workspaceId, formKey),
    savePlan: (formKey, steps, clean) => savePlan(workspaceId, formKey, steps, clean),
    recordMappings: async (formKey, updates, meta) => { await mutateDoc(KEYS.MAPPINGS, (all) => mergeFieldSync(all, formKey, updates, meta, mappingOptionsToStore)); },
    loadMappings: () => loadDoc(KEYS.MAPPINGS),
  };
}

export function runFormPipeline(workspaceId: string, profileId: string, tabId: number | null) {
  return runPipeline(pipelineDeps(workspaceId, profileId), { tabId });
}
