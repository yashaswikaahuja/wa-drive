-- Form-filling pipeline: one saved plan per workspace and form (docs/decisions/form-fill-pipeline.md).
-- A plan is a draft of the workspace that made it. Sharing across workspaces comes later.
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
);
