# The Hub applies new SQL migrations on boot; the existing files are a baseline

Date: 2026-12-03. Packages: `packages/backend-core`, `apps/backend`.

## Decision

`apps/backend/entrypoint.sh` runs `dist/migrate.js` before the API. It applies every
`apps/backend/migrations/NNN_name.sql` that is not in `schema_migrations`, one transaction per
file, under a Postgres advisory lock. If one fails, the API does not start.

The files that existed when the runner was added (001–025 and the unnumbered ones) are listed in
`migrations/baseline.txt` and are never executed by the runner. New files start at 026.

## Why

Before this, nothing applied migrations. `entrypoint.sh` called `migrations/run.js`, which never
existed, and every migration was run by hand with `psql` (file headers of 004 and 006,
`aws-mvp-address-engine.yml` for 021–025). A deploy could ship code that needs a column the
production database does not have.

The existing files cannot simply be run again on production:
- 001 and 002 use `CREATE TABLE` and `CREATE INDEX` without `IF NOT EXISTS`, and 002 inserts seed
  rows without `ON CONFLICT`, so they fail.
- 020 deletes `drive_files` rows without a workspace and, each time it runs, copies the shared
  Drive token into every workspace that has files but no token of its own.
  `forms_required_fields.sql` overwrites `forms.required_fields`.
- Numeric order is wrong on a new database: 007 and 012 need 016, 011 needs `wa_auth.sql`,
  018 needs `extraction_cache.sql`.

Which of them production actually has was never recorded, so the runner cannot know either.
Treating all of them as applied keeps production exactly as it is today; only new files run.

## Consequences

- A new database still needs `scripts/apply-local-migrations.sh` first. The runner skips a
  database without `workspaces`, so CI smoke tests on an empty database keep passing.
- If production is missing a baseline file, that stays a manual `psql` fix, as before.
- Migrations must be additive: the automatic rollback starts the previous image on the new schema.

Rejected:
- Running every file on boot with errors ignored (as `apply-local-migrations.sh` does). It would
  re-run the data-changing files and hide real failures.
- Starting the API when a migration fails (the old `|| echo` in `entrypoint.sh`). New code
  would then run on the old schema.
