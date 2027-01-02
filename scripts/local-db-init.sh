#!/bin/sh
# Local stack only (docker-compose.yml, service db-init). Never run against production.
#
# Brings an empty local database to the point where the backend's migration runner takes over:
#   1. The baseline (apps/backend/migrations/baseline.txt): production got these by hand before the
#      runner existed, so the runner skips them. Applied once, when public.workspaces is missing,
#      in an order that works on an empty database (the listed order does not: 007 needs
#      drive_files from 016, and so on). app_secrets is a placeholder table, as in
#      scripts/apply-local-migrations.sh: production had it before 020 read it.
#   2. extension-service's migrations (apps/extension-service/migrations), applied by hand on the
#      server too. Each file once, recorded in local_ext_migrations. 005 needs the pgvector
#      extension and is skipped when the Postgres image has none.
# Then the backend applies 026 and later itself when it starts.
#
# Runs in the postgres image (POSIX sh, psql). Connection comes from PGHOST, PGUSER, PGPASSWORD
# and PGDATABASE.
set -eu

# Only warnings and errors from psql (the baseline's DROP ... IF EXISTS print NOTICEs).
export PGOPTIONS='-c client_min_messages=warning'
BACKEND=/migrations/backend
EXT=/migrations/extension-service
psqlq() { psql -v ON_ERROR_STOP=1 -X -q -tA "$@"; }

echo "[db-init] waiting for Postgres at ${PGHOST}"
i=0
until psqlq -c 'select 1' >/dev/null 2>&1; do
  i=$((i + 1))
  [ "$i" -ge 60 ] && { echo "[db-init] Postgres did not answer"; exit 1; }
  sleep 2
done

# 1. Baseline
if [ "$(psqlq -c "select to_regclass('public.workspaces') is not null")" = "t" ]; then
  echo "[db-init] baseline already applied"
else
  BASELINE_ORDER="001_initial.sql 002_jobs_services.sql 003_household_persons.sql 004_user_roles.sql
005_pending_signups.sql 006_contact_verification.sql 008_workspace_location.sql
009_pending_signup_location.sql 010_workspace_geo.sql 013_workspace_health_state.sql
014_workspace_settings.sql 015_profile_shares.sql 016_workspace_secrets_and_drive_files.sql
017_workspace_wa_contacts.sql 019_drive_files_source.sql extraction_cache.sql extraction_jobs.sql
forms.sql forms_required_fields.sql wa_auth.sql wa_instance_health.sql wa_instance_metrics.sql
007_workspace_lifecycle.sql 011_whatsapp_numbers.sql 012_activity_events.sql
018_extraction_cache_person.sql 020_drive_files_workspace_required.sql 021_address_engine.sql
022_address_village_aliases.sql 023_address_coordinates.sql 024_address_village_prefix_index.sql
025_address_block_subdivisions.sql"
  # Every baseline file must be in the order above, and nothing else.
  listed=$(tr -d '\r' < "$BACKEND/baseline.txt" | grep -v '^#' | grep -v '^[[:space:]]*$' | sort)
  ordered=$(printf '%s\n' $BASELINE_ORDER | sort)
  if [ "$listed" != "$ordered" ]; then
    echo "[db-init] baseline.txt and the order in scripts/local-db-init.sh differ; update the script"
    exit 1
  fi
  echo "[db-init] applying the baseline to an empty database"
  psqlq -c "CREATE TABLE IF NOT EXISTS app_secrets (key TEXT PRIMARY KEY, value TEXT NOT NULL, updated_at TIMESTAMPTZ DEFAULT now())"
  for f in $BASELINE_ORDER; do
    tr -d '\r' < "$BACKEND/$f" | psql -v ON_ERROR_STOP=1 -X -q -1 >/dev/null
    echo "[db-init]   $f"
  done
fi

# 2. extension-service migrations
psqlq -c "CREATE TABLE IF NOT EXISTS local_ext_migrations (name TEXT PRIMARY KEY, applied_at TIMESTAMPTZ DEFAULT now(), note TEXT)"
has_vector=$(psqlq -c "select exists (select 1 from pg_available_extensions where name = 'vector')")
for path in "$EXT"/[0-9]*.sql; do
  f=$(basename "$path")
  [ "$(psqlq -c "select exists (select 1 from local_ext_migrations where name = '$f')")" = "t" ] && continue
  if grep -qi 'CREATE EXTENSION IF NOT EXISTS vector' "$path" && [ "$has_vector" != "t" ]; then
    echo "[db-init]   $f skipped: this Postgres image has no pgvector (semantic memory stays off)"
    continue
  fi
  if out=$(tr -d '\r' < "$path" | psql -v ON_ERROR_STOP=1 -X -q -1 2>&1 >/dev/null); then
    psqlq -c "INSERT INTO local_ext_migrations (name) VALUES ('$f')"
    echo "[db-init]   $f"
  elif printf '%s' "$out" | grep -qi 'already exists'; then
    # Applied by hand before this script recorded it (rolled back now, so nothing changed).
    psqlq -c "INSERT INTO local_ext_migrations (name, note) VALUES ('$f', 'found already applied')"
    echo "[db-init]   $f was already applied"
  else
    echo "[db-init] $f failed: $(printf '%s' "$out" | grep -i -m1 error)"
    exit 1
  fi
done
echo "[db-init] done"
