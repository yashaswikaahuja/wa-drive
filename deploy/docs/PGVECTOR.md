# pgvector rollout (semantic mapping memory, #367)

Production Postgres (`postgres:15-alpine` in `deploy/compose/docker-compose.aws-mvp.yml`)
has no pgvector. Migration `005_pgvector_semantic.sql` fails there at
`CREATE EXTENSION vector`. Semantic memory stays off (`SEMANTIC_MEMORY_ENABLED=0`)
until this rollout is done, and the existing AI mapping path is unchanged meanwhile.

## Image choice

Use `deploy/postgres/Dockerfile`: `postgres:15-alpine` plus pgvector 0.8.7 built from source.

- Same Postgres major version and same Alpine/musl base, so the existing data
  directory, collation and text indexes stay valid. No dump/restore, no REINDEX.
- Do not switch to `pgvector/pgvector:pg15`. It is Debian/glibc, which sorts text
  differently from musl; every text index would need `REINDEX DATABASE` after the swap.

Tested locally: a data directory created by `postgres:15-alpine` opens with the new
image, migrations 001 to 005 apply, `bt_index_check` passes on an existing text index.

## Steps (one short restart of postgres)

All commands on the AWS host in `/opt/cybercontrol-docker`.

1. **Backup** (see `DB-BACKUPS.md`), and confirm the file is non-empty:

   ```bash
   docker compose exec -T postgres pg_dump -U cybercontrol_app --no-owner --no-acl cybercontrol \
     | gzip > /var/backups/cybercontrol/pre-pgvector-$(date +%Y%m%d%H%M).sql.gz
   ls -lh /var/backups/cybercontrol/ | tail -2
   ```

2. **Build the image** on the host (or build in CI and push to GHCR):

   ```bash
   docker build -t cybercontrol-postgres:15-pgvector deploy/postgres
   ```

3. **Point compose at it.** In `docker-compose.aws-mvp.yml`, change the postgres service:

   ```yaml
   image: cybercontrol-postgres:15-pgvector   # was postgres:15-alpine
   ```

4. **Restart postgres only** (dependent services reconnect):

   ```bash
   docker compose up -d postgres
   docker compose exec -T postgres pg_isready -U cybercontrol_app -d cybercontrol
   ```

5. **Enable the extension and apply the migration:**

   ```bash
   docker compose exec -T postgres psql -U cybercontrol_app -d cybercontrol -v ON_ERROR_STOP=1 \
     < apps/extension-service/migrations/005_pgvector_semantic.sql
   docker compose exec -T postgres psql -U cybercontrol_app -d cybercontrol -tAc \
     "SELECT extversion FROM pg_extension WHERE extname = 'vector'"
   ```

   The service also creates these tables itself on first use, but running it by hand
   surfaces errors before any traffic depends on it.

6. **Turn on semantic memory.** Set GitHub repo variables, then run the
   "AWS MVP sync secrets" workflow (it upserts them into the host `.env` and
   recreates extension-service):

   | Variable | Value |
   |---|---|
   | `SEMANTIC_MEMORY_ENABLED` | `1` (`0` turns it off) |
   | `SEMANTIC_EMBEDDING_MODEL` | optional, default `openai/text-embedding-3-small` |
   | `SEMANTIC_AUTO_ACCEPT` | optional, `0` = similar (non-exact) hits ask the operator first |
   | `SEMANTIC_MIN_SIMILARITY` | optional, default `0.86` |
   | `SEMANTIC_MIN_MARGIN` | optional, default `0.06` |

   ```bash
   gh variable set SEMANTIC_MEMORY_ENABLED --body 1 --repo yashaswikaahuja/wa-drive
   ```

   Embeddings use the existing `OPENROUTER_API_KEY` (already passed to extension-service).

## Rollback

- Semantic memory only: set `SEMANTIC_MEMORY_ENABLED=0` and rerun the sync workflow.
  Mapping falls back to the AI path. The `mapping_memory`, `semantic_embeddings` and
  `address_*` tables can stay; nothing else reads them.
- Image: put `postgres:15-alpine` back and `docker compose up -d postgres`. First run
  `DROP EXTENSION vector CASCADE;` (drops the `embedding` column data, which can be
  regenerated), otherwise Postgres errors when something touches the extension.
- Full: restore the backup from step 1.

## How the memory learns

Memory gets validated mappings from three places:

1. **Operator teaches a mapping in the admin mappings page** (`PATCH /api/mappings/:formKey/:label`).
   That is an explicit confirmation, so it goes into memory right away for the operator's
   workspace. Clearing the profile key or deleting the row (`DELETE`) rejects it in memory.
2. **Operator confirms a suggested mapping, and the fill is verified** (action-plan path).
   The draft is promoted after that single verified fill, as long as it has no corrections.
   This lets workspaces with one operator learn.
3. **Repeated verified fills** (action-plan path). An AI draft becomes `active` after at
   least 3 verified successful fills, a success ratio of 0.7 or more, no corrections, and
   fills by at least 2 different operators.

In cases 2 and 3, steps carry the record id on the server only, and the evidence
(operators, verified fills, confirmation, corrections) is saved on the record, so restarts
don't lose it. Record ids that came from the request are trusted only when the record
belongs to the same workspace and maps the same profile key. On promotion, the mapping is
copied into `mapping_memory` with an embedding.

Next time, the same field (exact signature) or a similar one (vector similarity above the
threshold, with a clear gap to the runner-up) is answered from memory without the AI.
Failed fills of a memory mapping count against it; repeated failures reject it.

**Which fill path is used:** the extension uses the sequential path (`/semantic-map`) unless
the operator preference is `DYNAMIC`, which uses the action-plan path (`/fill-plan` and
`/fill-observation`). In the sequential path, the extension fills every mapping that is not
`reject`, including `needs_confirmation` ones (this was already true for AI suggestions).
So the "similar hits ask the operator first" rule is enforced only on the action-plan path,
and the sequential path learns only from source 1.

Memory is per workspace. One workspace never sees another's mappings.