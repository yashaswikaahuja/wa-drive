-- The re-queue's write (.github/workflows/aws-mvp-extract-requeue.yml, apply=true). The workflow
-- and src/rerun.integration.test.ts both run it as
--   WITH pick AS (
--   <extract-requeue-pick.sql>
--   )
--   <this file>
-- with the ")" on its own line, so a comment at the end of the pick cannot swallow it. No
-- semicolons in either file (the workflow refuses them and adds the one at the end).
-- Puts each picked file back in the job ledger as pending, 10 minutes old, so the recovery
-- sweeper takes it on its next pass. A file whose Google id is only in drive_file_id is not
-- re-queued (the sweeper downloads by drive_files.id). An existing job is reset unless it is
-- pending, or processing for under 30 minutes (a live worker's).
INSERT INTO extraction_jobs (file_id, workspace_id, phone, status, attempts, created_at, updated_at)
SELECT file_id, workspace_id, phone, 'pending', 0, now() - interval '10 minutes', now()
FROM pick
WHERE drive_id_ok
ON CONFLICT (file_id) DO UPDATE
  SET status = 'pending', attempts = 0, last_error = NULL, created_at = now() - interval '10 minutes', updated_at = now()
  WHERE NOT (extraction_jobs.status = 'pending'
             OR (extraction_jobs.status = 'processing' AND extraction_jobs.updated_at > now() - interval '30 minutes'))