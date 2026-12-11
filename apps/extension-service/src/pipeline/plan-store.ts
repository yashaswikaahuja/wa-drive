/**
 * Saved pipeline plans: one row per (workspace, form key), the steps keyed by field key.
 * Each workspace keeps its own draft; nothing here writes the shared form_mappings document.
 */
import { pool } from '../db/db.js';
import type { PlanStep } from './planner.js';

let ready: Promise<void> | null = null;

export function ensurePipelineSchema() {
  if (ready) return ready;
  ready = pool.query(`
    CREATE TABLE IF NOT EXISTS form_pipeline_plans (
      workspace_id uuid        NOT NULL,
      form_key     text        NOT NULL,
      steps        jsonb       NOT NULL DEFAULT '{}'::jsonb,
      status       text        NOT NULL DEFAULT 'draft',
      version      integer     NOT NULL DEFAULT 1,
      runs         integer     NOT NULL DEFAULT 0,
      clean_runs   integer     NOT NULL DEFAULT 0,
      updated_at   timestamptz NOT NULL DEFAULT now(),
      PRIMARY KEY (workspace_id, form_key)
    )
  `).then(() => undefined).catch((e: any) => { ready = null; throw e; });
  return ready;
}

export async function loadPlan(workspaceId: string, formKey: string): Promise<Record<string, PlanStep>> {
  await ensurePipelineSchema();
  const { rows } = await pool.query('SELECT steps FROM form_pipeline_plans WHERE workspace_id = $1 AND form_key = $2', [workspaceId, formKey]);
  return (rows[0] && rows[0].steps) || {};
}

/** Merge this run's steps into the saved plan. clean = every planned box landed. */
export async function savePlan(workspaceId: string, formKey: string, steps: Record<string, PlanStep>, clean: boolean) {
  await ensurePipelineSchema();
  await pool.query(`
    INSERT INTO form_pipeline_plans (workspace_id, form_key, steps, runs, clean_runs)
    VALUES ($1, $2, $3::jsonb, 1, $4)
    ON CONFLICT (workspace_id, form_key) DO UPDATE SET
      steps = form_pipeline_plans.steps || EXCLUDED.steps,
      version = form_pipeline_plans.version + 1,
      runs = form_pipeline_plans.runs + 1,
      clean_runs = form_pipeline_plans.clean_runs + EXCLUDED.clean_runs,
      updated_at = now()
  `, [workspaceId, formKey, JSON.stringify(steps), clean ? 1 : 0]);
}
