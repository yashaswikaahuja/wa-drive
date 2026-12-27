-- A job's person must be a person of the job's workspace (backend-jobs, Dec 2026). POST /api/jobs
-- used to accept any profile id, and dispatch then returned that profile's saved values to the
-- other cafe. The routes now check it; this foreign key makes the database refuse such a row too.
-- profiles.id is already unique, so the (workspace_id, id) index only gives the key a target.
-- NOT VALID: new and updated rows are checked, existing rows are not, so this migration can't fail
-- on an old bad row. Find those with the count in aws-mvp-debug-logs.yml; once it is 0 (or the
-- rows are cleaned up with the owner's OK), run ALTER TABLE jobs VALIDATE CONSTRAINT
-- jobs_profile_same_workspace in a later migration.
CREATE UNIQUE INDEX IF NOT EXISTS profiles_workspace_id_id_key ON profiles (workspace_id, id);

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'jobs_profile_same_workspace') THEN
    ALTER TABLE jobs ADD CONSTRAINT jobs_profile_same_workspace
      FOREIGN KEY (workspace_id, profile_id) REFERENCES profiles (workspace_id, id) NOT VALID;
  END IF;
END $$;
