-- The files the extraction re-queue (.github/workflows/aws-mvp-extract-requeue.yml) re-runs.
-- The workflow runs this exact text through psql, and src/rerun.integration.test.ts runs it against a
-- real Postgres with the two variables as query parameters. Change it here only.
--   :'ws_prefix'  empty for all workspaces, or the 8-character workspace id prefix
--   :'days'       files received in the last N days
-- One row per picked file: file_id, workspace_id, phone, reason, tag, plain_string, drive_id_ok,
-- no_job_row (the file has no extraction_jobs row yet: picked since the coalesce fix in #563).
-- No semicolons anywhere in this file: the workflow wraps it as a CTE (see extract-requeue-apply.sql).
-- Picked: an automatic result (never an operator-set type, nor a tag the operator set:
-- tagByOperator) that is Needs type, "other", a learned type, "form" or a 10th/12th marksheet.
-- Left alone: a pending job, or one processing for under 30 minutes (an older one is a crashed
-- worker's). drive_id_ok is false when the Google id is only in drive_file_id: the sweeper
-- downloads by drive_files.id, so those rows are counted but not re-queued.
SELECT p.file_id, p.workspace_id, p.phone, p.reason, p.tag, p.plain_string, p.drive_id_ok, p.no_job_row
FROM (
  SELECT f.id AS file_id, f.workspace_id, f.customer_id AS phone, f.tag,
         jsonb_typeof(c.suggested->'document_type') = 'string' AS plain_string,
         coalesce(nullif(f.drive_file_id, ''), f.id::text) = f.id::text AS drive_id_ok,
         j.file_id IS NULL AS no_job_row,
         CASE
           WHEN coalesce((c.suggested->>'needs_type')::boolean, false) THEN 'needs type'
           WHEN t.v = 'other' THEN 'other'
           WHEN t.v NOT IN ('aadhaar', 'pan', 'passport', 'voter_id', 'driving_license', 'ration_card',
                            'ayushman', 'marksheet_10th', 'marksheet_12th', 'marksheet_graduation',
                            'marksheet_postgrad', 'admit_card', 'result', 'certificate', 'bank_passbook',
                            'photo', 'signature', 'form', 'other') THEN 'learned type'
           WHEN t.v = 'form' THEN 'form'
           WHEN t.v IN ('marksheet_10th', 'marksheet_12th') THEN 'marksheet 10th/12th'
         END AS reason
  FROM drive_files f
  JOIN extraction_cache c ON c.file_id = f.id AND c.workspace_id = f.workspace_id
  CROSS JOIN LATERAL (
    SELECT coalesce(c.suggested->'document_type'->>'value', c.suggested->>'document_type', '') AS v
  ) t
  LEFT JOIN extraction_jobs j ON j.file_id = f.id
  WHERE f.workspace_id::text LIKE :'ws_prefix' || '%'
    AND f.uploaded_at > now() - make_interval(days => :'days'::int)
    AND coalesce(c.suggested->'document_type'->>'source', '') <> 'operator'
    AND coalesce(c.suggested->'document_type'->>'tagByOperator', '') <> 'true'
    -- coalesce: with no job row the comparison is NULL, and NOT (... OR NULL) would drop the file.
    AND NOT (coalesce(j.status, '') = 'pending'
             OR coalesce(j.status = 'processing' AND j.updated_at > now() - interval '30 minutes', false))
) p
WHERE p.reason IS NOT NULL
